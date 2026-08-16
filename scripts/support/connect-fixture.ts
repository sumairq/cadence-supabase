/**
 * Test fixture: make an instructor chargeable, then put things back.
 *
 * As of Phase 2 a slot cannot be held unless its instructor is published AND
 * charges_enabled — which is exactly the acceptance criterion "an instructor
 * without charges_enabled cannot appear in the directory or receive bookings".
 * That means every verification script that books something has to stand up a
 * Connect-ready instructor first.
 *
 * Two things worth being explicit about:
 *
 *   1. This writes through Drizzle, i.e. as the `postgres` role, NOT through
 *      the Data API. That is deliberate: no API role holds a column privilege
 *      for charges_enabled, and if this helper could set it over PostgREST
 *      that would itself be the bug these scripts exist to catch.
 *
 *   2. It snapshots the prior values and restores them. Local and production
 *      share one Supabase project, so a verification run must not leave a fake
 *      `acct_` id or a surprise published listing behind.
 */
import { eq, isNotNull, and, sql } from "drizzle-orm";
import { db } from "../../src/db";
import { instructors } from "../../src/db/schema";

/** Obviously-fake, and never sent to Stripe. */
const TEST_ACCOUNT_PREFIX = "acct_cadence_verify_";

export type RestoreConnect = () => Promise<void>;

export async function makeChargeable(
  instructorId: string,
): Promise<RestoreConnect> {
  const [before] = await db
    .select({
      stripeAccountId: instructors.stripeAccountId,
      chargesEnabled: instructors.chargesEnabled,
      payoutsEnabled: instructors.payoutsEnabled,
      isPublished: instructors.isPublished,
    })
    .from(instructors)
    .where(eq(instructors.id, instructorId));

  if (!before) throw new Error(`No instructor ${instructorId}`);

  await db
    .update(instructors)
    .set({
      stripeAccountId:
        before.stripeAccountId ?? `${TEST_ACCOUNT_PREFIX}${instructorId.slice(0, 8)}`,
      chargesEnabled: true,
      payoutsEnabled: true,
      isPublished: true,
    })
    .where(eq(instructors.id, instructorId));

  return async () => {
    // Order matters: instructors_publishable_check forbids a published row
    // with charges_enabled false, so both must move in the SAME statement.
    await db
      .update(instructors)
      .set({
        stripeAccountId: before.stripeAccountId,
        chargesEnabled: before.chargesEnabled,
        payoutsEnabled: before.payoutsEnabled,
        isPublished: before.isPublished,
      })
      .where(eq(instructors.id, instructorId));
  };
}

/**
 * Stands up a populated directory for the duration of a run.
 *
 * Since Phase 2 nothing is published until its instructor is Connect-ready, so
 * a freshly seeded database has an empty directory — correct, but it leaves
 * the directory suite with nothing to filter. This publishes every listing the
 * seed intends to be public and restores the lot afterwards.
 *
 * One listing is deliberately left unpublished, because the suite asserts that
 * a client cannot see it. It is identified by the marker the seed writes into
 * its bio rather than by name or position, so the two files cannot drift.
 */
export const UNPUBLISHED_MARKER = "deliberately left unpublished";

export async function publishSeededDirectory(): Promise<RestoreConnect> {
  const before = await db
    .select({
      id: instructors.id,
      stripeAccountId: instructors.stripeAccountId,
      chargesEnabled: instructors.chargesEnabled,
      payoutsEnabled: instructors.payoutsEnabled,
      isPublished: instructors.isPublished,
    })
    .from(instructors);

  await db
    .update(instructors)
    .set({
      stripeAccountId: sql`COALESCE(${instructors.stripeAccountId},
        ${TEST_ACCOUNT_PREFIX} || left(${instructors.id}::text, 8))`,
      chargesEnabled: true,
      payoutsEnabled: true,
      isPublished: true,
    })
    .where(
      and(
        // instructors_publishable_check also demands both of these.
        isNotNull(instructors.categoryId),
        isNotNull(instructors.hourlyRateCents),
        sql`${instructors.bio} NOT LIKE ${"%" + UNPUBLISHED_MARKER + "%"}`,
      ),
    );

  return async () => {
    for (const row of before) {
      await db
        .update(instructors)
        .set({
          stripeAccountId: row.stripeAccountId,
          chargesEnabled: row.chargesEnabled,
          payoutsEnabled: row.payoutsEnabled,
          isPublished: row.isPublished,
        })
        .where(eq(instructors.id, row.id));
    }
  };
}

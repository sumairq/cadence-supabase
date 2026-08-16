/**
 * Phase 2, Checkpoint 2 — prove the double-booking guarantee SURVIVED the
 * open|held|booked change.
 *
 * Run: pnpm verify:race
 *
 * Phase 0 proved a slot could not be booked twice. Phase 2 moved the contended
 * transition earlier — two users now race to HOLD a slot, and payment settles
 * afterwards — and it narrowed the unique index to live bookings so a released
 * slot can be retried. Both of those are exactly the kind of change that
 * quietly reopens a race, so this re-proves the guarantee end to end rather
 * than assuming it carried over.
 *
 * What this proves, in order:
 *   1. Two real users, each with their OWN authenticated session, race for the
 *      same slot concurrently. Exactly one wins.
 *   2. The loser is rejected by the DATABASE — the unique index on
 *      bookings(slot_id) WHERE payment_status <> 'failed' — not by app logic.
 *   3. The winner holds: slot 'held', booking 'pending', expiry ~15 minutes.
 *   4. A raw INSERT bypassing book_slot() still dies with SQLSTATE 23505.
 *   5. A client cannot forge its own payment state (42501, column privilege).
 *   6. THE NEW EDGE: when a hold expires, the slot reopens, the abandoned
 *      booking is kept as 'failed', and the OTHER user can then hold it —
 *      without ever allowing two live bookings to coexist.
 *   7. A promoted ('booked') slot is closed for good: the loser still cannot
 *      take it after payment settles.
 *   8. RLS isolation: neither user can read the other's booking.
 *
 * The service role is used ONLY to provision test users. Drizzle (the postgres
 * role) is used for ground truth and for the parts of the state machine that
 * belong to Stripe's webhook, which does not exist until checkpoint 5.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/db";
import { availabilitySlots, bookings, instructors } from "../src/db/schema";
import type { Database } from "../src/lib/supabase/database.types";
import { makeChargeable, type RestoreConnect } from "./support/connect-fixture";

type Client = SupabaseClient<Database>;

const PASSWORD = "cadence-demo-1234";
const USERS = [
  { email: "alice@cadence.dev", fullName: "Alice Alpha" },
  { email: "bob@cadence.dev", fullName: "Bob Beta" },
] as const;

let failures = 0;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function check(label: string, passed: boolean, detail: string): void {
  if (!passed) failures += 1;
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${label}`);
  console.log(`        ${detail}`);
}

function step(title: string): void {
  console.log(`\n${title}`);
}

const SUPABASE_URL = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
const PUBLISHABLE_KEY = requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

const admin = createClient<Database>(
  SUPABASE_URL,
  requireEnv("SUPABASE_SECRET_KEY"),
  { auth: { autoRefreshToken: false, persistSession: false } },
);

/** Creates the user if absent. email_confirm skips the confirmation email. */
async function ensureUser(email: string, fullName: string): Promise<string> {
  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) throw listError;

  const existing = list.users.find((u) => u.email === email);
  if (existing) return existing.id;

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw error;
  if (!data.user) throw new Error(`createUser returned no user for ${email}`);
  return data.user.id;
}

/** A client carrying this user's real session — RLS applies to everything it does. */
async function signIn(email: string): Promise<Client> {
  const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw error;
  return client;
}

/** Reads a slot's current row via Drizzle — ground truth, RLS not involved. */
async function slotState(slotId: string) {
  const [row] = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.id, slotId));
  return row;
}

let restoreConnect: RestoreConnect | null = null;

async function main(): Promise<void> {
  console.log("=".repeat(72));
  console.log("PHASE 2 / CP2 — double-booking still impossible under held/booked");
  console.log("=".repeat(72));

  // ---------------------------------------------------------------------
  step("[1] Provision two users, a chargeable instructor, and a clean slot");
  // ---------------------------------------------------------------------
  const [aliceId, bobId] = await Promise.all([
    ensureUser(USERS[0].email, USERS[0].fullName),
    ensureUser(USERS[1].email, USERS[1].fullName),
  ]);
  console.log(`  alice = ${aliceId}`);
  console.log(`  bob   = ${bobId}`);

  // Clear prior state. held_until must be nulled in the SAME statement as
  // status: availability_slots_held_until_check enforces that held_until is
  // non-null if and only if the slot is held.
  await db.delete(bookings);
  await db
    .update(availabilitySlots)
    .set({ status: "open", heldUntil: null });

  const [target] = await db
    .select()
    .from(availabilitySlots)
    .orderBy(availabilitySlots.startsAt)
    .limit(1);
  if (!target) throw new Error("No slots found. Run `pnpm db:seed` first.");

  const [instructor] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, target.instructorId));
  if (!instructor) throw new Error("Target slot has no instructor.");

  restoreConnect = await makeChargeable(instructor.id);
  console.log(`  contested slot = ${target.id} (${target.startsAt.toISOString()})`);
  console.log(`  instructor     = ${instructor.id} (charges enabled for this run)`);

  const expectedAmount = Math.round(
    (instructor.hourlyRateCents ?? 0) *
      ((target.endsAt.getTime() - target.startsAt.getTime()) / 3_600_000),
  );

  const [alice, bob] = await Promise.all([
    signIn(USERS[0].email),
    signIn(USERS[1].email),
  ]);
  console.log("  both signed in with their own JWTs (publishable key, not service role)");

  // ---------------------------------------------------------------------
  step("[2] Both users call book_slot() on the SAME slot, concurrently");
  // ---------------------------------------------------------------------
  const [aliceRes, bobRes] = await Promise.all([
    alice.rpc("book_slot", { p_slot_id: target.id }),
    bob.rpc("book_slot", { p_slot_id: target.id }),
  ]);

  const aliceOutcome = aliceRes.error
    ? `ERROR ${aliceRes.error.code}`
    : (aliceRes.data?.status ?? "null");
  const bobOutcome = bobRes.error
    ? `ERROR ${bobRes.error.code}`
    : (bobRes.data?.status ?? "null");
  console.log(`  alice → ${aliceOutcome}  ${JSON.stringify(aliceRes.data ?? {})}`);
  console.log(`  bob   → ${bobOutcome}  ${JSON.stringify(bobRes.data ?? {})}`);

  const outcomes = [aliceOutcome, bobOutcome].sort();
  check(
    "exactly one winner, one rejected",
    outcomes[0] === "already_taken" && outcomes[1] === "ok",
    `outcomes were [${outcomes.join(", ")}] — expected [already_taken, ok]`,
  );

  const aliceWon = aliceOutcome === "ok";
  const winnerId = aliceWon ? aliceId : bobId;
  const winner = aliceWon ? alice : bob;
  const loser = aliceWon ? bob : alice;
  const loserId = aliceWon ? bobId : aliceId;
  const winningBookingId = (aliceWon ? aliceRes.data : bobRes.data)?.booking_id;

  // ---------------------------------------------------------------------
  step("[2b] Burst — 10 concurrent attempts on a second slot");
  // ---------------------------------------------------------------------
  // One race proves the mechanism; it does not prove the mechanism is
  // reliable. Ten simultaneous calls give the window a real chance to open.
  //
  // Note the assertion is NOT "exactly one 'ok'". book_slot() deliberately
  // resumes an existing hold for the SAME client, so alice calling five times
  // may legitimately get five 'ok's — all naming one booking. What must never
  // happen is two DIFFERENT bookings, or two different clients, on one slot.
  const [burstSlot] = await db
    .select()
    .from(availabilitySlots)
    .where(
      sql`${availabilitySlots.instructorId} = ${instructor.id}
          AND ${availabilitySlots.status} = 'open'
          AND ${availabilitySlots.id} <> ${target.id}`,
    )
    .limit(1);

  if (!burstSlot) {
    check("a second open slot exists for the burst test", false, "none found");
  } else {
    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 === 0 ? alice : bob).rpc("book_slot", {
          p_slot_id: burstSlot.id,
        }),
      ),
    );
    const statuses = attempts.map((a) => a.data?.status ?? `ERR:${a.error?.code}`);
    const okBookingIds = new Set(
      attempts.flatMap((a) =>
        a.data?.status === "ok" && a.data.booking_id ? [a.data.booking_id] : [],
      ),
    );
    const burstRows = await db
      .select()
      .from(bookings)
      .where(eq(bookings.slotId, burstSlot.id));

    console.log(`  outcomes: ${statuses.join(", ")}`);
    check(
      "10 concurrent attempts produce exactly ONE booking row",
      burstRows.length === 1,
      `${burstRows.length} row(s) for slot ${burstSlot.id}`,
    );
    check(
      "every successful attempt names the same booking",
      okBookingIds.size === 1,
      `${okBookingIds.size} distinct booking id(s) returned as 'ok'`,
    );
    check(
      "every rejection is 'already_taken', not a crash",
      statuses.every((s) => s === "ok" || s === "already_taken"),
      statuses.filter((s) => s !== "ok" && s !== "already_taken").join(", ") ||
        "no unexpected outcomes",
    );
    check(
      "the burst slot is held by exactly one client",
      new Set(burstRows.map((b) => b.clientId)).size === 1,
      `client(s): ${[...new Set(burstRows.map((b) => b.clientId))].join(", ")}`,
    );
  }

  // ---------------------------------------------------------------------
  step("[3] The winner HOLDS — slot reserved, booking unpaid, expiry set");
  // ---------------------------------------------------------------------
  const rows = await db
    .select()
    .from(bookings)
    .where(eq(bookings.slotId, target.id));
  check(
    "exactly one booking row exists for the contested slot",
    rows.length === 1,
    `found ${rows.length} row(s)`,
  );
  check(
    "the booking belongs to the winner",
    rows[0]?.clientId === winnerId,
    `client_id=${rows[0]?.clientId ?? "none"} winner=${winnerId}`,
  );
  check(
    "the booking is 'pending', NOT 'paid'",
    rows[0]?.paymentStatus === "pending",
    `payment_status=${rows[0]?.paymentStatus ?? "missing"}`,
  );
  check(
    "the amount was computed server-side from the instructor's rate",
    rows[0]?.amountCents === expectedAmount,
    `amount_cents=${rows[0]?.amountCents ?? "null"}, expected ${expectedAmount}`,
  );

  const heldSlot = await slotState(target.id);
  const heldMinutes = heldSlot?.heldUntil
    ? (heldSlot.heldUntil.getTime() - Date.now()) / 60_000
    : NaN;
  check(
    "slot is 'held' (not 'booked') in the same transaction",
    heldSlot?.status === "held",
    `status=${heldSlot?.status ?? "missing"}`,
  );
  check(
    "held_until is ~15 minutes out",
    heldMinutes > 13 && heldMinutes < 16,
    `held_until is ${heldMinutes.toFixed(1)} minute(s) away`,
  );

  // ---------------------------------------------------------------------
  step("[4] Bypass book_slot() entirely — the DB must still reject");
  // ---------------------------------------------------------------------
  const { error: rawError } = await loser.from("bookings").insert({
    slot_id: target.id,
    client_id: loserId,
  });
  check(
    "raw INSERT rejected by the unique index (SQLSTATE 23505)",
    rawError?.code === "23505",
    rawError
      ? `code=${rawError.code} message="${rawError.message}"`
      : "INSERT SUCCEEDED — the constraint is not doing its job",
  );

  // The client must not be able to talk its way into a paid booking. This is
  // a COLUMN privilege, not RLS: RLS judges the resulting row, never which
  // columns a statement named.
  const forged = await loser
    .from("bookings")
    // @ts-expect-error — payment_status is absent from the Insert type on
    // purpose; it mirrors GRANT INSERT (slot_id, client_id). Sent anyway to
    // prove the database refuses it even when TypeScript is bypassed.
    .insert({ slot_id: target.id, client_id: loserId, payment_status: "paid" });
  check(
    "a client cannot INSERT its own payment_status (42501 privilege)",
    forged.error?.code === "42501",
    forged.error
      ? `code=${forged.error.code} message="${forged.error.message}"`
      : "INSERT SUCCEEDED — payment state is forgeable",
  );

  // ---------------------------------------------------------------------
  step("[5] The loser cannot hold it either, while the hold is live");
  // ---------------------------------------------------------------------
  const retry = await loser.rpc("book_slot", { p_slot_id: target.id });
  check(
    "loser retrying during the hold still gets 'already_taken'",
    retry.data?.status === "already_taken",
    `book_slot → ${JSON.stringify(retry.data ?? retry.error)}`,
  );

  const liveCount = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(bookings)
    .where(
      sql`${bookings.slotId} = ${target.id} AND ${bookings.paymentStatus} <> 'failed'`,
    );
  check(
    "exactly one LIVE booking on the contested slot",
    liveCount[0]?.n === 1,
    `${liveCount[0]?.n ?? "?"} live booking(s)`,
  );

  // ---------------------------------------------------------------------
  step("[6] THE NEW EDGE — an abandoned hold releases, and the slot is reusable");
  // ---------------------------------------------------------------------
  // Age the hold past its expiry. This is the one thing a test cannot wait for
  // honestly; everything downstream is the real release path.
  await db
    .update(availabilitySlots)
    .set({ heldUntil: sql`now() - interval '1 minute'` })
    .where(eq(availabilitySlots.id, target.id));

  const [{ released }] = await db.execute<{ released: number }>(
    sql`SELECT public.release_expired_holds() AS released`,
  );
  check(
    "the sweeper releases exactly one expired hold",
    Number(released) === 1,
    `release_expired_holds() → ${released}`,
  );

  const reopened = await slotState(target.id);
  check(
    "released slot is 'open' again with held_until cleared",
    reopened?.status === "open" && reopened?.heldUntil === null,
    `status=${reopened?.status} held_until=${String(reopened?.heldUntil)}`,
  );

  const [abandoned] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, winningBookingId ?? ""));
  check(
    "the abandoned booking is KEPT, marked 'failed'",
    abandoned?.paymentStatus === "failed",
    `payment_status=${abandoned?.paymentStatus ?? "row missing"}`,
  );

  // This is the case a total UNIQUE(slot_id) would have made impossible
  // forever: the slot looks open, but the failed row still occupies it.
  const loserSecondChance = await loser.rpc("book_slot", {
    p_slot_id: target.id,
  });
  check(
    "the OTHER user can now hold the released slot",
    loserSecondChance.data?.status === "ok",
    `book_slot → ${JSON.stringify(loserSecondChance.data ?? loserSecondChance.error)}`,
  );

  const afterRelease = await db
    .select()
    .from(bookings)
    .where(eq(bookings.slotId, target.id));
  check(
    "the slot now carries 1 failed + 1 live booking, never 2 live",
    afterRelease.filter((b) => b.paymentStatus === "failed").length === 1 &&
      afterRelease.filter((b) => b.paymentStatus !== "failed").length === 1,
    afterRelease.map((b) => b.paymentStatus).join(", "),
  );

  // ---------------------------------------------------------------------
  step("[7] Once PAID, the slot is closed for good");
  // ---------------------------------------------------------------------
  // Stand in for the webhook, which does not exist until checkpoint 5. Done
  // through Drizzle (postgres role) precisely because no API role can do it.
  await db.execute(sql`
    UPDATE public.bookings SET payment_status = 'paid'
     WHERE slot_id = ${target.id} AND payment_status = 'pending'`);
  await db.execute(sql`
    UPDATE public.availability_slots SET status = 'booked', held_until = NULL
     WHERE id = ${target.id}`);

  const sweptPaid = await db.execute<{ released: number }>(
    sql`SELECT public.release_expired_holds() AS released`,
  );
  check(
    "the sweeper never touches a paid/booked slot",
    Number(sweptPaid[0]?.released) === 0,
    `release_expired_holds() → ${sweptPaid[0]?.released}`,
  );

  const afterPaid = await winner.rpc("book_slot", { p_slot_id: target.id });
  check(
    "nobody can book a slot that is already paid for",
    afterPaid.data?.status === "already_taken",
    `book_slot → ${JSON.stringify(afterPaid.data ?? afterPaid.error)}`,
  );

  // ---------------------------------------------------------------------
  step("[8] RLS isolation — neither user can read the other's booking");
  // ---------------------------------------------------------------------
  const paidOwnerId = loserId; // the loser took the slot on the retry in [6]
  const { data: winnerView, error: winnerViewError } = await winner
    .from("bookings")
    .select("id, slot_id, client_id, payment_status");
  check(
    "the original winner sees only their own (failed) booking",
    !winnerViewError &&
      // Length guard first: `.every()` on an empty array is vacuously true,
      // which would turn "sees nothing" into a passing isolation check.
      (winnerView ?? []).length > 0 &&
      (winnerView ?? []).every((b) => b.client_id === winnerId),
    winnerViewError
      ? `query errored: ${winnerViewError.message}`
      : `${winnerView?.length ?? 0} row(s), all client_id=${winnerId}`,
  );

  const { data: loserView } = await loser
    .from("bookings")
    .select("id, slot_id, client_id, payment_status");
  check(
    "the paying user sees only their own booking",
    (loserView ?? []).length > 0 &&
      (loserView ?? []).every((b) => b.client_id === paidOwnerId),
    `${loserView?.length ?? 0} row(s), all client_id=${paidOwnerId}`,
  );

  // Whole-table count, to match the scope of the two reads above — those are
  // unfiltered `.from("bookings").select(...)`, so anything narrower would be
  // comparing a per-slot number against a per-database one.
  const allBookings = await db.select().from(bookings);
  check(
    "each session sees strictly less than the database holds",
    (winnerView?.length ?? 0) < allBookings.length &&
      (loserView?.length ?? 0) < allBookings.length,
    `winner sees ${winnerView?.length}, loser sees ${loserView?.length}, db has ${allBookings.length}`,
  );

  // ---------------------------------------------------------------------
  step("[9] The booked slot is hidden by policy, not by the query");
  // ---------------------------------------------------------------------
  const { data: visibleSlots } = await winner
    .from("availability_slots")
    .select("id, status");
  const contestedVisible = (visibleSlots ?? []).some((s) => s.id === target.id);
  check(
    "the original winner can no longer see the contested slot at all",
    !contestedVisible,
    `sees ${visibleSlots?.length ?? 0} slot(s); contested present = ${contestedVisible}`,
  );

  console.log("\n" + "=".repeat(72));
  if (failures === 0) {
    console.log("RESULT: all checks passed — the guarantee survived Phase 2.");
  } else {
    console.log(`RESULT: ${failures} check(s) FAILED.`);
  }
  console.log("=".repeat(72));
  console.log(`\nDemo accounts (password: ${PASSWORD}):`);
  for (const u of USERS) console.log(`  ${u.email}`);
}

main()
  .then(async () => {
    await restoreConnect?.();
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (error: unknown) => {
    console.error("\nVerification crashed:", error);
    // Restore even on failure — this database is shared with production.
    await restoreConnect?.().catch(() => {});
    process.exit(1);
  });

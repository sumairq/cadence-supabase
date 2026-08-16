/**
 * Phase 2, Checkpoint 4 — prove a payment amount cannot originate on the client.
 *
 * Run: pnpm verify:checkout
 *
 * No Stripe key needed. The acceptance criterion is "payment amounts cannot be
 * manipulated from the client", and the interesting half of that is not what
 * the checkout code sends to Stripe — it is that there is no route by which a
 * browser-supplied number could reach it in the first place.
 *
 * So this asserts the shape of the system, not just its behaviour:
 *
 *   - book_slot() takes exactly ONE argument, a slot id. There is no price
 *     parameter to forge.
 *   - No API role holds a column privilege on amount_cents or
 *     application_fee_cents, so a direct INSERT cannot carry one either.
 *   - The amount Postgres computes really does track the instructor's rate and
 *     the slot's duration, checked across several rate/duration combinations.
 *   - The platform fee is derived from one constant, rounds in the
 *     instructor's favour, and can never exceed the charge.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "../src/db";
import { availabilitySlots, bookings, instructors } from "../src/db/schema";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
// Straight from the real pricing module — not a copy of the constants.
import {
  PLATFORM_FEE_BPS,
  platformFeeCents,
  checkoutExpiresAt,
} from "../src/lib/stripe/pricing";
import { makeChargeable, type RestoreConnect } from "./support/connect-fixture";

type Client = SupabaseClient<Database>;

const PASSWORD = "cadence-demo-1234";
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

async function signIn(email: string): Promise<Client> {
  const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw new Error(`${email}: ${error.message}`);
  return client;
}

let restoreConnect: RestoreConnect | null = null;
let restoreSlot: (() => Promise<void>) | null = null;
let restoreRate: (() => Promise<void>) | null = null;

async function main(): Promise<void> {
  console.log("=".repeat(72));
  console.log("PHASE 2 / CP4 — the price is the database's, not the browser's");
  console.log("=".repeat(72));

  // ---------------------------------------------------------------------
  step("[1] There is no parameter through which a price could arrive");
  // ---------------------------------------------------------------------
  const signature = await db.execute<{ args: string; nargs: number }>(sql`
    SELECT pg_get_function_arguments(oid) AS args, pronargs AS nargs
      FROM pg_proc WHERE proname = 'book_slot'`);
  check(
    "book_slot() accepts exactly one argument: the slot id",
    Number(signature[0]?.nargs) === 1 &&
      (signature[0]?.args ?? "").includes("uuid"),
    `book_slot(${signature[0]?.args ?? "missing"})`,
  );

  const writableMoney = await db.execute<{ grants: string | null }>(sql`
    SELECT string_agg(grantee || ':' || column_name || ':' || privilege_type, ' ') AS grants
      FROM information_schema.column_privileges
     WHERE table_schema = 'public'
       AND grantee IN ('anon','authenticated')
       AND privilege_type IN ('INSERT','UPDATE')
       AND column_name IN ('amount_cents','application_fee_cents',
                           'stripe_payment_intent_id','stripe_checkout_session_id')`);
  check(
    "no API role may write any money or Stripe-reference column",
    writableMoney[0]?.grants === null,
    writableMoney[0]?.grants ?? "no such grant",
  );

  // ---------------------------------------------------------------------
  step("[2] The amount tracks the instructor's rate and the slot's duration");
  // ---------------------------------------------------------------------
  const client = await signIn("client@cadence.dev");
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) throw new Error("no client session");

  const [slot] = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.status, "open"))
    .orderBy(availabilitySlots.startsAt)
    .limit(1);
  if (!slot) throw new Error("No open slot. Run pnpm db:seed.");

  const [instructor] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, slot.instructorId));
  if (!instructor) throw new Error("Slot has no instructor.");

  restoreConnect = await makeChargeable(instructor.id);

  const originalEnds = slot.endsAt;
  const originalRate = instructor.hourlyRateCents;
  restoreSlot = async () => {
    await db
      .update(availabilitySlots)
      .set({ status: "open", heldUntil: null, endsAt: originalEnds })
      .where(eq(availabilitySlots.id, slot.id));
  };
  restoreRate = async () => {
    await db
      .update(instructors)
      .set({ hourlyRateCents: originalRate })
      .where(eq(instructors.id, instructor.id));
  };

  /** Holds the slot at a given rate/duration and reports the stored amount. */
  async function amountFor(
    rateCents: number,
    durationMinutes: number,
  ): Promise<{ status: string; amount: number | null }> {
    // Reset the slot and clear any booking from the previous iteration.
    await db.delete(bookings).where(eq(bookings.slotId, slot.id));
    await db
      .update(availabilitySlots)
      .set({
        status: "open",
        heldUntil: null,
        endsAt: new Date(slot.startsAt.getTime() + durationMinutes * 60_000),
      })
      .where(eq(availabilitySlots.id, slot.id));
    await db
      .update(instructors)
      .set({ hourlyRateCents: rateCents })
      .where(eq(instructors.id, instructor.id));

    const { data } = await client.rpc("book_slot", { p_slot_id: slot.id });
    return {
      status: data?.status ?? "null",
      amount: data?.amount_cents ?? null,
    };
  }

  const cases: { rate: number; minutes: number; expect: number }[] = [
    { rate: 9000, minutes: 60, expect: 9000 },
    { rate: 9000, minutes: 90, expect: 13500 },
    { rate: 9000, minutes: 30, expect: 4500 },
    // Deliberately awkward: 12345 * 0.5 = 6172.5, which must round, not truncate.
    { rate: 12345, minutes: 30, expect: 6173 },
  ];

  for (const c of cases) {
    const got = await amountFor(c.rate, c.minutes);
    check(
      `rate ${c.rate}c/hr x ${c.minutes}min = ${c.expect}c`,
      got.status === "ok" && got.amount === c.expect,
      `book_slot -> ${got.status}, amount_cents=${got.amount}`,
    );
  }

  // The stored row, not just the return value — this is what checkout reads.
  const [stored] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.slotId, slot.id));
  check(
    "the amount is persisted on the booking by book_slot itself",
    stored?.amountCents === 6173,
    `bookings.amount_cents=${stored?.amountCents}`,
  );
  check(
    "the fee column is still empty — only the webhook records what Stripe took",
    stored?.applicationFeeCents === null,
    `application_fee_cents=${String(stored?.applicationFeeCents)}`,
  );

  // ---------------------------------------------------------------------
  step("[3] A charge Stripe would reject never becomes a hold");
  // ---------------------------------------------------------------------
  const tooSmall = await amountFor(50, 30); // 25 cents, under Stripe's floor
  check(
    "an amount below Stripe's 50c minimum is refused before holding",
    tooSmall.status === "amount_below_minimum",
    `book_slot -> ${tooSmall.status}`,
  );

  const [slotAfterRefusal] = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.id, slot.id));
  check(
    "the refused slot stays open — nothing to unwind",
    slotAfterRefusal?.status === "open" && slotAfterRefusal?.heldUntil === null,
    `status=${slotAfterRefusal?.status} held_until=${String(slotAfterRefusal?.heldUntil)}`,
  );

  // ---------------------------------------------------------------------
  step("[4] The platform fee comes from one constant and rounds safely");
  // ---------------------------------------------------------------------
  check(
    "PLATFORM_FEE_BPS is the single source of the percentage",
    Number.isInteger(PLATFORM_FEE_BPS) &&
      PLATFORM_FEE_BPS > 0 &&
      PLATFORM_FEE_BPS < 10_000,
    `${PLATFORM_FEE_BPS} bps = ${PLATFORM_FEE_BPS / 100}%`,
  );

  const feeCases = [
    { amount: 10_000, expect: Math.floor((10_000 * PLATFORM_FEE_BPS) / 10_000) },
    { amount: 6173, expect: Math.floor((6173 * PLATFORM_FEE_BPS) / 10_000) },
    { amount: 50, expect: Math.floor((50 * PLATFORM_FEE_BPS) / 10_000) },
  ];
  for (const c of feeCases) {
    check(
      `fee on ${c.amount}c is ${c.expect}c`,
      platformFeeCents(c.amount) === c.expect,
      `platformFeeCents(${c.amount}) = ${platformFeeCents(c.amount)}`,
    );
  }

  // Rounding down is what keeps this true at every amount, including the ones
  // where the exact fee has a fractional cent.
  let feeAlwaysSafe = true;
  let counterexample = "";
  for (let amount = 50; amount <= 5_000; amount += 7) {
    const fee = platformFeeCents(amount);
    if (!Number.isInteger(fee) || fee < 0 || fee > amount) {
      feeAlwaysSafe = false;
      counterexample = `amount=${amount} fee=${fee}`;
      break;
    }
  }
  check(
    "across ~700 amounts the fee is a whole number and never exceeds the charge",
    feeAlwaysSafe,
    feeAlwaysSafe ? "no counterexample" : counterexample,
  );

  // And the database refuses the invariant being broken, whatever the caller.
  //
  // The previous case left the slot with NO booking (the hold was refused), so
  // this needs a real row to aim at — an UPDATE matching zero rows evaluates no
  // constraint and would report success without testing anything.
  const restored = await amountFor(9000, 60);
  const [target] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.slotId, slot.id));

  check(
    "a booking row exists to test the constraint against",
    restored.status === "ok" && target !== undefined,
    `book_slot -> ${restored.status}, booking=${target?.id ?? "none"}`,
  );

  let feeViolation = "UPDATE SUCCEEDED";
  let rowsTouched = -1;
  if (target) {
    try {
      const result = await db.execute(sql`
        UPDATE public.bookings
           SET amount_cents = 100, application_fee_cents = 101
         WHERE id = ${target.id}`);
      rowsTouched = (result as unknown as { count?: number }).count ?? 0;
    } catch (error) {
      // Drizzle wraps driver errors, so the SQLSTATE is on the cause.
      const cause = (error as { cause?: { code?: string } }).cause;
      feeViolation = cause?.code ?? String(error);
    }
  }
  check(
    "a fee larger than the charge is rejected by the CHECK (23514)",
    feeViolation === "23514",
    feeViolation === "UPDATE SUCCEEDED"
      ? `UPDATE touched ${rowsTouched} row(s) without raising`
      : `postgres said: ${feeViolation}`,
  );

  // ---------------------------------------------------------------------
  step("[5] Checkout Session expiry versus Stripe's 30-minute floor");
  // ---------------------------------------------------------------------
  const now = new Date("2026-01-01T12:00:00Z");
  const fifteen = new Date(now.getTime() + 15 * 60_000);
  const fortyFive = new Date(now.getTime() + 45 * 60_000);

  check(
    "a 15-minute hold is raised to Stripe's 30-minute minimum",
    checkoutExpiresAt(fifteen, now) === Math.floor(now.getTime() / 1000) + 1800,
    `expires in ${(checkoutExpiresAt(fifteen, now) - now.getTime() / 1000) / 60} min`,
  );
  check(
    "a longer hold is tracked exactly, with no floor applied",
    checkoutExpiresAt(fortyFive, now) === Math.floor(fortyFive.getTime() / 1000),
    `expires in ${(checkoutExpiresAt(fortyFive, now) - now.getTime() / 1000) / 60} min`,
  );

  console.log("\n" + "=".repeat(72));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — the browser cannot influence the price."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(72));
}

async function cleanup(): Promise<void> {
  await restoreRate?.();
  await restoreSlot?.();
  await restoreConnect?.();
}

main()
  .then(async () => {
    await cleanup();
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (error: unknown) => {
    console.error("\nVerification crashed:", error);
    await cleanup().catch(() => {});
    process.exit(1);
  });

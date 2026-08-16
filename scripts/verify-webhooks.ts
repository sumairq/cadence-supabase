/**
 * Phase 2, Checkpoint 5 — the webhook applies payment state exactly once, and
 * never keeps money it cannot honour.
 *
 * Run:  pnpm verify:webhooks     (needs the dev server)
 *
 *   STRIPE_SECRET_KEY=sk_test_dummy_for_verification \
 *   STRIPE_WEBHOOK_SECRET=whsec_cadence_verify \
 *   pnpm dev
 *
 * Every event below is forged locally and signed with the same HMAC scheme
 * Stripe uses, then POSTed at the real route — so this exercises the genuine
 * verification, idempotency, and transition code, not a stub.
 *
 * The one thing a dummy key cannot do is complete a refund against Stripe. The
 * stale-hold section takes that as the assertion: with the refund
 * unavailable, the handler must FAIL LOUDLY (500, event left unprocessed so
 * Stripe retries) rather than quietly booking the money as ours.
 */
import Stripe from "stripe";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/db";
import { availabilitySlots, bookings, instructors } from "../src/db/schema";
import type { Database } from "../src/lib/supabase/database.types";
import { platformFeeCents } from "../src/lib/stripe/pricing";
import { makeChargeable, type RestoreConnect } from "./support/connect-fixture";

type Client = SupabaseClient<Database>;

const APP_URL = process.env.VERIFY_APP_URL ?? "http://localhost:3000";
const WEBHOOK_PATH = "/api/webhooks/stripe";
// Must match whatever the SERVER is verifying against, or every event is a
// 400. Prefers the real configured secret so these run unchanged against a
// dev server started from .env.local; falls back to the dummy for the
// keyless setup described in the header.
const WEBHOOK_SECRET =
  process.env.VERIFY_WEBHOOK_SECRET ??
  process.env.STRIPE_WEBHOOK_SECRET ??
  "whsec_cadence_verify";
const PASSWORD = "cadence-demo-1234";

let failures = 0;
let eventSeq = 0;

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

/** Local crypto only — this key never reaches the network from here. */
const stripeLocal = new Stripe(
  process.env.STRIPE_SECRET_KEY ?? "sk_test_dummy_for_verification",
);

function envelope(type: string, object: unknown, id?: string): string {
  eventSeq += 1;
  return JSON.stringify({
    id: id ?? `evt_verify_wh_${Date.now()}_${eventSeq}`,
    object: "event",
    api_version: "2026-07-29.dahlia",
    created: Math.floor(Date.now() / 1000),
    type,
    data: { object },
  });
}

async function deliver(
  payload: string,
): Promise<{ status: number; body: string }> {
  const signature = stripeLocal.webhooks.generateTestHeaderString({
    payload,
    secret: WEBHOOK_SECRET,
  });
  const response = await fetch(`${APP_URL}${WEBHOOK_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": signature },
    body: payload,
  });
  return { status: response.status, body: await response.text() };
}

function completedSession(args: {
  bookingId: string;
  slotId: string;
  amountCents: number;
  sessionId?: string;
  paymentIntentId?: string;
  paymentStatus?: string;
}) {
  return {
    id: args.sessionId ?? `cs_verify_${eventSeq}`,
    object: "checkout.session",
    payment_status: args.paymentStatus ?? "paid",
    amount_total: args.amountCents,
    payment_intent: args.paymentIntentId ?? `pi_verify_${eventSeq}`,
    metadata: { booking_id: args.bookingId, slot_id: args.slotId },
  };
}

let restoreConnect: RestoreConnect | null = null;
let slotIds: string[] = [];

async function cleanup(): Promise<void> {
  if (slotIds.length > 0) {
    await db.delete(bookings).where(
      sql`${bookings.slotId} IN (${sql.join(
        slotIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    await db
      .update(availabilitySlots)
      .set({ status: "open", heldUntil: null })
      .where(
        sql`${availabilitySlots.id} IN (${sql.join(
          slotIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      );
  }
  await db.execute(
    sql`DELETE FROM public.stripe_events WHERE stripe_event_id LIKE 'evt_verify_%'`,
  );
  await restoreConnect?.();
}

function summarise(): void {
  console.log("\n" + "=".repeat(72));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — applied once, released cleanly, never kept."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(72));
}

async function main(): Promise<void> {
  console.log("=".repeat(72));
  console.log("PHASE 2 / CP5 — webhook: exactly once, and never keep money");
  console.log("=".repeat(72));

  // ---------------------------------------------------------------------
  step("[0] Preconditions");
  // ---------------------------------------------------------------------
  let serverUp = false;
  try {
    const probe = await fetch(`${APP_URL}${WEBHOOK_PATH}`, {
      method: "POST",
      body: "{}",
    });
    serverUp = probe.status === 400;
  } catch {
    serverUp = false;
  }
  check(
    `the dev server is reachable at ${APP_URL}`,
    serverUp,
    serverUp ? "route responded" : "start it — see the header of this file",
  );
  // Return through the summary, never around it: an early return that skips
  // the RESULT line makes a missing suite look like a passing one.
  if (!serverUp) {
    summarise();
    return;
  }

  const client = await signIn("client@cadence.dev");
  const rival = await signIn("alice@cadence.dev");

  // Four independent slots on ONE chargeable instructor, so the sections below
  // cannot interfere with each other.
  //
  // Selected by instructor rather than by "currently open", and then reset:
  // when this runs after the other suites, their holds and bookings are still
  // on the seeded slots, and requiring four already-open ones made this suite
  // pass or fail depending on what ran before it. The reset is the same thing
  // cleanup() does at the end.
  const [owner] = await db
    .select({ instructorId: availabilitySlots.instructorId })
    .from(availabilitySlots)
    .groupBy(availabilitySlots.instructorId)
    .having(sql`count(*) >= 4`)
    .limit(1);
  if (!owner) throw new Error("Need an instructor with 4 slots; run pnpm db:seed.");

  const instructorId = owner.instructorId;
  const usable = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.instructorId, instructorId))
    .orderBy(availabilitySlots.startsAt)
    .limit(4);

  slotIds = usable.map((s) => s.id);

  await db.delete(bookings).where(
    sql`${bookings.slotId} IN (${sql.join(
      slotIds.map((id) => sql`${id}`),
      sql`, `,
    )})`,
  );
  await db
    .update(availabilitySlots)
    .set({ status: "open", heldUntil: null })
    .where(
      sql`${availabilitySlots.id} IN (${sql.join(
        slotIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );

  restoreConnect = await makeChargeable(instructorId);

  const [instructor] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, instructorId));
  const rate = instructor?.hourlyRateCents ?? 0;
  console.log(`  instructor ${instructorId} @ ${rate}c/hr, ${slotIds.length} slots`);

  /** Places a real hold through the real RPC and returns the booking. */
  async function hold(
    as: Client,
    slotId: string,
  ): Promise<{ bookingId: string; amountCents: number }> {
    const { data } = await as.rpc("book_slot", { p_slot_id: slotId });
    if (data?.status !== "ok" || !data.booking_id) {
      throw new Error(`book_slot -> ${JSON.stringify(data)}`);
    }
    return { bookingId: data.booking_id, amountCents: data.amount_cents ?? 0 };
  }

  const bookingRow = async (id: string) => {
    const [row] = await db.select().from(bookings).where(eq(bookings.id, id));
    return row;
  };
  const slotRow = async (id: string) => {
    const [row] = await db
      .select()
      .from(availabilitySlots)
      .where(eq(availabilitySlots.id, id));
    return row;
  };

  // ---------------------------------------------------------------------
  step("[1] checkout.session.completed promotes held -> booked");
  // ---------------------------------------------------------------------
  const slotA = slotIds[0];
  const bookA = await hold(client, slotA);

  const paidPayload = envelope(
    "checkout.session.completed",
    completedSession({
      bookingId: bookA.bookingId,
      slotId: slotA,
      amountCents: bookA.amountCents,
      sessionId: "cs_verify_A",
      paymentIntentId: "pi_verify_A",
    }),
    "evt_verify_paid_A",
  );
  const paid = await deliver(paidPayload);
  check(
    "a signed completed session is accepted",
    paid.status === 200,
    `status=${paid.status} body=${paid.body}`,
  );

  const bookedRow = await bookingRow(bookA.bookingId);
  const bookedSlot = await slotRow(slotA);
  check(
    "the booking is paid, with the session and payment intent recorded",
    bookedRow?.paymentStatus === "paid" &&
      bookedRow?.stripeCheckoutSessionId === "cs_verify_A" &&
      bookedRow?.stripePaymentIntentId === "pi_verify_A",
    `status=${bookedRow?.paymentStatus} session=${bookedRow?.stripeCheckoutSessionId} pi=${bookedRow?.stripePaymentIntentId}`,
  );
  check(
    "the slot is 'booked' with held_until cleared — same transaction",
    bookedSlot?.status === "booked" && bookedSlot?.heldUntil === null,
    `status=${bookedSlot?.status} held_until=${String(bookedSlot?.heldUntil)}`,
  );
  check(
    "the platform fee is recorded from the one constant",
    bookedRow?.applicationFeeCents === platformFeeCents(bookA.amountCents),
    `fee=${bookedRow?.applicationFeeCents} expected=${platformFeeCents(bookA.amountCents)}`,
  );

  // ---------------------------------------------------------------------
  step("[2] Replaying that event changes nothing");
  // ---------------------------------------------------------------------
  await db
    .update(bookings)
    .set({ applicationFeeCents: 1 })
    .where(eq(bookings.id, bookA.bookingId));

  const replay = await deliver(paidPayload);
  const afterReplay = await bookingRow(bookA.bookingId);
  check(
    "the replay is answered 200 as a duplicate",
    replay.status === 200 && replay.body.includes("duplicate"),
    `status=${replay.status} body=${replay.body}`,
  );
  check(
    "the replay did not re-apply the event",
    afterReplay?.applicationFeeCents === 1,
    `fee=${afterReplay?.applicationFeeCents} (forced to 1 before the replay)`,
  );

  // ---------------------------------------------------------------------
  step("[3] A late failure cannot walk back a completed payment");
  // ---------------------------------------------------------------------
  const lateFail = await deliver(
    envelope("payment_intent.payment_failed", {
      id: "pi_verify_A",
      object: "payment_intent",
      metadata: { booking_id: bookA.bookingId },
      last_payment_error: { message: "verification: late failure" },
    }),
  );
  const afterLate = await bookingRow(bookA.bookingId);
  const slotAfterLate = await slotRow(slotA);
  check(
    "a late payment_failed is acknowledged, not applied",
    lateFail.status === 200 &&
      afterLate?.paymentStatus === "paid" &&
      slotAfterLate?.status === "booked",
    `status=${lateFail.status} payment=${afterLate?.paymentStatus} slot=${slotAfterLate?.status}`,
  );

  // ---------------------------------------------------------------------
  step("[4] checkout.session.expired releases the slot");
  // ---------------------------------------------------------------------
  const slotB = slotIds[1];
  const bookB = await hold(client, slotB);

  const expired = await deliver(
    envelope("checkout.session.expired", {
      id: "cs_verify_B",
      object: "checkout.session",
      payment_status: "unpaid",
      amount_total: bookB.amountCents,
      payment_intent: null,
      metadata: { booking_id: bookB.bookingId, slot_id: slotB },
    }),
  );
  const expiredBooking = await bookingRow(bookB.bookingId);
  const expiredSlot = await slotRow(slotB);
  check(
    "an expired session releases the slot and fails the booking",
    expired.status === 200 &&
      expiredBooking?.paymentStatus === "failed" &&
      expiredSlot?.status === "open" &&
      expiredSlot?.heldUntil === null,
    `status=${expired.status} payment=${expiredBooking?.paymentStatus} slot=${expiredSlot?.status}`,
  );

  const rebook = await rival.rpc("book_slot", { p_slot_id: slotB });
  check(
    "the released slot is immediately bookable by someone else",
    rebook.data?.status === "ok",
    `book_slot -> ${JSON.stringify(rebook.data)}`,
  );

  // ---------------------------------------------------------------------
  step("[5] payment_intent.payment_failed releases the slot too");
  // ---------------------------------------------------------------------
  const slotC = slotIds[2];
  const bookC = await hold(client, slotC);

  const failed = await deliver(
    envelope("payment_intent.payment_failed", {
      id: "pi_verify_C",
      object: "payment_intent",
      // No session here — this is why the booking id is stamped on the
      // PaymentIntent's metadata as well.
      metadata: { booking_id: bookC.bookingId },
      last_payment_error: { message: "verification: card declined" },
    }),
  );
  const failedBooking = await bookingRow(bookC.bookingId);
  const failedSlot = await slotRow(slotC);
  check(
    "a failed payment intent is traced to its booking and releases the slot",
    failed.status === 200 &&
      failedBooking?.paymentStatus === "failed" &&
      failedSlot?.status === "open",
    `status=${failed.status} payment=${failedBooking?.paymentStatus} slot=${failedSlot?.status}`,
  );
  check(
    "the payment intent is recorded on the failed booking",
    failedBooking?.stripePaymentIntentId === "pi_verify_C",
    `pi=${failedBooking?.stripePaymentIntentId}`,
  );

  // ---------------------------------------------------------------------
  step("[6] A lapsed hold whose slot is still free is RECOVERED by payment");
  // ---------------------------------------------------------------------
  // This is the window Stripe's 30-minute session minimum forces open against
  // our 15-minute hold.
  const slotD = slotIds[3];
  const bookD = await hold(client, slotD);
  await db
    .update(availabilitySlots)
    .set({ heldUntil: sql`now() - interval '1 minute'` })
    .where(eq(availabilitySlots.id, slotD));
  await db.execute(sql`SELECT public.release_expired_holds()`);

  const sweptBooking = await bookingRow(bookD.bookingId);
  check(
    "precondition: the sweeper failed the booking and reopened the slot",
    sweptBooking?.paymentStatus === "failed",
    `payment=${sweptBooking?.paymentStatus}`,
  );

  const lateOk = await deliver(
    envelope(
      "checkout.session.completed",
      completedSession({
        bookingId: bookD.bookingId,
        slotId: slotD,
        amountCents: bookD.amountCents,
        sessionId: "cs_verify_D",
        paymentIntentId: "pi_verify_D",
      }),
      "evt_verify_recover_D",
    ),
  );
  const recovered = await bookingRow(bookD.bookingId);
  const recoveredSlot = await slotRow(slotD);
  check(
    "the client who paid gets the slot back",
    lateOk.status === 200 &&
      recovered?.paymentStatus === "paid" &&
      recoveredSlot?.status === "booked",
    `status=${lateOk.status} payment=${recovered?.paymentStatus} slot=${recoveredSlot?.status}`,
  );

  // ---------------------------------------------------------------------
  step("[7] A lapsed hold whose slot was TAKEN must not silently keep the money");
  // ---------------------------------------------------------------------
  // slotB is currently held by `rival` from section [4]. Fail the original
  // booking there and then deliver a late payment for it.
  const [staleBooking] = await db
    .select()
    .from(bookings)
    .where(sql`${bookings.slotId} = ${slotB} AND ${bookings.paymentStatus} = 'failed'`);

  if (!staleBooking) {
    check("a failed booking exists on a slot someone else took", false, "none");
  } else {
    const rivalBefore = await db
      .select()
      .from(bookings)
      .where(
        sql`${bookings.slotId} = ${slotB} AND ${bookings.paymentStatus} <> 'failed'`,
      );

    const conflict = await deliver(
      envelope(
        "checkout.session.completed",
        completedSession({
          bookingId: staleBooking.id,
          slotId: slotB,
          amountCents: staleBooking.amountCents ?? 1000,
          sessionId: "cs_verify_E",
          paymentIntentId: "pi_verify_E",
        }),
        "evt_verify_conflict_E",
      ),
    );

    // The refund cannot succeed with a dummy key, so the handler must fail
    // loudly. Either outcome proves the point as long as the money is not
    // quietly kept: a 500 means Stripe will retry.
    check(
      "the handler refuses to succeed when it cannot refund (500, Stripe retries)",
      conflict.status === 500,
      `status=${conflict.status} body=${conflict.body.slice(0, 80)}`,
    );

    const stale = await bookingRow(staleBooking.id);
    check(
      "the stale booking stays 'failed' — it never steals the slot",
      stale?.paymentStatus === "failed",
      `payment=${stale?.paymentStatus}`,
    );
    check(
      "its payment intent IS recorded, so the refund is traceable",
      stale?.stripePaymentIntentId === "pi_verify_E",
      `pi=${stale?.stripePaymentIntentId}`,
    );

    const rivalAfter = await db
      .select()
      .from(bookings)
      .where(
        sql`${bookings.slotId} = ${slotB} AND ${bookings.paymentStatus} <> 'failed'`,
      );
    check(
      "the rival's booking is untouched",
      rivalAfter.length === rivalBefore.length &&
        rivalAfter[0]?.id === rivalBefore[0]?.id,
      `${rivalBefore.length} live before, ${rivalAfter.length} after`,
    );

    const unprocessed = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM public.stripe_events
       WHERE stripe_event_id = 'evt_verify_conflict_E' AND processed_at IS NULL`);
    check(
      "the event is left unprocessed — the signal to reconcile",
      Number(unprocessed[0]?.n) === 1,
      `${unprocessed[0]?.n} unprocessed row(s)`,
    );
  }

  // ---------------------------------------------------------------------
  step("[8] Events that cannot be applied are acknowledged, not retried");
  // ---------------------------------------------------------------------
  const noMetadata = await deliver(
    envelope("checkout.session.completed", {
      id: "cs_verify_nometa",
      object: "checkout.session",
      payment_status: "paid",
      amount_total: 1000,
      payment_intent: "pi_verify_nometa",
      metadata: {},
    }),
  );
  check(
    "a completed session with no booking_id -> 200",
    noMetadata.status === 200,
    `status=${noMetadata.status}`,
  );

  const unknownBooking = await deliver(
    envelope(
      "checkout.session.completed",
      completedSession({
        bookingId: "00000000-0000-0000-0000-000000000000",
        slotId: slotA,
        amountCents: 1000,
        sessionId: "cs_verify_ghost",
        paymentIntentId: "pi_verify_ghost",
      }),
    ),
  );
  check(
    "a completed session for an unknown booking -> 200",
    unknownBooking.status === 200,
    `status=${unknownBooking.status}`,
  );

  const unpaid = await deliver(
    envelope(
      "checkout.session.completed",
      completedSession({
        bookingId: bookC.bookingId,
        slotId: slotC,
        amountCents: bookC.amountCents,
        sessionId: "cs_verify_unpaid",
        paymentIntentId: "pi_verify_unpaid",
        paymentStatus: "unpaid",
      }),
    ),
  );
  const stillFailed = await bookingRow(bookC.bookingId);
  check(
    "a 'completed' session that is not actually paid promotes nothing",
    unpaid.status === 200 && stillFailed?.paymentStatus === "failed",
    `status=${unpaid.status} payment=${stillFailed?.paymentStatus}`,
  );

  // ---------------------------------------------------------------------
  step("[9] charge.refunded is what records a refund — not the dashboard");
  // ---------------------------------------------------------------------
  // bookA is paid, on a booked slot, with payment intent pi_verify_A.
  const refunded = await deliver(
    envelope(
      "charge.refunded",
      {
        id: "ch_verify_A",
        object: "charge",
        payment_intent: "pi_verify_A",
        refunded: true,
      },
      "evt_verify_refund_A",
    ),
  );
  const refundedBooking = await bookingRow(bookA.bookingId);
  const refundedSlot = await slotRow(slotA);
  check(
    "a confirmed refund moves the booking to 'refunded'",
    refunded.status === 200 && refundedBooking?.paymentStatus === "refunded",
    `status=${refunded.status} payment=${refundedBooking?.paymentStatus}`,
  );
  check(
    "the slot stays 'booked' — a refund does not resell the session",
    refundedSlot?.status === "booked",
    `slot=${refundedSlot?.status}`,
  );

  // A refunded booking is still LIVE for the unique index, so the slot cannot
  // be taken from underneath the client who was refunded.
  const grabRefunded = await rival.rpc("book_slot", { p_slot_id: slotA });
  check(
    "a refunded booking still occupies its slot",
    grabRefunded.data?.status === "already_taken",
    `book_slot -> ${JSON.stringify(grabRefunded.data)}`,
  );

  const refundReplay = await deliver(
    envelope(
      "charge.refunded",
      {
        id: "ch_verify_A",
        object: "charge",
        payment_intent: "pi_verify_A",
        refunded: true,
      },
      "evt_verify_refund_A",
    ),
  );
  check(
    "replaying the refund event changes nothing",
    refundReplay.status === 200 && refundReplay.body.includes("duplicate"),
    `status=${refundReplay.status} body=${refundReplay.body}`,
  );

  // ---------------------------------------------------------------------
  step("[10] Nobody but the webhook may write a refund");
  // ---------------------------------------------------------------------
  const refundPrivilege = await db.execute<{ who: string; can: boolean }>(sql`
    SELECT r.rolname AS who,
           has_function_privilege(r.rolname,
             'public.mark_booking_refunded_by_intent(text)','EXECUTE') AS can
      FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')`);
  const canRefund = new Map(refundPrivilege.map((r) => [r.who, r.can]));
  check(
    "only service_role may record a refund",
    canRefund.get("service_role") === true &&
      canRefund.get("authenticated") === false &&
      canRefund.get("anon") === false,
    [...canRefund].map(([k, v]) => `${k}=${v}`).join(" "),
  );

  const clientRefundAttempt = await client.rpc(
    "mark_booking_refunded_by_intent",
    { p_payment_intent_id: "pi_verify_A" },
  );
  check(
    "a signed-in client cannot record a refund over the Data API",
    clientRefundAttempt.error !== null,
    clientRefundAttempt.error
      ? `code=${clientRefundAttempt.error.code}`
      : "CALL SUCCEEDED — refunds are self-assertable",
  );

  summarise();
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

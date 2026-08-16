/**
 * Phase 2, Checkpoint 3 — Connect onboarding, account.updated, and the
 * webhook's signature + idempotency guarantees.
 *
 * Run:  pnpm verify:connect      (needs the dev server — see below)
 *
 * This needs NO Stripe account and no real API key. Webhook signature
 * verification is pure HMAC over the request body, so a correctly-signed
 * `account.updated` can be forged locally with a known secret and posted at
 * the real route. That exercises the same code path Stripe would, including
 * the parts that matter most:
 *
 *   - an unverified POST is rejected (acceptance criterion)
 *   - replaying an identical event produces no second state change (ditto)
 *   - charges_enabled is writable ONLY through that verified path
 *
 * Start the server first, with the matching test secrets:
 *
 *   STRIPE_SECRET_KEY=sk_test_dummy_for_verification \
 *   STRIPE_WEBHOOK_SECRET=whsec_cadence_verify \
 *   pnpm dev
 *
 * The dummy secret key is never used for a network call here — only
 * `webhooks.generateTestHeaderString`, which is local crypto.
 */
import Stripe from "stripe";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { db } from "../src/db";
import { instructors } from "../src/db/schema";
import type { Database } from "../src/lib/supabase/database.types";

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

/** Obviously fake, and never sent to Stripe. */
const ACCT_A = "acct_verify_connect_aaa";
const ACCT_B = "acct_verify_connect_bbb";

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

/** Local-crypto only; the key is never used for an API call. */
const stripeLocal = new Stripe(
  process.env.STRIPE_SECRET_KEY ?? "sk_test_dummy_for_verification",
);

type AccountEvent = {
  id: string;
  accountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
};

function buildAccountUpdatedPayload(event: AccountEvent): string {
  return JSON.stringify({
    id: event.id,
    object: "event",
    api_version: "2026-07-29.dahlia",
    created: Math.floor(Date.now() / 1000),
    type: "account.updated",
    data: {
      object: {
        id: event.accountId,
        object: "account",
        charges_enabled: event.chargesEnabled,
        payouts_enabled: event.payoutsEnabled,
        details_submitted: true,
      },
    },
  });
}

async function postWebhook(
  payload: string,
  signature: string | null,
): Promise<{ status: number; body: string }> {
  const response = await fetch(`${APP_URL}${WEBHOOK_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signature ? { "stripe-signature": signature } : {}),
    },
    body: payload,
  });
  return { status: response.status, body: await response.text() };
}

/** Signs exactly the way Stripe does, over the raw bytes. */
function sign(payload: string): string {
  return stripeLocal.webhooks.generateTestHeaderString({
    payload,
    secret: WEBHOOK_SECRET,
  });
}

type Snapshot = {
  id: string;
  stripeAccountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  isPublished: boolean;
};

let snapshots: Snapshot[] = [];

async function snapshot(ids: string[]): Promise<void> {
  snapshots = [];
  for (const id of ids) {
    const [row] = await db
      .select({
        id: instructors.id,
        stripeAccountId: instructors.stripeAccountId,
        chargesEnabled: instructors.chargesEnabled,
        payoutsEnabled: instructors.payoutsEnabled,
        isPublished: instructors.isPublished,
      })
      .from(instructors)
      .where(eq(instructors.id, id));
    if (row) snapshots.push(row);
  }
}

async function restore(): Promise<void> {
  for (const row of snapshots) {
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
  await db.execute(
    `DELETE FROM public.stripe_events WHERE stripe_event_id LIKE 'evt_verify_%'`,
  );
}

function summarise(): void {
  console.log("\n" + "=".repeat(72));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — only a signed webhook can enable charges."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(72));
}

async function main(): Promise<void> {
  console.log("=".repeat(72));
  console.log("PHASE 2 / CP3 — Connect onboarding, account.updated, webhook trust");
  console.log("=".repeat(72));

  // ---------------------------------------------------------------------
  step("[0] Preconditions");
  // ---------------------------------------------------------------------
  let serverUp = false;
  try {
    const probe = await postWebhook("{}", null);
    serverUp = probe.status === 400; // missing signature — the route is alive
  } catch {
    serverUp = false;
  }
  check(
    `the dev server is reachable at ${APP_URL}`,
    serverUp,
    serverUp
      ? "route responded"
      : `start it with STRIPE_SECRET_KEY=sk_test_dummy_for_verification STRIPE_WEBHOOK_SECRET=${WEBHOOK_SECRET} pnpm dev`,
  );
  // Return through the summary, never around it: an early return that skips
  // the RESULT line makes a missing suite look like a passing one.
  if (!serverUp) {
    summarise();
    return;
  }

  const [instructorA, instructorB] = await Promise.all([
    signIn("instructor@cadence.dev"),
    signIn("tomas@cadence.dev"),
  ]);
  const idOf = async (c: Client) => {
    const {
      data: { user },
    } = await c.auth.getUser();
    if (!user) throw new Error("no session");
    return user.id;
  };
  const [aId, bId] = await Promise.all([idOf(instructorA), idOf(instructorB)]);

  const [listingA] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.profileId, aId));
  const [listingB] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.profileId, bId));
  if (!listingA || !listingB) throw new Error("Seeded listings missing.");

  await snapshot([listingA.id, listingB.id]);

  // Start from a clean, unlinked state so the one-way link can be exercised.
  await db
    .update(instructors)
    .set({
      stripeAccountId: null,
      chargesEnabled: false,
      payoutsEnabled: false,
      isPublished: false,
    })
    .where(eq(instructors.id, listingA.id));
  await db
    .update(instructors)
    .set({
      stripeAccountId: null,
      chargesEnabled: false,
      payoutsEnabled: false,
      isPublished: false,
    })
    .where(eq(instructors.id, listingB.id));

  // ---------------------------------------------------------------------
  step("[1] Who may write Connect state");
  // ---------------------------------------------------------------------
  const privilege = await db.execute<{ who: string; can: boolean }>(`
    SELECT r.rolname AS who,
           has_function_privilege(r.rolname,
             'public.apply_account_updated(text,boolean,boolean)','EXECUTE') AS can
      FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')`);
  const canApply = new Map(privilege.map((r) => [r.who, r.can]));
  check(
    "only service_role may execute apply_account_updated",
    canApply.get("service_role") === true &&
      canApply.get("authenticated") === false &&
      canApply.get("anon") === false,
    [...canApply].map(([k, v]) => `${k}=${v}`).join(" "),
  );

  const eventLogPrivilege = await db.execute<{ n: number }>(`
    SELECT count(*)::int AS n FROM information_schema.table_privileges
     WHERE table_schema='public' AND table_name='stripe_events'
       AND grantee IN ('anon','authenticated','service_role')`);
  check(
    "stripe_events is unreachable by every API role, service_role included",
    Number(eventLogPrivilege[0]?.n) === 0,
    `${eventLogPrivilege[0]?.n} privilege(s)`,
  );

  // An instructor trying it directly over the Data API.
  const forged = await instructorA.rpc("apply_account_updated", {
    p_stripe_account_id: ACCT_A,
    p_charges_enabled: true,
    p_payouts_enabled: true,
  });
  check(
    "an instructor cannot call apply_account_updated themselves",
    forged.error !== null,
    forged.error
      ? `code=${forged.error.code} ${forged.error.message}`
      : "CALL SUCCEEDED — charges_enabled is self-assertable",
  );

  // ---------------------------------------------------------------------
  step("[2] set_instructor_stripe_account is a one-way link");
  // ---------------------------------------------------------------------
  const link1 = await instructorA.rpc("set_instructor_stripe_account", {
    p_instructor_id: listingA.id,
    p_stripe_account_id: ACCT_A,
  });
  check(
    "an instructor links their own listing",
    link1.data === "ok",
    `-> ${String(link1.data ?? link1.error?.message)}`,
  );

  const relink = await instructorA.rpc("set_instructor_stripe_account", {
    p_instructor_id: listingA.id,
    p_stripe_account_id: ACCT_B,
  });
  check(
    "payouts cannot be re-pointed to another account",
    relink.data === "already_linked",
    `-> ${String(relink.data ?? relink.error?.message)}`,
  );

  const crossLink = await instructorB.rpc("set_instructor_stripe_account", {
    p_instructor_id: listingA.id,
    p_stripe_account_id: ACCT_B,
  });
  check(
    "an instructor cannot link somebody else's listing",
    crossLink.data === "forbidden",
    `-> ${String(crossLink.data ?? crossLink.error?.message)}`,
  );

  const stolenAccount = await instructorB.rpc("set_instructor_stripe_account", {
    p_instructor_id: listingB.id,
    p_stripe_account_id: ACCT_A,
  });
  check(
    "one Stripe account cannot back two listings",
    stolenAccount.data === "account_in_use",
    `-> ${String(stolenAccount.data ?? stolenAccount.error?.message)}`,
  );

  // ---------------------------------------------------------------------
  step("[3] An unverified POST is rejected");
  // ---------------------------------------------------------------------
  const genuinePayload = buildAccountUpdatedPayload({
    id: "evt_verify_enable_1",
    accountId: ACCT_A,
    chargesEnabled: true,
    payoutsEnabled: true,
  });

  const noSig = await postWebhook(genuinePayload, null);
  check(
    "no stripe-signature header -> 400",
    noSig.status === 400,
    `status=${noSig.status} body=${noSig.body.slice(0, 60)}`,
  );

  const badSig = await postWebhook(genuinePayload, "t=1,v1=deadbeef");
  check(
    "a bogus signature -> 400",
    badSig.status === 400,
    `status=${badSig.status} body=${badSig.body.slice(0, 60)}`,
  );

  // Signed correctly, then the body altered. This is the attack the raw-body
  // rule exists for: verify before parsing, over the exact bytes.
  const tampered = await postWebhook(
    genuinePayload.replace('"charges_enabled":true', '"charges_enabled":false'),
    sign(genuinePayload),
  );
  check(
    "a valid signature over a DIFFERENT body -> 400",
    tampered.status === 400,
    `status=${tampered.status} body=${tampered.body.slice(0, 60)}`,
  );

  const [afterRejected] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, listingA.id));
  check(
    "no rejected request changed any state",
    afterRejected?.chargesEnabled === false,
    `charges_enabled=${afterRejected?.chargesEnabled}`,
  );

  // ---------------------------------------------------------------------
  step("[4] A verified account.updated is applied");
  // ---------------------------------------------------------------------
  const accepted = await postWebhook(genuinePayload, sign(genuinePayload));
  check(
    "a correctly signed event -> 200",
    accepted.status === 200,
    `status=${accepted.status} body=${accepted.body}`,
  );

  const [enabled] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, listingA.id));
  check(
    "charges_enabled and payouts_enabled are persisted",
    enabled?.chargesEnabled === true && enabled?.payoutsEnabled === true,
    `charges=${enabled?.chargesEnabled} payouts=${enabled?.payoutsEnabled}`,
  );

  const logged = await db.execute<{ type: string; processed: boolean }>(`
    SELECT type, processed_at IS NOT NULL AS processed
      FROM public.stripe_events WHERE stripe_event_id = 'evt_verify_enable_1'`);
  check(
    "the event is recorded and stamped processed",
    logged[0]?.type === "account.updated" && logged[0]?.processed === true,
    `type=${logged[0]?.type} processed=${logged[0]?.processed}`,
  );

  // ---------------------------------------------------------------------
  step("[5] Replaying an identical event changes nothing");
  // ---------------------------------------------------------------------
  // Flip the row underneath first. If the replay were applied, it would put
  // charges back — so this detects a re-apply rather than merely a duplicate
  // insert being swallowed.
  await db
    .update(instructors)
    .set({ chargesEnabled: false, payoutsEnabled: false, isPublished: false })
    .where(eq(instructors.id, listingA.id));

  const replay = await postWebhook(genuinePayload, sign(genuinePayload));
  check(
    "the replay is acknowledged as a duplicate -> 200",
    replay.status === 200 && replay.body.includes("duplicate"),
    `status=${replay.status} body=${replay.body}`,
  );

  const [afterReplay] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, listingA.id));
  check(
    "the replay did NOT re-apply the event",
    afterReplay?.chargesEnabled === false,
    `charges_enabled=${afterReplay?.chargesEnabled} (was forced false before the replay)`,
  );

  const rowCount = await db.execute<{ n: number }>(`
    SELECT count(*)::int AS n FROM public.stripe_events
     WHERE stripe_event_id = 'evt_verify_enable_1'`);
  check(
    "exactly one event row exists after two deliveries",
    Number(rowCount[0]?.n) === 1,
    `${rowCount[0]?.n} row(s)`,
  );

  // ---------------------------------------------------------------------
  step("[6] Publishing is gated on charges_enabled");
  // ---------------------------------------------------------------------
  const admin = await signIn("admin@cadence.dev");

  const tooEarly = await admin.rpc("set_instructor_published", {
    p_instructor_id: listingA.id,
    p_published: true,
  });
  check(
    "an admin cannot publish an instructor Stripe cannot charge",
    tooEarly.data === "stripe_not_ready",
    `-> ${String(tooEarly.data ?? tooEarly.error?.message)}`,
  );

  // Re-enable through the webhook, with a NEW event id.
  const enable2 = buildAccountUpdatedPayload({
    id: "evt_verify_enable_2",
    accountId: ACCT_A,
    chargesEnabled: true,
    payoutsEnabled: true,
  });
  await postWebhook(enable2, sign(enable2));

  const nowOk = await admin.rpc("set_instructor_published", {
    p_instructor_id: listingA.id,
    p_published: true,
  });
  check(
    "once charges are enabled, publishing succeeds",
    nowOk.data === "ok",
    `-> ${String(nowOk.data ?? nowOk.error?.message)}`,
  );

  // ---------------------------------------------------------------------
  step("[7] Losing charges delists the instructor automatically");
  // ---------------------------------------------------------------------
  const disable = buildAccountUpdatedPayload({
    id: "evt_verify_disable_1",
    accountId: ACCT_A,
    chargesEnabled: false,
    payoutsEnabled: false,
  });
  const disabled = await postWebhook(disable, sign(disable));
  check(
    "Stripe disabling charges is accepted, not a constraint error",
    disabled.status === 200,
    `status=${disabled.status} body=${disabled.body}`,
  );

  const [delisted] = await db
    .select()
    .from(instructors)
    .where(eq(instructors.id, listingA.id));
  check(
    "the listing was unpublished in the same statement",
    delisted?.chargesEnabled === false && delisted?.isPublished === false,
    `charges=${delisted?.chargesEnabled} published=${delisted?.isPublished}`,
  );

  // ---------------------------------------------------------------------
  step("[8] A non-charging instructor is unreachable, not merely hidden");
  // ---------------------------------------------------------------------
  const client = await signIn("client@cadence.dev");
  const { data: visible } = await client
    .from("instructors")
    .select("id")
    .eq("id", listingA.id);
  check(
    "a client cannot read the delisted listing at all (RLS, not a filter)",
    (visible ?? []).length === 0,
    `returned ${(visible ?? []).length} row(s)`,
  );

  const openSlot = await db.execute<{ id: string }>(`
    SELECT id FROM public.availability_slots
     WHERE instructor_id = '${listingA.id}' AND status = 'open' LIMIT 1`);
  if (openSlot[0]) {
    const booking = await client.rpc("book_slot", {
      p_slot_id: openSlot[0].id,
    });
    check(
      "book_slot refuses an instructor who cannot take charges",
      booking.data?.status === "instructor_unavailable",
      `-> ${JSON.stringify(booking.data ?? booking.error)}`,
    );
  } else {
    check("an open slot exists to test bookability", false, "none found");
  }

  const unknown = buildAccountUpdatedPayload({
    id: "evt_verify_unknown_1",
    accountId: "acct_never_seen_here",
    chargesEnabled: true,
    payoutsEnabled: true,
  });
  const unknownResult = await postWebhook(unknown, sign(unknown));
  check(
    "an event for an unknown account is acknowledged, not retried forever",
    unknownResult.status === 200,
    `status=${unknownResult.status} body=${unknownResult.body}`,
  );

  summarise();
}

main()
  .then(async () => {
    await restore();
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (error: unknown) => {
    console.error("\nVerification crashed:", error);
    await restore().catch(() => {});
    process.exit(1);
  });

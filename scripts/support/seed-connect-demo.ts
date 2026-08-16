/**
 * Gives the seeded demo instructors real Stripe TEST-mode Connect accounts.
 *
 * Why this exists: src/db/seed.ts deliberately writes placeholder
 * `acct_seed_<name>` ids so that any real Stripe call against a seeded
 * instructor fails loudly rather than silently pretending to work. That is the
 * right default for a seed — but it also means a visitor to the demo can place
 * a hold and then hit "Stripe could not open checkout", because there is no
 * connected account behind the listing. Eleven of twelve bookable instructors
 * were in that state.
 *
 * So this is a one-off provisioning step, run by hand, NOT part of `db:seed`.
 * It creates one connected account per placeholder instructor, pre-filled with
 * Stripe's documented test verification values so the account comes back
 * chargeable immediately instead of waiting on hosted onboarding.
 *
 * TEST MODE ONLY. It refuses to run against a live key — see assertTestMode.
 *
 * ---------------------------------------------------------------------------
 * Two deliberate departures from the app's own Connect path
 * ---------------------------------------------------------------------------
 *
 * 1. These are `controller`-style accounts with no Stripe dashboard, not the
 *    Express accounts src/lib/stripe/connect.ts creates. An Express account
 *    will not accept individual details from the platform — its whole point is
 *    that Stripe collects them through hosted onboarding, which needs a human
 *    with a browser. For twelve fictional instructors that is not a workflow,
 *    it is a wall. Real instructors still go through the Express flow; nothing
 *    in src/ changes.
 *
 * 2. It writes through Drizzle, as the `postgres` role, rather than through
 *    set_instructor_stripe_account(). That function refuses to re-point an
 *    existing link — correctly, since silently moving an instructor's payouts
 *    to a different account is precisely the thing you want to be impossible —
 *    and every one of these already points at a placeholder. Provisioning is a
 *    table-owner job, exactly as seeding is.
 *
 * charges_enabled and payouts_enabled are read back FROM STRIPE rather than
 * assumed. If Stripe says an account is not chargeable, that is what gets
 * stored, and the listing stays unpublished. The app's own rule — that only
 * the signature-verified webhook may set these flags on a live instructor —
 * is untouched; this runs as the table owner at provisioning time, the same
 * standing the seed has.
 */
import "dotenv/config";
import { eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import Stripe from "stripe";
import { instructors, profiles } from "../../src/db/schema";

// DIRECT_URL first: this is a short administrative run, not a serverless
// request, and the transaction pooler on 6543 is the wrong door for it.
const DATABASE_URL = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;

if (!DATABASE_URL)
  throw new Error("Neither DIRECT_URL nor DATABASE_URL is set");
if (!STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is not set");

/**
 * A live key here would create real connected accounts for invented people.
 * The prefix check is crude but it is the only thing standing between a
 * mistyped env file and a genuine mess, so it is a hard stop rather than a
 * warning.
 */
function assertTestMode(key: string): void {
  if (!key.startsWith("sk_test_")) {
    throw new Error(
      "Refusing to run: STRIPE_SECRET_KEY is not a test key (expected sk_test_…). " +
        "This script creates connected accounts for fictional people and must never touch live mode.",
    );
  }
}
assertTestMode(STRIPE_SECRET_KEY);

const stripe = new Stripe(STRIPE_SECRET_KEY);
const sql = postgres(DATABASE_URL, { prepare: false });
const db = drizzle(sql);

/**
 * Stripe's published test values. Each one is a magic token that makes the
 * corresponding verification pass instantly in test mode; none is a plausible
 * real identifier, which is the point.
 * https://docs.stripe.com/connect/testing
 */
const TEST_ADDRESS = {
  line1: "address_full_match",
  city: "Beverly Hills",
  state: "CA",
  postal_code: "90210",
  country: "US",
} as const;
const TEST_SSN_LAST_4 = "0000";
const TEST_ID_NUMBER = "000000000";
const TEST_ROUTING = "110000000";
const TEST_ACCOUNT_NUMBER = "000123456789";
const TEST_PHONE = "0000000000";

/**
 * The magic file token that clears identity verification in test mode.
 *
 * This is the step that actually matters, and it is not obvious. Creating the
 * account with every field filled in still comes back
 * `charges_enabled: false`, because `card_payments` sits at "pending" with
 * individual.verification.document in `requirements.pending_verification` —
 * Stripe is waiting on a photo ID it can never receive for someone who does
 * not exist. Attaching this token satisfies it instantly.
 *
 * Note that `transfers` goes active without it. A destination charge only
 * needs transfers, so payment would in fact have worked — but the app gates
 * the directory, book_slot() and instructors_publishable_check on
 * charges_enabled, and those gates are Phase 2 logic. Making the account
 * genuinely chargeable is the right fix; loosening the gate is not.
 */
const TEST_ID_DOCUMENT = "file_identity_document_success";

/** Teaching services. Used for the account's business profile. */
const MCC = "8299";

function splitName(fullName: string): { first: string; last: string } {
  // Honorifics would end up in Stripe's first_name field otherwise.
  const cleaned = fullName.replace(/^(Dr|Prof|Mr|Mrs|Ms|Mx)\.?\s+/i, "").trim();
  const parts = cleaned.split(/\s+/);
  return {
    first: parts[0] ?? "Demo",
    last: parts.slice(1).join(" ") || "Instructor",
  };
}

async function main(): Promise<void> {
  console.log(
    "Provisioning Stripe TEST Connect accounts for demo instructors\n",
  );

  const rows = await db
    .select({
      instructorId: instructors.id,
      profileId: instructors.profileId,
      accountId: instructors.stripeAccountId,
      published: instructors.isPublished,
      fullName: profiles.fullName,
    })
    .from(instructors)
    .innerJoin(profiles, eq(profiles.id, instructors.profileId))
    // The placeholder is the ONLY selector, and re-runnability comes from the
    // write rule below: the row is updated only once Stripe says the account is
    // chargeable, so a partial run leaves the placeholder in place and the next
    // run retries it.
    //
    // An earlier version also matched "has a real account but charges_enabled
    // is false", meaning to catch a half-finished account. That set is exactly
    // wrong. instructors_publishable_check forbids published-and-not-chargeable,
    // so such a row is necessarily an UNPUBLISHED one — which is Ines Duarte,
    // the seed's deliberate draft listing, whose entire job is to prove the
    // unpublished state renders. The clause could only ever have caught the one
    // instructor it must not touch.
    .where(like(instructors.stripeAccountId, "acct_seed_%"));

  if (rows.length === 0) {
    console.log("Nothing to do: no instructor is on a placeholder account.");
    await sql.end();
    return;
  }

  console.log(`${rows.length} instructor(s) to provision.\n`);

  let created = 0;
  let chargeable = 0;

  for (const row of rows) {
    const name = row.fullName ?? "Demo Instructor";
    const { first, last } = splitName(name);
    // Deterministic, and routed nowhere real.
    const email = `${first.toLowerCase()}.${last.toLowerCase().replace(/\s+/g, "")}@cadence.dev`;

    try {
      const existing = row.accountId ?? "";
      const reuse = existing.startsWith("acct_1");

      const account = reuse
        ? await stripe.accounts.retrieve(existing)
        : await stripe.accounts.create(
            {
              country: "US",
              email,
              business_type: "individual",
              // No Stripe-hosted dashboard and requirements collected by the
              // platform: that combination is what permits setting `individual`
              // and `tos_acceptance` directly below.
              controller: {
                fees: { payer: "application" },
                losses: { payments: "application" },
                stripe_dashboard: { type: "none" },
                requirement_collection: "application",
              },
              capabilities: {
                // Matches REQUESTED_CAPABILITIES in src/lib/stripe/connect.ts: a
                // destination charge needs transfers, and card_payments is what
                // makes charges_enabled mean anything.
                transfers: { requested: true },
                card_payments: { requested: true },
              },
              business_profile: {
                mcc: MCC,
                product_description:
                  "One-to-one instruction booked through Cadence.",
                url: "https://cadence.dev",
              },
              individual: {
                first_name: first,
                last_name: last,
                email,
                phone: TEST_PHONE,
                dob: { day: 1, month: 1, year: 1990 },
                address: { ...TEST_ADDRESS },
                ssn_last_4: TEST_SSN_LAST_4,
                id_number: TEST_ID_NUMBER,
              },
              external_account: {
                object: "bank_account",
                country: "US",
                currency: "usd",
                account_holder_type: "individual",
                routing_number: TEST_ROUTING,
                account_number: TEST_ACCOUNT_NUMBER,
              },
              tos_acceptance: {
                date: Math.floor(Date.now() / 1000),
                ip: "127.0.0.1",
              },
              metadata: {
                instructor_id: row.instructorId,
                profile_id: row.profileId,
                // So these are identifiable as demo fixtures in the dashboard.
                cadence_demo: "true",
              },
            },
            {
              // Stable per instructor, so a retry inside the idempotency
              // window returns the same account rather than a second one.
              idempotencyKey: `cadence-demo-connect-${row.instructorId}`,
            },
          );

      if (!reuse) created += 1;

      // Clear identity verification — but only if it is not already cleared.
      // Stripe rejects a document update on an account it has verified
      // ("You cannot change individual[verification][document][front] via API
      // if an account is verified"), so re-running would fail on exactly the
      // accounts that had already succeeded.
      const verified = account.charges_enabled
        ? account
        : await stripe.accounts.update(account.id, {
            individual: {
              verification: {
                document: { front: TEST_ID_DOCUMENT },
                additional_document: { front: TEST_ID_DOCUMENT },
              },
            },
          });

      // Truth comes back from Stripe, never assumed.
      const canCharge = verified.charges_enabled;
      const canPayout = verified.payouts_enabled;

      if (!canCharge) {
        // Deliberately writes NOTHING. Leaving the acct_seed_ placeholder in
        // place is what makes the next run pick this instructor up again;
        // storing a half-provisioned account id would make the failure
        // permanent and invisible.
        console.log(
          `  WARN ${name.padEnd(22)} ${account.id}  not chargeable — placeholder kept, re-run to retry`,
        );
        continue;
      }

      chargeable += 1;

      await db
        .update(instructors)
        .set({
          stripeAccountId: account.id,
          chargesEnabled: canCharge,
          payoutsEnabled: canPayout,
          isPublished: true,
        })
        .where(eq(instructors.id, row.instructorId));

      console.log(
        `  ok   ${name.padEnd(22)} ${account.id}  charges=${canCharge} payouts=${canPayout}${reuse ? "  (reused)" : ""}`,
      );
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      console.log(`  FAIL ${name.padEnd(22)} ${message}`);
    }
  }

  console.log(
    `\n${created} account(s) created, ${chargeable} of ${rows.length} chargeable.\n` +
      "Instructors whose account is not chargeable have been left unpublished.",
  );

  await sql.end();
}

main().catch(async (error) => {
  console.error(error);
  await sql.end();
  process.exit(1);
});

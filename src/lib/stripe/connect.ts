import "server-only";
import type Stripe from "stripe";
import { stripe } from "./server";

/**
 * Stripe Connect (Express) onboarding.
 *
 * The one rule that shapes this file: **nothing here writes charges_enabled**.
 *
 * It is tempting to fetch the account on the onboarding return URL and save
 * the result immediately — it would make local development work without
 * running `stripe listen`. It is also exactly the hole the acceptance criteria
 * are about. apply_account_updated() is granted to `service_role` alone, and a
 * server action runs on a user-triggered path; giving that path the secret key
 * would mean every instructor-initiated request carried unlimited database
 * authority. So the only writer of charges_enabled is the signature-verified
 * webhook, and the return URL merely sends the instructor back to look.
 *
 * The practical consequence is that `stripe listen` is not optional for local
 * development. That is called out in .env.example and in the dashboard UI.
 */

/** Capabilities a destination charge needs on the connected account. */
const REQUESTED_CAPABILITIES = {
  // Funds reach the instructor as a transfer from the platform's charge.
  transfers: { requested: true },
  // Requested so `charges_enabled` reports something meaningful — it is the
  // field the directory and book_slot() gate on.
  card_payments: { requested: true },
} as const;

export type ConnectAccountRefs = {
  instructorId: string;
  profileId: string;
  email?: string;
};

/**
 * Creates an Express account for an instructor.
 *
 * Returns the account id; persisting it is the caller's job, through
 * set_instructor_stripe_account(), which refuses to re-point an existing link.
 *
 * The instructor id is stamped into metadata so an account can be traced back
 * to a listing from the Stripe dashboard — useful when a webhook arrives for
 * an account that is somehow unknown to us.
 */
export async function createExpressAccount(
  refs: ConnectAccountRefs,
): Promise<string> {
  const account = await stripe().accounts.create(
    {
      type: "express",
      email: refs.email,
      capabilities: REQUESTED_CAPABILITIES,
      metadata: {
        instructor_id: refs.instructorId,
        profile_id: refs.profileId,
      },
    },
    {
      // If a network retry duplicates this request, Stripe returns the SAME
      // account instead of creating a second one. Keyed on the instructor, so
      // it is stable across attempts rather than per-request.
      idempotencyKey: `cadence-connect-account-${refs.instructorId}`,
    },
  );
  return account.id;
}

/**
 * Mints a one-time onboarding link.
 *
 * Account Links are single-use and short-lived by design, so this is called
 * afresh every time — both for first-time onboarding and for the "finish
 * setting up" case, which Stripe treats as the same `account_onboarding` flow.
 */
export async function createOnboardingLink(
  accountId: string,
  origin: string,
): Promise<string> {
  const link = await stripe().accountLinks.create({
    account: accountId,
    // Stripe sends the user here if the link has already been used or expired.
    // That route mints a new one, so an expired link is a redirect rather than
    // a dead end.
    refresh_url: `${origin}/dashboard/instructor/connect/refresh`,
    return_url: `${origin}/dashboard/instructor/connect/return`,
    type: "account_onboarding",
  });
  return link.url;
}

/** What Stripe currently believes about an account. Read-only here. */
export type ConnectStatus = {
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  /** Requirements Stripe is still waiting on, if any. */
  currentlyDue: string[];
  disabledReason: string | null;
};

export function readAccountStatus(account: Stripe.Account): ConnectStatus {
  return {
    chargesEnabled: account.charges_enabled ?? false,
    payoutsEnabled: account.payouts_enabled ?? false,
    detailsSubmitted: account.details_submitted ?? false,
    currentlyDue: account.requirements?.currently_due ?? [],
    disabledReason: account.requirements?.disabled_reason ?? null,
  };
}

/**
 * Fetches an account's live status from Stripe.
 *
 * Used to SHOW the instructor what Stripe thinks while a webhook is still in
 * flight. Deliberately returns data rather than persisting it — see the note
 * at the top of this file.
 */
export async function fetchAccountStatus(
  accountId: string,
): Promise<ConnectStatus | null> {
  try {
    const account = await stripe().accounts.retrieve(accountId);
    return readAccountStatus(account);
  } catch (error) {
    console.error("Connect: could not read account", {
      accountId,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

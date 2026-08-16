"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveOrigin } from "@/lib/site-url";
import { createExpressAccount, createOnboardingLink } from "@/lib/stripe/connect";
import { stripeConfigured } from "@/lib/stripe/server";
import type { ActionState } from "./actions";

/**
 * Stripe Connect onboarding, driven by the instructor.
 *
 * Everything here runs on the caller's own session, so RLS and the column
 * grants apply. Note what this file CANNOT do: it cannot write
 * charges_enabled, because no role it can act as holds that privilege. Its job
 * ends at creating the account and handing the instructor over to Stripe; the
 * signature-verified webhook is what records the outcome.
 *
 * Both actions take the `useActionState` shape so the existing ActionForm
 * drives them unchanged. They return only on failure — the success path is a
 * redirect to Stripe.
 */

function fail(error: string): ActionState {
  return { error, notice: null };
}

type LoadedListing = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  email: string | undefined;
  listing: { id: string; stripe_account_id: string | null };
};

/**
 * Resolves the caller's OWN listing.
 *
 * Server Actions are reachable by direct POST, so ownership is never taken
 * from the request: the listing is looked up by the caller's uid, and
 * instructors_select_own is what returns it.
 */
async function loadOwnListing(): Promise<LoadedListing | ActionState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("Please sign in.");

  const { data: listing } = await supabase
    .from("instructors")
    .select("id, stripe_account_id")
    .eq("profile_id", user.id)
    .maybeSingle();

  if (!listing) return fail("Create your listing before connecting Stripe.");

  return {
    supabase,
    userId: user.id,
    email: user.email ?? undefined,
    listing,
  };
}

function isFailure(value: LoadedListing | ActionState): value is ActionState {
  return "error" in value;
}

/**
 * Starts (or resumes) Express onboarding, then hands the browser to Stripe.
 *
 * Account creation and linking are two steps that must not drift. If the
 * account is created but set_instructor_stripe_account() then fails, a naive
 * retry would create a SECOND Connect account and orphan the first — so
 * account creation carries an idempotency key derived from the instructor id,
 * which makes Stripe return the same account instead.
 */
export async function startConnectOnboardingAction(): Promise<ActionState> {
  if (!stripeConfigured()) {
    return fail("Stripe is not configured here. Set STRIPE_SECRET_KEY.");
  }

  const loaded = await loadOwnListing();
  if (isFailure(loaded)) return loaded;
  const { supabase, userId, email, listing } = loaded;

  let accountId = listing.stripe_account_id;
  let onboardingUrl: string;

  try {
    if (!accountId) {
      accountId = await createExpressAccount({
        instructorId: listing.id,
        profileId: userId,
        email,
      });

      // One-way link, enforced in SQL: the UPDATE only matches a row whose
      // stripe_account_id is still NULL, so this cannot re-point payouts.
      const { data: linkResult, error: linkError } = await supabase.rpc(
        "set_instructor_stripe_account",
        { p_instructor_id: listing.id, p_stripe_account_id: accountId },
      );

      if (linkError) {
        return fail("Could not save the Stripe account. Please retry.");
      }

      if (linkResult === "already_linked") {
        // Two tabs raced and the other won. Continue with what is stored.
        const { data: fresh } = await supabase
          .from("instructors")
          .select("stripe_account_id")
          .eq("id", listing.id)
          .maybeSingle();
        accountId = fresh?.stripe_account_id ?? accountId;
      } else if (linkResult !== "ok") {
        return fail(`Could not link the Stripe account (${linkResult}).`);
      }
    }

    onboardingUrl = await createOnboardingLink(accountId, await resolveOrigin());
  } catch (error) {
    console.error("Connect onboarding failed", {
      instructorId: listing.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return fail("Stripe could not start onboarding. Please try again.");
  }

  // Outside the try: redirect() signals by throwing, so catching it here would
  // swallow the navigation and report a bogus error. The URL is absolute and
  // external, which redirect() supports.
  redirect(onboardingUrl);
}

/**
 * Mints a fresh Account Link for an instructor who already has an account.
 * Account Links are single-use, so "continue where I left off" is a new link
 * every time rather than a stored one.
 */
export async function refreshConnectOnboardingAction(): Promise<ActionState> {
  if (!stripeConfigured()) {
    return fail("Stripe is not configured here. Set STRIPE_SECRET_KEY.");
  }

  const loaded = await loadOwnListing();
  if (isFailure(loaded)) return loaded;
  const { listing } = loaded;

  if (!listing.stripe_account_id) {
    return fail("No Stripe account yet — start onboarding first.");
  }

  let onboardingUrl: string;
  try {
    onboardingUrl = await createOnboardingLink(
      listing.stripe_account_id,
      await resolveOrigin(),
    );
  } catch (error) {
    console.error("Connect refresh failed", {
      instructorId: listing.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return fail("Stripe could not open onboarding. Please try again.");
  }

  redirect(onboardingUrl);
}

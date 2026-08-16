import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveOrigin } from "@/lib/site-url";
import { createOnboardingLink } from "@/lib/stripe/connect";

/**
 * Stripe's `refresh_url`. It sends the instructor here when the Account Link
 * they followed is no longer usable — Account Links are single-use and expire
 * within minutes, so this is a routine path, not an error path.
 *
 * The fix is simply to mint another link and continue, which turns a dead link
 * into an invisible hop. Onboarding state lives in Stripe, so nothing is lost.
 *
 * Runs on the instructor's own session and looks the listing up BY their uid,
 * so this cannot be used to generate an onboarding link for somebody else's
 * account.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<never> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/login?next=${encodeURIComponent("/dashboard/instructor")}`,
    );
  }

  const { data: listing } = await supabase
    .from("instructors")
    .select("id, stripe_account_id")
    .eq("profile_id", user.id)
    .maybeSingle();

  if (!listing?.stripe_account_id) {
    redirect("/dashboard/instructor?connect=missing");
  }

  let url: string;
  try {
    url = await createOnboardingLink(
      listing.stripe_account_id,
      await resolveOrigin(),
    );
  } catch (error) {
    console.error("Connect refresh_url could not mint a link", {
      instructorId: listing.id,
      message: error instanceof Error ? error.message : String(error),
    });
    redirect("/dashboard/instructor?connect=error");
  }

  // Outside the try: redirect() signals by throwing.
  redirect(url);
}

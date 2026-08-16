import { redirect } from "next/navigation";

/**
 * Where Stripe sends the instructor when they finish (or abandon) onboarding.
 *
 * It deliberately writes nothing. Reaching this URL proves only that a browser
 * was pointed at it — Stripe does not sign the redirect, and the instructor
 * could navigate here by hand at any time. The authoritative update is the
 * signature-verified `account.updated` webhook.
 *
 * So this is a signpost, not a state transition: it bounces back to the
 * dashboard with a marker so the page can explain that the status is being
 * confirmed.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<never> {
  redirect("/dashboard/instructor?connect=returned");
}

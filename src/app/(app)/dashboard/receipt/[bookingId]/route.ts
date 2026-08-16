import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { stripe, stripeConfigured } from "@/lib/stripe/server";

/**
 * Redirects to Stripe's hosted receipt for a booking.
 *
 * The receipt URL is not stored. It lives on the Charge, and fetching it here
 * — once, when someone clicks — is better than an extra outbound call inside
 * the webhook, whose job is to be reliable rather than complete.
 *
 * Authorisation is structural rather than a check: the booking is read through
 * the CALLER's session, so bookings_select_own (or _instructor / _admin)
 * decides what is visible. A client asking for someone else's booking id gets
 * nothing back and is bounced — there is no ownership comparison here to get
 * wrong.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// RouteContext is a generated global in Next 16 — no import, and it types
// `params` from the route literal.
export async function GET(
  _request: Request,
  context: RouteContext<"/dashboard/receipt/[bookingId]">,
): Promise<never> {
  const { bookingId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent("/dashboard")}`);
  }

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, payment_status, stripe_payment_intent_id")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking?.stripe_payment_intent_id || booking.payment_status === "pending") {
    redirect("/dashboard?receipt=unavailable");
  }

  if (!stripeConfigured()) {
    redirect("/dashboard?receipt=unavailable");
  }

  let receiptUrl: string | null = null;
  try {
    const intent = await stripe().paymentIntents.retrieve(
      booking.stripe_payment_intent_id,
      { expand: ["latest_charge"] },
    );
    const charge = intent.latest_charge;
    // Expanded, so this is the Charge object rather than its id.
    if (charge && typeof charge !== "string") {
      receiptUrl = charge.receipt_url ?? null;
    }
  } catch (error) {
    console.error("receipt: could not read the charge", {
      bookingId,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  if (!receiptUrl) {
    redirect("/dashboard?receipt=unavailable");
  }

  // Outside any try: redirect() signals by throwing. External absolute URL,
  // which redirect() supports.
  redirect(receiptUrl);
}

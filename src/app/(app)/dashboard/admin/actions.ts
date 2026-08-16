"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { refundBookingPayment } from "@/lib/stripe/refund";
import { DEMO_REFUSAL, demoMode } from "@/lib/demo";
import type { ActionState } from "../instructor/actions";

/**
 * Admin mutations.
 *
 * Publishing is the one thing no `authenticated` role can do directly:
 * `is_published` appears in no column grant, so even instructors_update_admin
 * cannot write it. It goes through set_instructor_published(), a SECURITY
 * DEFINER function that re-checks is_admin() in SQL.
 *
 * That re-check is the actual guard. This action's own caller check only
 * shapes the error message — the RPC returns 'forbidden' to a non-admin no
 * matter how it is invoked.
 *
 * ---------------------------------------------------------------------------
 * The demo guard
 * ---------------------------------------------------------------------------
 * Both mutations below refuse outright while NEXT_PUBLIC_DEMO_MODE is on. The
 * admin credentials are printed on the login page of the deployed demo, so
 * anybody can sign in as an admin; unpublishing an instructor or refunding a
 * booking would then be one click away for a passing stranger, and would
 * persist for every later visitor.
 *
 * Three things about how this is written:
 *
 *   It runs ON THE SERVER. `demoMode()` reads process.env inside a server
 *   action, so the value is the deployment's, not the browser's. The copy of
 *   the flag compiled into the client bundle cannot influence this.
 *
 *   It only ever REFUSES. The flag can take a capability away and can never
 *   grant one. Turning it off restores nothing that is_admin() and RLS were
 *   not already protecting — it just stops the app volunteering credentials.
 *
 *   It returns a notice rather than an error, because nothing went wrong. The
 *   demo declined, and the words are the same in the toast as in the panel.
 */
export async function setPublishedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (demoMode()) return { error: null, notice: DEMO_REFUSAL };

  const instructorId = formData.get("instructorId");
  const published = formData.get("published");

  if (typeof instructorId !== "string" || instructorId === "") {
    return { error: "No listing selected.", notice: null };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_instructor_published", {
    p_instructor_id: instructorId,
    p_published: published === "true",
  });

  if (error) return { error: error.message, notice: null };

  revalidatePath("/dashboard/admin");
  revalidatePath("/instructors");

  // Exhaustive over the function's documented return values.
  switch (data) {
    case "ok":
      return {
        error: null,
        notice: published === "true" ? "Listing published." : "Listing unpublished.",
      };
    case "forbidden":
      return { error: "Only admins can publish listings.", notice: null };
    case "not_found":
      return { error: "That listing no longer exists.", notice: null };
    case "incomplete_listing":
      return {
        error:
          "That listing needs a category and an hourly rate before it can go live.",
        notice: null,
      };
    case "stripe_not_ready":
      return {
        error:
          "That instructor has not finished Stripe onboarding, so they cannot take payment yet.",
        notice: null,
      };
    default:
      return { error: `Unexpected result: ${String(data)}`, notice: null };
  }
}

/**
 * Refunds a booking.
 *
 * Note what this does NOT do: write `payment_status = 'refunded'`. It asks
 * Stripe for the refund and stops. Stripe's `charge.refunded` webhook is what
 * moves the row, through mark_booking_refunded_by_intent().
 *
 * That split is the point. The database should record what happened, not what
 * was requested — a refund that fails at Stripe must not leave a booking
 * marked refunded, and this action cannot cause that even if it wanted to,
 * because no role it can act as may write the column.
 */
export async function refundBookingAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Before the admin check, not after: refusing early means the demo never
  // reaches Stripe at all, so there is no refund to be half-issued.
  if (demoMode()) return { error: null, notice: DEMO_REFUSAL };

  const bookingId = formData.get("bookingId");
  if (typeof bookingId !== "string" || bookingId === "") {
    return { error: "No booking selected.", notice: null };
  }

  const supabase = await createClient();

  // Server Actions are reachable by direct POST. Without this, a client could
  // refund their OWN booking — bookings_select_own would happily return it.
  // is_admin() is a SECURITY DEFINER function, so this is the same answer the
  // policies use.
  const { data: isAdmin, error: adminError } = await supabase.rpc("is_admin");
  if (adminError || isAdmin !== true) {
    return { error: "Only admins can issue refunds.", notice: null };
  }

  // bookings_select_admin returns any booking; a non-admin never reaches here.
  const { data: booking } = await supabase
    .from("bookings")
    .select("id, payment_status, stripe_payment_intent_id")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) return { error: "That booking no longer exists.", notice: null };

  if (booking.payment_status !== "paid") {
    return {
      error: `Only a paid booking can be refunded (this one is ${booking.payment_status}).`,
      notice: null,
    };
  }

  if (!booking.stripe_payment_intent_id) {
    // Pre-payments bookings, and the reason amount_cents is nullable.
    return {
      error: "That booking has no Stripe payment to refund.",
      notice: null,
    };
  }

  const result = await refundBookingPayment(
    booking.stripe_payment_intent_id,
    booking.id,
    "admin",
  );

  if ("error" in result) {
    return { error: `Stripe refused the refund: ${result.error}`, notice: null };
  }

  revalidatePath("/dashboard/admin");

  return {
    error: null,
    notice:
      "Refund issued. The booking will show as refunded once Stripe confirms it by webhook.",
  };
}

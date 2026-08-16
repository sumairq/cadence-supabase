import "server-only";
import { stripe } from "./server";

/**
 * Refunds a destination charge, completely.
 *
 * Two flags are doing real work here, and omitting either leaves money in the
 * wrong place:
 *
 *   reverse_transfer      — pulls the instructor's share back out of their
 *                           connected account. Without it the client is
 *                           refunded from the platform's balance while the
 *                           instructor keeps the transfer.
 *   refund_application_fee — returns the platform's cut too. A refunded
 *                           session should not leave Cadence holding a fee for
 *                           a lesson that is not happening.
 *
 * Idempotency is keyed on the booking, so a webhook retry that re-enters this
 * path returns the original refund rather than issuing a second one.
 */
export async function refundBookingPayment(
  paymentIntentId: string,
  bookingId: string,
  reason: "stale_hold" | "admin",
): Promise<{ id: string } | { error: string }> {
  try {
    const refund = await stripe().refunds.create(
      {
        payment_intent: paymentIntentId,
        reverse_transfer: true,
        refund_application_fee: true,
        metadata: { booking_id: bookingId, cadence_reason: reason },
      },
      { idempotencyKey: `cadence-refund-${bookingId}` },
    );
    return { id: refund.id };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Stripe refund failed", { bookingId, paymentIntentId, message });
    return { error: message };
  }
}

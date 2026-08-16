import "server-only";
import { stripe } from "./server";
import { platformFeeCents, checkoutExpiresAt } from "./pricing";

/**
 * Checkout Session creation, for a slot that book_slot() has already held.
 *
 * Two things about this file are deliberate and worth stating up front.
 *
 * 1. It WRITES NOTHING to our database.
 *
 *    The obvious design stores the session id on the booking at creation time.
 *    That would need an UPDATE grant on bookings for `authenticated`, and there
 *    isn't one — payment state is webhook-driven, and adding a client-callable
 *    writer for it would be a hole in exactly the wall Phase 2 is building.
 *
 *    Nothing needs it anyway. The booking id travels in session metadata AND in
 *    payment_intent metadata, so every webhook can find its booking; and the
 *    session id, payment intent id, and the fee Stripe ACTUALLY took are all
 *    recorded from the verified event, where they are facts rather than
 *    intentions.
 *
 * 2. Resuming an abandoned checkout is free.
 *
 *    The idempotency key is derived from the booking id, so a second call for
 *    the same booking returns the SAME session rather than creating a rival
 *    one. Combined with book_slot() handing back an existing hold, a client who
 *    reloads or reopens the tab lands back on the same payment page. Stripe
 *    expires idempotency keys after 24 hours, comfortably longer than a
 *    15-minute hold.
 */

/** Single currency by design — multi-currency is explicitly out of scope. */
const CURRENCY = "usd";

export type CheckoutInput = {
  bookingId: string;
  slotId: string;
  instructorId: string;
  /** The connected account funds are transferred to. */
  stripeAccountId: string;
  /** Computed in Postgres by book_slot(), never supplied by the browser. */
  amountCents: number;
  /** When the slot's reservation lapses, from the database. */
  heldUntil: Date;
  instructorName: string;
  sessionLabel: string;
  clientEmail?: string;
  origin: string;
};

export type CheckoutSession = {
  url: string;
  id: string;
  applicationFeeCents: number;
};

export async function createCheckoutSession(
  input: CheckoutInput,
): Promise<CheckoutSession> {
  const feeCents = platformFeeCents(input.amountCents);

  const expiresAt = checkoutExpiresAt(input.heldUntil);

  const session = await stripe().checkout.sessions.create(
    {
      mode: "payment",
      // Shown in the Stripe dashboard next to the payment.
      client_reference_id: input.bookingId,
      customer_email: input.clientEmail,
      expires_at: expiresAt,

      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: CURRENCY,
            // The authoritative amount, straight from book_slot(). There is no
            // code path by which a browser-supplied number reaches this field.
            unit_amount: input.amountCents,
            product_data: {
              name: `Session with ${input.instructorName}`,
              description: input.sessionLabel,
            },
          },
        },
      ],

      // Destination charge: the platform is the merchant of record, takes the
      // fee, and Stripe transfers the remainder to the instructor's account.
      payment_intent_data: {
        application_fee_amount: feeCents,
        transfer_data: { destination: input.stripeAccountId },
        // Repeated here because payment_intent.payment_failed carries a
        // PaymentIntent, not a Session — without this, that event could not be
        // traced back to a booking.
        metadata: {
          booking_id: input.bookingId,
          slot_id: input.slotId,
        },
      },

      metadata: {
        booking_id: input.bookingId,
        slot_id: input.slotId,
        instructor_id: input.instructorId,
      },

      // Carries the booking id so the confirmation page can name the session
      // back. That page is READ-ONLY: arriving there is a browser following a
      // redirect, not proof of payment, and only the signed webhook writes
      // payment state. An id in a query string is safe here because the page
      // reads it through the caller's own session — bookings_select_own means
      // somebody else's id returns no row.
      success_url: `${input.origin}/booking/confirmed?b=${input.bookingId}`,
      // Back to the instructor, where the slot list will show it as taken
      // until the hold lapses.
      cancel_url: `${input.origin}/instructors/${input.instructorId}?checkout=cancelled`,
    },
    {
      // Derived from the booking, so a retry — or a second tab — resolves to
      // the same session instead of a competing one.
      idempotencyKey: `cadence-checkout-${input.bookingId}`,
    },
  );

  if (!session.url) {
    throw new Error(`Stripe returned a session with no URL (${session.id})`);
  }

  return {
    url: session.url,
    id: session.id,
    applicationFeeCents: feeCents,
  };
}

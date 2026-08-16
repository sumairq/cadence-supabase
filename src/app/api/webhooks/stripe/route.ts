import type Stripe from "stripe";
import { stripe } from "@/lib/stripe/server";
import { platformFeeCents } from "@/lib/stripe/pricing";
import { refundBookingPayment } from "@/lib/stripe/refund";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * The Stripe webhook. The only place in the app that uses the service-role key,
 * and the only writer of payment and Connect state.
 *
 * Node runtime, not Edge: signature verification needs Node's crypto, and the
 * Stripe SDK's `constructEventAsync` is what works in both — but the service
 * client and the SDK are both happier on Node, and nothing here benefits from
 * edge proximity.
 *
 * Response discipline, which Stripe reads as instructions:
 *   400 — not from Stripe, or too old. Retrying cannot help; stop.
 *   500 — our side failed. Retry, please.
 *   200 — handled, or consciously ignored.
 */
export const runtime = "nodejs";
// A webhook must never be prerendered or cached — it is a side effect.
export const dynamic = "force-dynamic";

/** Events this handler acts on. Anything else is acknowledged and ignored. */
const HANDLED = new Set<string>([
  "account.updated",
  "checkout.session.completed",
  "checkout.session.expired",
  "payment_intent.payment_failed",
  "charge.refunded",
]);

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error("Stripe webhook: STRIPE_WEBHOOK_SECRET is not set");
    // 500, not 200: this is our misconfiguration, and we want Stripe to retry
    // once it is fixed rather than silently dropping real events.
    return new Response("Webhook secret not configured", { status: 500 });
  }

  // The RAW body. Not request.json() — the signature is computed over the
  // exact bytes Stripe sent, and any parse-then-restringify changes them
  // (key order, whitespace, unicode escaping) and invalidates the signature.
  // Reading it as text also means an unverified payload is never parsed.
  const payload = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return new Response("Missing stripe-signature header", { status: 400 });
  }

  let event: Stripe.Event;
  try {
    // Verifies the HMAC and the timestamp (replay window). Throws on any
    // mismatch, so everything below this line is known to have come from
    // Stripe.
    event = await stripe().webhooks.constructEventAsync(
      payload,
      signature,
      secret,
    );
  } catch (error) {
    // 400, deliberately: the request is not from Stripe, or is too old.
    // Retrying will not help, and Stripe treats 4xx as "stop".
    console.warn("Stripe webhook: signature verification failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return new Response("Invalid signature", { status: 400 });
  }

  const supabase = createServiceRoleClient();

  // Idempotency, before any effect. Stripe does not promise at-most-once
  // delivery — retries after a timeout are normal, and the same event can
  // arrive twice concurrently. The INSERT is the claim; losing it means
  // somebody else already has this event.
  const { data: claim, error: claimError } = await supabase.rpc(
    "record_stripe_event",
    { p_event_id: event.id, p_type: event.type },
  );

  if (claimError) {
    console.error("Stripe webhook: could not record event", {
      id: event.id,
      message: claimError.message,
    });
    // 500 so Stripe retries — we genuinely do not know if this was applied.
    return new Response("Event log unavailable", { status: 500 });
  }

  if (claim === "duplicate") {
    // Already seen. Do nothing at all, and say so successfully.
    return Response.json({ received: true, duplicate: true });
  }

  try {
    if (HANDLED.has(event.type)) {
      await handleEvent(event, supabase);
    }
    // Unhandled types are still claimed and marked processed: they were
    // delivered and consciously ignored, which is different from "pending".
    await supabase.rpc("mark_stripe_event_processed", {
      p_event_id: event.id,
    });
  } catch (error) {
    console.error("Stripe webhook: handler failed", {
      id: event.id,
      type: event.type,
      message: error instanceof Error ? error.message : String(error),
    });
    // The event stays claimed with processed_at NULL, which is the signal to
    // look at when reconciling. Non-2xx so Stripe retries — note the retry
    // will be seen as a duplicate and skipped, so a genuinely failed handler
    // needs the row cleared deliberately. That is the safe direction: better
    // a visible stuck event than a silently doubled one.
    return new Response("Handler failed", { status: 500 });
  }

  return Response.json({ received: true });
}

type ServiceClient = ReturnType<typeof createServiceRoleClient>;

async function handleEvent(
  event: Stripe.Event,
  supabase: ServiceClient,
): Promise<void> {
  switch (event.type) {
    case "account.updated": {
      const account = event.data.object;
      // charges_enabled and payouts_enabled are Stripe's answer about this
      // account. apply_account_updated() also clears is_published when charges
      // go away — required, because instructors_publishable_check forbids a
      // published listing that cannot take money.
      const { data, error } = await supabase.rpc("apply_account_updated", {
        p_stripe_account_id: account.id,
        p_charges_enabled: account.charges_enabled ?? false,
        p_payouts_enabled: account.payouts_enabled ?? false,
      });

      if (error) throw new Error(`apply_account_updated: ${error.message}`);

      if (data === "unknown_account") {
        // Not an error worth retrying: an account we have no listing for.
        // Most often a leftover from a previous test database pointed at the
        // same Stripe account.
        console.warn("Stripe webhook: account.updated for unknown account", {
          accountId: account.id,
        });
      }
      return;
    }

    case "checkout.session.completed": {
      const session = event.data.object;

      // Checkout can complete without the money having arrived — delayed
      // methods settle later and report through async_payment_succeeded. Only
      // a genuinely paid session may promote a slot.
      if (session.payment_status !== "paid") {
        console.info("Stripe webhook: session completed but not paid", {
          sessionId: session.id,
          paymentStatus: session.payment_status,
        });
        return;
      }

      const bookingId = session.metadata?.booking_id;
      if (!bookingId) {
        // Nothing to apply it to. Retrying will not add the metadata.
        console.warn("Stripe webhook: completed session with no booking_id", {
          sessionId: session.id,
        });
        return;
      }

      const paymentIntentId = readId(session.payment_intent);
      const amountCents = session.amount_total ?? null;

      // The fee is recomputed from the same constant that produced the
      // application_fee_amount we sent, rather than read back from the
      // PaymentIntent. Retrieving the PI would be marginally more
      // authoritative, but it puts an outbound API call — and a new failure
      // mode — inside a handler whose job is to be reliable. If reconciliation
      // ever needs the definitive figure, it is on the PaymentIntent.
      const feeCents = amountCents === null ? null : platformFeeCents(amountCents);

      const { data, error } = await supabase.rpc("confirm_booking_payment", {
        p_booking_id: bookingId,
        p_session_id: session.id,
        p_payment_intent_id: paymentIntentId ?? "",
        p_amount_cents: amountCents,
        p_application_fee_cents: feeCents,
      });

      if (error) throw new Error(`confirm_booking_payment: ${error.message}`);

      if (data === "slot_taken") {
        // The 15-minute hold lapsed, someone else took the slot, and this
        // client paid anyway — the window Stripe's 30-minute session minimum
        // forces open. We are holding money for a session we cannot deliver.
        console.warn("Stripe webhook: paid for a slot already taken — refunding", {
          bookingId,
          sessionId: session.id,
        });

        if (!paymentIntentId) {
          // Cannot refund without it; surface loudly rather than silently
          // keeping the money.
          throw new Error(
            `Booking ${bookingId} needs a refund but the session has no payment intent`,
          );
        }

        const refund = await refundBookingPayment(
          paymentIntentId,
          bookingId,
          "stale_hold",
        );
        if ("error" in refund) {
          // Retry: the booking is still 'failed' with its payment intent
          // recorded, so a later attempt has everything it needs.
          throw new Error(`refund failed for booking ${bookingId}`);
        }
      }
      return;
    }

    case "checkout.session.expired": {
      const session = event.data.object;
      const bookingId = session.metadata?.booking_id;
      if (!bookingId) return;

      await releaseBooking(supabase, {
        bookingId,
        sessionId: session.id,
        paymentIntentId: readId(session.payment_intent),
        reason: "session expired",
      });
      return;
    }

    case "payment_intent.payment_failed": {
      const intent = event.data.object;
      // From payment_intent_data.metadata — a PaymentIntent carries no session,
      // which is exactly why the booking id is stamped on both.
      const bookingId = intent.metadata?.booking_id;
      if (!bookingId) return;

      await releaseBooking(supabase, {
        bookingId,
        sessionId: null,
        paymentIntentId: intent.id,
        reason: intent.last_payment_error?.message ?? "payment failed",
      });
      return;
    }

    case "charge.refunded": {
      const charge = event.data.object;
      const paymentIntentId = readId(charge.payment_intent);
      if (!paymentIntentId) return;

      // The admin dashboard asks Stripe for the refund; this is what records
      // it. Deliberately not written by the dashboard action — our row should
      // say what happened, not what was requested.
      const { data, error } = await supabase.rpc(
        "mark_booking_refunded_by_intent",
        { p_payment_intent_id: paymentIntentId },
      );

      if (error) {
        throw new Error(`mark_booking_refunded_by_intent: ${error.message}`);
      }

      if (data === "not_paid") {
        // Usually the stale-hold refund from confirm_booking_payment: that
        // booking is 'failed', its refund is already accounted for, and
        // promoting it to 'refunded' would make it live again and collide
        // with whoever actually holds the slot.
        console.info("Stripe webhook: refund for a booking that is not paid", {
          paymentIntentId,
        });
      }
      return;
    }

    default:
      return;
  }
}

/**
 * Stripe fields are `string | ExpandedObject | null` depending on expansion.
 * Nothing here expands, but narrowing beats asserting.
 */
function readId(value: string | { id: string } | null | undefined): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return value.id;
  return null;
}

async function releaseBooking(
  supabase: ServiceClient,
  args: {
    bookingId: string;
    sessionId: string | null;
    paymentIntentId: string | null;
    reason: string;
  },
): Promise<void> {
  const { data, error } = await supabase.rpc("fail_booking_payment", {
    p_booking_id: args.bookingId,
    p_session_id: args.sessionId,
    p_payment_intent_id: args.paymentIntentId,
  });

  if (error) throw new Error(`fail_booking_payment: ${error.message}`);

  if (data === "not_pending") {
    // Already resolved — most often the sweeper got there first, which is the
    // normal outcome given the hold expires before the session does. Nothing
    // to do, and nothing wrong.
    console.info("Stripe webhook: booking was already resolved", {
      bookingId: args.bookingId,
      reason: args.reason,
    });
  }
}

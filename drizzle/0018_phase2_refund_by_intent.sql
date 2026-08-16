-- Cadence Phase 2 — record a refund that Stripe has confirmed.
--
-- The admin dashboard does NOT write 'refunded' itself. It asks Stripe for a
-- refund, and Stripe's `charge.refunded` webhook is what moves the row — the
-- same discipline as every other payment transition in this phase, and the
-- reason is the same: our record should say what happened, not what we asked
-- for. A refund that fails at Stripe must not leave a booking marked refunded.
--
-- Keyed on the payment intent rather than a booking id because a Charge is
-- what `charge.refunded` carries, and Charge metadata is not inherited from
-- the PaymentIntent — so the intent id is the reliable join.

CREATE OR REPLACE FUNCTION "public"."mark_booking_refunded_by_intent"(
  p_payment_intent_id text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_id uuid;
BEGIN
  IF p_payment_intent_id IS NULL OR BTRIM(p_payment_intent_id) = '' THEN
    RETURN 'invalid';
  END IF;

  -- Only a paid booking can become refunded. A 'failed' booking carrying a
  -- payment intent is the stale-hold case from confirm_booking_payment(): its
  -- refund is already accounted for, and promoting it to 'refunded' would make
  -- it live again and collide with whoever actually holds the slot.
  UPDATE public.bookings
     SET payment_status = 'refunded'
   WHERE stripe_payment_intent_id = p_payment_intent_id
     AND payment_status = 'paid'
  RETURNING id INTO v_booking_id;

  IF NOT FOUND THEN
    RETURN 'not_paid';
  END IF;

  -- The slot deliberately stays 'booked'. A refund is a commercial decision
  -- about a session that was sold; putting it back on the market underneath
  -- the client would be a different decision, and not one a webhook should
  -- make on its own.
  RETURN 'ok';
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."mark_booking_refunded_by_intent"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mark_booking_refunded_by_intent"(text) TO "service_role";

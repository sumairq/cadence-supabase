-- Cadence Phase 2 — the payment state transitions the webhook applies.
--
-- All service_role only. `authenticated` cannot reach any of them, and
-- service_role holds no table privileges, so these functions are the entire
-- surface through which payment state can change.
--
-- Each is ONE transaction (the function body), which is what makes
-- "mark paid AND promote the slot" atomic rather than two writes that could
-- half-apply.

-- ===========================================================================
-- 1. confirm_booking_payment — checkout.session.completed
-- ===========================================================================
-- Promotes a held slot to 'booked' and its booking to 'paid'.
--
-- The interesting case is the THIRD one below, and it exists because Stripe
-- will not let a Checkout Session expire in under 30 minutes while our hold is
-- 15. So there is a real window where the hold has already lapsed — the
-- sweeper marked the booking 'failed' and reopened the slot — and the client
-- then completes payment anyway.
--
-- Two things can be true in that window, and the difference matters:
--
--   (a) nobody else took the slot. The client paid and the slot is free, so
--       the right answer is to give it to them. Flipping the booking back to
--       a live status is exactly what the partial unique index adjudicates:
--       if it succeeds, no rival booking existed.
--
--   (b) somebody else did take it. The same UPDATE raises unique_violation,
--       and we are holding money for a slot we cannot deliver. The caller
--       refunds.
--
-- Note that (a) and (b) are decided by Postgres, not by a read-then-decide in
-- application code — the same principle as the original booking race.
CREATE OR REPLACE FUNCTION "public"."confirm_booking_payment"(
  p_booking_id            uuid,
  p_session_id            text,
  p_payment_intent_id     text,
  p_amount_cents          integer,
  p_application_fee_cents integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_booking
    FROM public.bookings
   WHERE id = p_booking_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Already applied. Not an error: Stripe retries, and the event log should
  -- have caught it, but a second safety net costs nothing.
  IF v_booking.payment_status = 'paid' THEN
    RETURN 'already_paid';
  END IF;

  IF v_booking.payment_status = 'refunded' THEN
    RETURN 'already_refunded';
  END IF;

  IF v_booking.payment_status = 'failed' THEN
    -- The lapsed-hold case. Try to recover the slot; the unique index decides.
    BEGIN
      UPDATE public.bookings
         SET payment_status             = 'paid',
             stripe_checkout_session_id = p_session_id,
             stripe_payment_intent_id   = p_payment_intent_id,
             amount_cents               = COALESCE(p_amount_cents, amount_cents),
             application_fee_cents      = p_application_fee_cents
       WHERE id = p_booking_id;
    EXCEPTION
      WHEN unique_violation THEN
        -- Someone else holds or owns this slot. Keep the booking 'failed' —
        -- promoting it would collide — but record the payment references so
        -- the refund is traceable from this row.
        --
        -- 'failed' with a non-null payment intent is precisely the signature
        -- of "money was taken for a slot we could not deliver".
        UPDATE public.bookings
           SET stripe_checkout_session_id = p_session_id,
               stripe_payment_intent_id   = p_payment_intent_id
         WHERE id = p_booking_id;
        RETURN 'slot_taken';
    END;

    UPDATE public.availability_slots
       SET status = 'booked', held_until = NULL
     WHERE id = v_booking.slot_id;

    RETURN 'recovered';
  END IF;

  -- The ordinary path: still pending, hold still live.
  UPDATE public.bookings
     SET payment_status             = 'paid',
         stripe_checkout_session_id = p_session_id,
         stripe_payment_intent_id   = p_payment_intent_id,
         amount_cents               = COALESCE(p_amount_cents, amount_cents),
         application_fee_cents      = p_application_fee_cents
   WHERE id = p_booking_id;

  -- Same transaction as the line above. This is the ONLY place a slot becomes
  -- 'booked'; book_slot() only ever holds.
  UPDATE public.availability_slots
     SET status = 'booked', held_until = NULL
   WHERE id = v_booking.slot_id;

  RETURN 'ok';
END;
$$;
--> statement-breakpoint

-- ===========================================================================
-- 2. fail_booking_payment — checkout.session.expired, payment_intent.payment_failed
-- ===========================================================================
-- Releases the slot and marks the booking failed.
--
-- Scoped to `payment_status = 'pending'` deliberately. A paid or refunded
-- booking must never be walked back by a late failure event — Stripe can
-- deliver out of order, and a payment_intent.payment_failed for an earlier
-- attempt must not undo a subsequent success.
CREATE OR REPLACE FUNCTION "public"."fail_booking_payment"(
  p_booking_id        uuid,
  p_session_id        text,
  p_payment_intent_id text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slot_id uuid;
BEGIN
  UPDATE public.bookings
     SET payment_status             = 'failed',
         stripe_checkout_session_id = COALESCE(p_session_id, stripe_checkout_session_id),
         stripe_payment_intent_id   = COALESCE(p_payment_intent_id, stripe_payment_intent_id)
   WHERE id = p_booking_id
     AND payment_status = 'pending'
  RETURNING slot_id INTO v_slot_id;

  IF NOT FOUND THEN
    -- Either unknown, or already resolved one way or the other.
    RETURN 'not_pending';
  END IF;

  -- Only a held slot is released. If it is already 'booked' something is very
  -- wrong and reopening it would be worse than leaving it.
  UPDATE public.availability_slots
     SET status = 'open', held_until = NULL
   WHERE id = v_slot_id
     AND status = 'held';

  RETURN 'ok';
END;
$$;
--> statement-breakpoint

-- ===========================================================================
-- 3. mark_booking_refunded — the admin refund path (checkpoint 6)
-- ===========================================================================
-- Records that money went back. The slot deliberately STAYS booked: a refund
-- is a commercial decision about a session that was sold, not a signal to put
-- it back on the market underneath the client.
--
-- 'refunded' is also NOT excluded from bookings_slot_id_live_unique, so a
-- refunded booking still occupies its slot. That is the same statement said
-- twice, and it is the intended behaviour.
CREATE OR REPLACE FUNCTION "public"."mark_booking_refunded"(
  p_booking_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.bookings
     SET payment_status = 'refunded'
   WHERE id = p_booking_id
     AND payment_status = 'paid';

  IF NOT FOUND THEN
    RETURN 'not_paid';
  END IF;

  RETURN 'ok';
END;
$$;
--> statement-breakpoint

-- ===========================================================================
-- 4. Grants
-- ===========================================================================
REVOKE ALL ON FUNCTION "public"."confirm_booking_payment"(uuid, text, text, integer, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."fail_booking_payment"(uuid, text, text)                      FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mark_booking_refunded"(uuid)                                 FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."confirm_booking_payment"(uuid, text, text, integer, integer) TO "service_role";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."fail_booking_payment"(uuid, text, text)                      TO "service_role";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mark_booking_refunded"(uuid)                                 TO "service_role";

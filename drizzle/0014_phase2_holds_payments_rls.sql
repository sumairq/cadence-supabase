-- Cadence Phase 2 — the hold/payment state machine, its privileges, and its
-- policies. Everything Drizzle's schema cannot express.
--
-- Reading order:
--   1. Backfill pre-payment bookings
--   2. GRANTs — the client must not be able to write its own payment state
--   3. release_expired_holds()  — the sweeper
--   4. book_slot()              — revised: holds, does not book
--   5. Connect account plumbing
--   6. set_instructor_published() — now also gated on Stripe readiness
--   7. RLS policy updates for the new state
--   8. anon / service_role lockdown
--
-- Invariants that must survive this migration unchanged:
--   * Postgres, not app code, rejects the second concurrent booker (23505).
--   * No role holds a column privilege to write availability_slots.status,
--     bookings.payment_status, instructors.is_published, or
--     instructors.charges_enabled. Every transition goes through a vetted
--     SECURITY DEFINER function.
--
-- NOTE on the enum: migration 0013 adds 'held' to slot_status, and drizzle runs
-- all pending migrations in ONE transaction, so the label is not yet committed
-- while this file executes. Postgres rejects any DDL that resolves it
-- ("unsafe use of new value"). Every reference to 'held' below is therefore
-- inside a plpgsql body, where it is resolved at call time rather than at
-- CREATE time. Do not move one into a policy, a CHECK, or an index predicate.


-- ===========================================================================
-- 1. Backfill pre-payment bookings
-- ===========================================================================
-- Bookings made in Phase 0/1 were confirmed the moment they were created —
-- there was no payment step to be pending on. Leaving them 'pending' would be
-- a lie, and worse, it would make them look like live holds to the sweeper.
--
-- amount_cents stays NULL rather than being back-computed from the current
-- rate: no money changed hands, and inventing a figure would put a number on a
-- receipt that was never charged.
UPDATE "public"."bookings" b
   SET "payment_status" = 'paid'
  FROM "public"."availability_slots" s
 WHERE s."id" = b."slot_id"
   AND s."status" = 'booked'
   AND b."payment_status" = 'pending';
--> statement-breakpoint


-- ===========================================================================
-- 2. GRANTs
-- ===========================================================================
-- Phase 0 granted table-level INSERT on bookings, which was harmless when the
-- table held nothing but slot_id and client_id. It is not harmless now: a
-- table-level grant covers EVERY column, including ones added later, so a
-- client could POST a booking declaring itself 'paid' with an amount of its
-- choosing. Column-level INSERT is the fix.
--
-- The two columns kept are exactly the two book_slot() would set on the
-- client's behalf, which means the raw-INSERT bypass in verify-race still
-- reaches the unique index and still fails with 23505 rather than dying early
-- on a privilege error. The proof stays a proof about the constraint.
REVOKE INSERT ON "public"."bookings" FROM "authenticated";
--> statement-breakpoint
GRANT INSERT ("slot_id", "client_id") ON "public"."bookings" TO "authenticated";
--> statement-breakpoint

-- SELECT stays table-level: the client dashboard needs payment_status and the
-- receipt ids, and none of it is secret. There is still no UPDATE or DELETE
-- grant on bookings for anyone — a booking's payment state is webhook-driven.

-- stripe_events is reached only through SECURITY DEFINER functions. Nothing —
-- not even service_role, which the webhook authenticates as — may touch it
-- directly, so a compromised secret key cannot rewrite the idempotency log to
-- make a replayed event look new.
REVOKE ALL ON "public"."stripe_events" FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON "public"."stripe_events" FROM "anon";
--> statement-breakpoint
REVOKE ALL ON "public"."stripe_events" FROM "authenticated";
--> statement-breakpoint
REVOKE ALL ON "public"."stripe_events" FROM "service_role";
--> statement-breakpoint
-- RLS on with zero policies = default deny, so the table is invisible over the
-- Data API even if a grant is ever restored by accident.
ALTER TABLE "public"."stripe_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint


-- ===========================================================================
-- 3. release_expired_holds() — the sweeper
-- ===========================================================================
-- Returns expired holds to 'open' and marks their unpaid bookings 'failed'.
--
-- Safe to run repeatedly, and safe to run concurrently with itself: every row
-- it touches is re-checked at update time (status = 'held'), so a second sweep
-- racing the first updates zero rows rather than double-reporting.
--
-- The NOT EXISTS guard is the important one. If the checkout.session.completed
-- webhook has already marked the booking 'paid' but its slot promotion has not
-- landed yet, a naive sweeper would see an expired hold and hand a PAID slot
-- back to the open market. Refusing to release any slot with a paid or
-- refunded booking closes that window.
--
-- p_slot_id narrows the sweep to a single slot, which is how book_slot() below
-- reclaims one lapsed hold inline without waiting for the scheduled run.
CREATE OR REPLACE FUNCTION "public"."release_expired_holds"(p_slot_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_released integer;
BEGIN
  WITH expired AS (
    SELECT s.id
      FROM public.availability_slots s
     WHERE s.status = 'held'
       AND s.held_until IS NOT NULL
       AND s.held_until <= now()
       AND (p_slot_id IS NULL OR s.id = p_slot_id)
       AND NOT EXISTS (
             SELECT 1
               FROM public.bookings b
              WHERE b.slot_id = s.id
                AND b.payment_status IN ('paid', 'refunded')
           )
  ),
  -- Data-modifying CTEs always run to completion even when nothing reads
  -- their output, and both see the same snapshot of `expired`.
  failed AS (
    UPDATE public.bookings b
       SET payment_status = 'failed'
      FROM expired e
     WHERE b.slot_id = e.id
       AND b.payment_status = 'pending'
    RETURNING b.id
  ),
  reopened AS (
    UPDATE public.availability_slots s
       SET status = 'open', held_until = NULL
      FROM expired e
     WHERE s.id = e.id
       AND s.status = 'held'   -- re-checked at row level: makes concurrent sweeps no-ops
    RETURNING s.id
  )
  SELECT count(*)::integer INTO v_released FROM reopened;

  RETURN v_released;
END;
$$;
--> statement-breakpoint

-- Deliberately granted to NOBODY. Its only callers are book_slot() (which
-- reaches it as the definer-owned function it is) and the scheduled job, which
-- runs as the table owner. Adding a Vercel cron route later would mean adding
-- a grant here — an explicit decision, not an accident.
REVOKE ALL ON FUNCTION "public"."release_expired_holds"(uuid) FROM PUBLIC;
--> statement-breakpoint


-- ===========================================================================
-- 4. book_slot() — revised
-- ===========================================================================
-- Phase 0's version booked outright. Phase 2's HOLDS: it creates the booking
-- as 'pending' and reserves the slot for 15 minutes. Only the verified
-- checkout.session.completed webhook may promote 'held' -> 'booked'.
--
-- Unchanged, and the whole point: the INSERT is the race arbiter. Two
-- concurrent callers both reach it, one commits, the other's INSERT collides
-- with the unique index on bookings(slot_id) WHERE payment_status <> 'failed'
-- and raises 23505, which is caught here as 'already_taken'. There is no
-- check-then-insert anywhere in this function.
--
-- The return type changes from text to jsonb because the caller now needs the
-- booking id (for Stripe metadata and the idempotency key) and the amount
-- (computed here, in the database, so no price ever originates on the client).
-- A return type cannot be changed in place, hence the DROP.
DROP FUNCTION IF EXISTS "public"."book_slot"(uuid);
--> statement-breakpoint

CREATE FUNCTION "public"."book_slot"(p_slot_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_client  uuid := auth.uid();
  v_slot    record;
  v_amount  integer;
  v_booking uuid;
BEGIN
  IF v_client IS NULL THEN
    RETURN jsonb_build_object('status', 'not_authenticated');
  END IF;

  -- Self-heal before deciding anything. If this slot's hold lapsed and the
  -- scheduled sweep has not run yet, its 'pending' booking still occupies the
  -- unique index, and the caller would be told 'already_taken' about a hold
  -- that is already dead. Reclaiming it here makes the interactive path
  -- correct regardless of how often the sweeper runs.
  PERFORM public.release_expired_holds(p_slot_id);

  SELECT s.status, s.starts_at, s.ends_at,
         i.hourly_rate_cents, i.is_published, i.charges_enabled,
         i.stripe_account_id
    INTO v_slot
    FROM public.availability_slots s
    JOIN public.instructors i ON i.id = s.instructor_id
   WHERE s.id = p_slot_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'slot_not_found');
  END IF;

  -- Resume, don't collide. A client who reloads the checkout page or comes
  -- back to an open tab already owns the live hold; handing back the same
  -- booking lets them finish paying instead of being told the slot they are
  -- holding is taken. Scoped to this caller's own pending booking, so it can
  -- never resurrect somebody else's.
  --
  -- held_until is deliberately NOT extended here: re-clicking must not be a
  -- way to hold a slot indefinitely.
  SELECT b.id, b.amount_cents INTO v_booking, v_amount
    FROM public.bookings b
   WHERE b.slot_id = p_slot_id
     AND b.client_id = v_client
     AND b.payment_status = 'pending';

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'ok', 'booking_id', v_booking, 'amount_cents', v_amount);
  END IF;

  -- An instructor Stripe cannot charge for is not bookable. This is the same
  -- rule the directory query and instructors_select_published enforce; stating
  -- it here too means it holds even for someone who has a slot id and calls
  -- the RPC directly.
  IF NOT v_slot.is_published
     OR NOT v_slot.charges_enabled
     OR v_slot.stripe_account_id IS NULL
     OR v_slot.hourly_rate_cents IS NULL THEN
    RETURN jsonb_build_object('status', 'instructor_unavailable');
  END IF;

  -- The price is derived here, from the instructor's row and the slot's own
  -- duration. Nothing the client sends participates in it.
  v_amount := round(
    v_slot.hourly_rate_cents
      * EXTRACT(epoch FROM (v_slot.ends_at - v_slot.starts_at)) / 3600.0
  );

  -- Stripe rejects charges under 50 cents. Catching it here turns a confusing
  -- failure at the payment step into a plain answer before any hold is taken.
  IF v_amount < 50 THEN
    RETURN jsonb_build_object('status', 'amount_below_minimum');
  END IF;

  -- Advisory only — it makes the common case a clean answer instead of a
  -- caught exception. The unique index below is what actually decides.
  IF v_slot.status <> 'open' THEN
    RETURN jsonb_build_object('status', 'already_taken');
  END IF;

  INSERT INTO public.bookings (slot_id, client_id, payment_status, amount_cents)
  VALUES (p_slot_id, v_client, 'pending', v_amount)
  RETURNING id INTO v_booking;

  -- Reached only if the INSERT above survived, in the same transaction.
  -- 15 minutes is the hold window; the checkout session's expiry is derived
  -- from the held_until this writes, so the two cannot drift apart.
  UPDATE public.availability_slots
     SET status = 'held',
         held_until = now() + interval '15 minutes'
   WHERE id = p_slot_id;

  RETURN jsonb_build_object(
    'status', 'ok', 'booking_id', v_booking, 'amount_cents', v_amount);
EXCEPTION
  WHEN unique_violation THEN
    -- Someone else's hold or booking got there first.
    RETURN jsonb_build_object('status', 'already_taken');
  WHEN foreign_key_violation THEN
    RETURN jsonb_build_object('status', 'slot_not_found');
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."book_slot"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."book_slot"(uuid) TO "authenticated";
--> statement-breakpoint


-- ===========================================================================
-- 5. Connect account plumbing
-- ===========================================================================
-- Links an Express account to a listing. Called by the instructor's own server
-- action (user session), so it re-checks ownership in SQL rather than trusting
-- the caller.
--
-- The link is ONE-WAY: the UPDATE only matches a row whose stripe_account_id
-- is still NULL. Without that, an instructor could re-point their listing at
-- another Connect account and redirect payouts.
CREATE OR REPLACE FUNCTION "public"."set_instructor_stripe_account"(
  p_instructor_id     uuid,
  p_stripe_account_id text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.owns_instructor(p_instructor_id) THEN
    RETURN 'forbidden';
  END IF;

  IF p_stripe_account_id IS NULL OR BTRIM(p_stripe_account_id) = '' THEN
    RETURN 'invalid_account';
  END IF;

  UPDATE public.instructors
     SET stripe_account_id = p_stripe_account_id
   WHERE id = p_instructor_id
     AND stripe_account_id IS NULL;

  IF NOT FOUND THEN
    RETURN 'already_linked';
  END IF;

  RETURN 'ok';
EXCEPTION
  -- instructors_stripe_account_id_unique: this account already backs another
  -- listing.
  WHEN unique_violation THEN
    RETURN 'account_in_use';
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."set_instructor_stripe_account"(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."set_instructor_stripe_account"(uuid, text) TO "authenticated";
--> statement-breakpoint

-- Applies an account.updated webhook. service_role only: charges_enabled is
-- Stripe's answer about an account, and an instructor asserting it about
-- themselves would defeat the point.
--
-- Unpublishing when charges go away is not incidental. It is required, because
-- instructors_publishable_check forbids a published row with charges_enabled
-- false — without clearing is_published in the same statement, this UPDATE
-- would fail the constraint and the webhook would 500 into Stripe's retry loop.
CREATE OR REPLACE FUNCTION "public"."apply_account_updated"(
  p_stripe_account_id text,
  p_charges_enabled   boolean,
  p_payouts_enabled   boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.instructors
     SET charges_enabled = p_charges_enabled,
         payouts_enabled = p_payouts_enabled,
         is_published    = (is_published AND p_charges_enabled)
   WHERE stripe_account_id = p_stripe_account_id;

  IF NOT FOUND THEN
    -- An account we have never seen. The caller should still return 200:
    -- Stripe retrying will not make the row appear.
    RETURN 'unknown_account';
  END IF;

  RETURN 'ok';
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."apply_account_updated"(text, boolean, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."apply_account_updated"(text, boolean, boolean) TO "service_role";
--> statement-breakpoint


-- ===========================================================================
-- 6. set_instructor_published() — now also gated on Stripe readiness
-- ===========================================================================
-- The publishable CHECK would already reject this, but a constraint violation
-- surfaces as a generic 'incomplete_listing'. An explicit pre-check lets the
-- admin dashboard say which of the two things is missing.
CREATE OR REPLACE FUNCTION "public"."set_instructor_published"(
  p_instructor_id uuid,
  p_published     boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_charges_enabled boolean;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN 'forbidden';
  END IF;

  SELECT charges_enabled INTO v_charges_enabled
    FROM public.instructors WHERE id = p_instructor_id;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF p_published AND NOT v_charges_enabled THEN
    RETURN 'stripe_not_ready';
  END IF;

  UPDATE public.instructors
     SET is_published = p_published
   WHERE id = p_instructor_id;

  RETURN 'ok';
EXCEPTION
  WHEN check_violation THEN
    RETURN 'incomplete_listing';
END;
$$;
--> statement-breakpoint


-- ===========================================================================
-- 7. RLS policy updates
-- ===========================================================================
-- What deliberately does NOT change:
--
--   slots_select_open (status = 'open') — a held slot vanishes from the public
--     listing while someone else is at the checkout page. Exactly right.
--
--   slots_update_own_open / slots_delete_own_open (USING status = 'open') — an
--     instructor still cannot touch a slot that is not open, which now also
--     means they cannot reschedule or delete one out from under a client who
--     is mid-payment.

-- A failed booking should not keep granting visibility of a slot that has
-- since returned to the open market and may now belong to someone else.
CREATE OR REPLACE FUNCTION "public"."booked_slot"(p_slot_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings
    WHERE slot_id = p_slot_id
      AND client_id = (SELECT auth.uid())
      AND payment_status <> 'failed'
  );
$$;
--> statement-breakpoint

-- "An instructor CANNOT be published or bookable until charges_enabled is
-- true", enforced where it cannot be bypassed. The directory query carries the
-- same filter, but a filter is something a caller can omit; this is not.
--
-- Strictly redundant against instructors_publishable_check, which already
-- forbids the combination. Kept because it is the layer that would still hold
-- if that constraint were ever relaxed, and it costs one boolean test.
DROP POLICY IF EXISTS "instructors_select_published" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_select_published" ON "public"."instructors"
  FOR SELECT TO "authenticated"
  USING ("is_published" AND "charges_enabled");
--> statement-breakpoint


-- ===========================================================================
-- 8. anon / service_role lockdown
-- ===========================================================================
REVOKE ALL ON FUNCTION "public"."book_slot"(uuid)                                    FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."release_expired_holds"(uuid)                        FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."set_instructor_stripe_account"(uuid, text)          FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."apply_account_updated"(text, boolean, boolean)      FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."apply_account_updated"(text, boolean, boolean)      FROM "authenticated";
--> statement-breakpoint
REVOKE TRUNCATE, REFERENCES, TRIGGER ON "public"."stripe_events" FROM "authenticated";

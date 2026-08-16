-- Cadence Phase 2 — the Stripe event log's two operations.
--
-- stripe_events has no privileges for any API role, including service_role, so
-- these SECURITY DEFINER functions are the only way in. That is deliberate: if
-- the webhook could write the table directly, a leaked secret key could delete
-- a row and make an already-applied event replayable.

-- ---------------------------------------------------------------------------
-- Claim an event. 'new' means this caller owns it; 'duplicate' means it has
-- already been seen and the handler must do nothing and answer 200.
--
-- ON CONFLICT DO NOTHING rather than catching unique_violation: an exception
-- block opens a subtransaction per duplicate, and Stripe's retry behaviour
-- means duplicates are routine rather than exceptional.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."record_stripe_event"(
  p_event_id text,
  p_type     text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inserted integer;
BEGIN
  IF p_event_id IS NULL OR BTRIM(p_event_id) = '' THEN
    RETURN 'invalid';
  END IF;

  INSERT INTO public.stripe_events (stripe_event_id, type)
  VALUES (p_event_id, COALESCE(p_type, 'unknown'))
  ON CONFLICT (stripe_event_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN CASE WHEN v_inserted = 1 THEN 'new' ELSE 'duplicate' END;
END;
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Stamp an event as fully applied.
--
-- Separate from claiming it so that processed_at IS NULL is a real signal: an
-- event that was claimed but whose handler then failed stays visibly
-- unfinished, which is what you want to look at when reconciling.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."mark_stripe_event_processed"(
  p_event_id text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.stripe_events
     SET processed_at = now()
   WHERE stripe_event_id = p_event_id
     AND processed_at IS NULL;

  IF NOT FOUND THEN
    RETURN 'not_claimed';
  END IF;

  RETURN 'ok';
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."record_stripe_event"(text, text)        FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mark_stripe_event_processed"(text)      FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."record_stripe_event"(text, text)     TO "service_role";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mark_stripe_event_processed"(text)   TO "service_role";

-- ===========================================================================
-- Phase 3b — demo durability
--
-- The deployed demo has to still be worth looking at in three months, with
-- nobody tending it. Two things rot on their own:
--
--   1. AVAILABILITY RUNS OUT. The seed lays down a rolling fourteen days from
--      whenever it was last run. Left alone, that window slides into the past
--      and the directory becomes a list of people with no open hours — which
--      makes the ribbon, the whole point of the design, render empty.
--
--   2. VISITORS CONSUME IT. Every demo booking permanently retires a slot.
--      A few dozen visitors and the calendar is bare.
--
-- Both are fixed by scheduled jobs here. Stale HOLDS are already handled by
-- release_expired_holds() on the every-minute job from migration 0015 and are
-- deliberately not duplicated.
--
-- ---------------------------------------------------------------------------
-- Additive only
-- ---------------------------------------------------------------------------
-- No policy is altered, no existing function is replaced, and book_slot() is
-- untouched. Both functions below are SECURITY DEFINER with an empty
-- search_path, granted to NOBODY, and reachable only from the scheduler, which
-- runs as the table owner — the same standing release_expired_holds() has, and
-- for the same reason: adding a grant later would be an explicit decision
-- rather than an accident.
--
-- pg_cron over a Vercel cron route, following migration 0015's rationale: a
-- route would have to authenticate as something, and the only credential with
-- the necessary reach is the service-role key, which Phase 2 confines to the
-- webhook handler.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Who counts as a demo instructor
-- ---------------------------------------------------------------------------
-- Scoped by the seeded @cadence.dev email rather than by anything on the
-- instructors table. The obvious alternative — matching the acct_seed_
-- placeholder — stopped working the moment those listings were given real
-- Stripe test accounts, and "every published instructor" would mean these jobs
-- started rewriting a genuine user's calendar the day one signed up.
CREATE OR REPLACE FUNCTION "public"."is_demo_instructor"(p_instructor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.instructors i
      JOIN auth.users u ON u.id = i.profile_id
     WHERE i.id = p_instructor_id
       AND u.email LIKE '%@cadence.dev'
  );
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."is_demo_instructor"(uuid) FROM PUBLIC;
--> statement-breakpoint


-- ---------------------------------------------------------------------------
-- topup_demo_slots() — keep a rolling horizon of open hours
-- ---------------------------------------------------------------------------
-- The weekly shape is DERIVED FROM THE DATA rather than restated here. Each
-- instructor's existing slots already encode which weekdays and hours they
-- teach, so the job reads that pattern and extends it forward. Copying the
-- SHAPES table out of src/db/seed.ts into SQL would have created two
-- definitions of the same fact, and the one in here would be the one nobody
-- remembered to update.
--
-- It also PRUNES. Open hours that have already passed are invisible in the UI
-- (every query that offers a slot carries `starts_at > now()`), but they
-- accumulate forever, and "seeded availability is always in the future" should
-- be true of the table and not merely of the views over it. Only OPEN slots
-- with no booking attached are removed: a slot any booking points at carries
-- history, and deleting it would cascade that history away.
--
-- IDEMPOTENT by construction: the insert is guarded by NOT EXISTS on
-- (instructor_id, starts_at), so running it twice in the same minute inserts
-- nothing the second time. Returns the number of slots actually created.
CREATE OR REPLACE FUNCTION "public"."topup_demo_slots"(p_horizon_days integer DEFAULT 14)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_created integer;
BEGIN
  DELETE FROM public.availability_slots s
   WHERE s.status = 'open'
     AND s.starts_at <= now()
     AND public.is_demo_instructor(s.instructor_id)
     AND NOT EXISTS (
           SELECT 1 FROM public.bookings b WHERE b.slot_id = s.id
         );

  WITH pattern AS (
    -- Distinct weekday/hour pairs per demo instructor, taken from a recent
    -- window so a one-off manually added slot does not become permanent.
    SELECT DISTINCT
           s.instructor_id,
           EXTRACT(ISODOW FROM s.starts_at AT TIME ZONE 'UTC')::int AS dow,
           EXTRACT(HOUR  FROM s.starts_at AT TIME ZONE 'UTC')::int AS hour
      FROM public.availability_slots s
     WHERE s.starts_at > now() - interval '21 days'
       AND public.is_demo_instructor(s.instructor_id)
  ),
  duration AS (
    -- Whatever length that instructor's slots actually are, rather than an
    -- assumed hour.
    SELECT s.instructor_id,
           mode() WITHIN GROUP (ORDER BY s.ends_at - s.starts_at) AS len
      FROM public.availability_slots s
     WHERE s.starts_at > now() - interval '21 days'
       AND public.is_demo_instructor(s.instructor_id)
     GROUP BY s.instructor_id
  ),
  target AS (
    SELECT p.instructor_id,
           (d::date + make_interval(hours => p.hour)) AT TIME ZONE 'UTC' AS starts_at,
           COALESCE(dur.len, interval '1 hour') AS len
      FROM pattern p
      CROSS JOIN LATERAL generate_series(
        (now() AT TIME ZONE 'UTC')::date,
        (now() AT TIME ZONE 'UTC')::date + p_horizon_days,
        interval '1 day'
      ) AS d
      LEFT JOIN duration dur ON dur.instructor_id = p.instructor_id
     WHERE EXTRACT(ISODOW FROM d)::int = p.dow
  ),
  inserted AS (
    INSERT INTO public.availability_slots (instructor_id, starts_at, ends_at, status)
    SELECT t.instructor_id, t.starts_at, t.starts_at + t.len, 'open'
      FROM target t
     WHERE t.starts_at > now()
       AND NOT EXISTS (
             SELECT 1 FROM public.availability_slots existing
              WHERE existing.instructor_id = t.instructor_id
                AND existing.starts_at = t.starts_at
           )
    RETURNING id
  )
  SELECT count(*)::integer INTO v_created FROM inserted;

  RETURN v_created;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."topup_demo_slots"(integer) FROM PUBLIC;
--> statement-breakpoint


-- ---------------------------------------------------------------------------
-- reset_demo_state() — give back what visitors have used up
-- ---------------------------------------------------------------------------
-- Scoped tightly, because this DELETES booking rows: only bookings made by a
-- @cadence.dev demo CLIENT, only ones older than the grace period, and only
-- against a demo instructor's slot. A real user's booking cannot match on any
-- of the three.
--
-- The grace period is what stops it deleting a booking somebody made ninety
-- seconds ago while they are looking at the confirmation page.
--
-- Deleting rather than refunding is deliberate. These are test-mode payments
-- against fictional people; there is no money to return, and a demo that
-- accumulated a permanent ledger of every visitor's booking would leak one
-- visitor's activity to the next.
CREATE OR REPLACE FUNCTION "public"."reset_demo_state"(p_grace_hours integer DEFAULT 24)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_released integer;
BEGIN
  WITH stale AS (
    SELECT b.id AS booking_id, b.slot_id
      FROM public.bookings b
      JOIN auth.users u ON u.id = b.client_id
      JOIN public.availability_slots s ON s.id = b.slot_id
     WHERE u.email LIKE '%@cadence.dev'
       AND b.created_at < now() - make_interval(hours => p_grace_hours)
       AND public.is_demo_instructor(s.instructor_id)
  ),
  removed AS (
    DELETE FROM public.bookings b
     USING stale
     WHERE b.id = stale.booking_id
    RETURNING b.slot_id
  ),
  reopened AS (
    -- Only slots still in the future are worth reopening; a past hour going
    -- back on the market would be a lie, and the top-up job supplies fresh
    -- ones anyway.
    UPDATE public.availability_slots s
       SET status = 'open', held_until = NULL
      FROM stale
     WHERE s.id = stale.slot_id
       AND s.starts_at > now()
    RETURNING s.id
  )
  SELECT count(*)::integer INTO v_released FROM removed;

  -- Roles are the other thing a visitor can disturb. Restoring them is cheap
  -- and makes the three demo logins mean the same thing every time.
  UPDATE public.profiles p
     SET role = 'admin'
    FROM auth.users u
   WHERE u.id = p.id AND u.email = 'admin@cadence.dev' AND p.role <> 'admin';

  UPDATE public.profiles p
     SET role = 'client'
    FROM auth.users u
   WHERE u.id = p.id AND u.email = 'client@cadence.dev' AND p.role <> 'client';

  RETURN v_released;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."reset_demo_state"(integer) FROM PUBLIC;
--> statement-breakpoint


-- ---------------------------------------------------------------------------
-- Schedules
-- ---------------------------------------------------------------------------
-- cron.schedule upserts on job name, so re-running this migration re-points
-- the existing jobs rather than accumulating duplicates.
--
-- Hourly for the top-up: the horizon is fourteen days, so even a full day of
-- missed runs changes nothing a visitor could notice. Six-hourly for the
-- reset, which only matters after a burst of traffic.
CREATE EXTENSION IF NOT EXISTS "pg_cron";
--> statement-breakpoint

SELECT cron.schedule(
  'cadence-topup-demo-slots',
  '7 * * * *',
  $job$SELECT public.topup_demo_slots()$job$
);
--> statement-breakpoint

SELECT cron.schedule(
  'cadence-reset-demo-state',
  '23 */6 * * *',
  $job$SELECT public.reset_demo_state()$job$
);

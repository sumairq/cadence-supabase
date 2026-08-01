-- Cadence Phase 1 — directory indexes, role-scoped RLS, and the admin publish
-- path. Everything here is what Drizzle's schema cannot express.
--
-- Reading order:
--   1. pg_trgm + the directory's indexes
--   2. Seed the categories reference table
--   3. Policy helper functions (the anti-recursion layer)
--   4. GRANTs — including COLUMN-level grants, which is how "you may never
--      write this column" is enforced
--   5. RLS policies per table
--   6. set_instructor_published() — the only path that flips is_published
--   7. anon lockdown
--
-- Phase 0 invariants that must survive this migration unchanged:
--   * UNIQUE(bookings.slot_id) is still the sole arbiter of double-booking.
--   * book_slot() is still the only thing that sets slot status to 'booked'.


-- ===========================================================================
-- 1. Directory indexes
-- ===========================================================================
-- Trigram matching is what makes ILIKE '%term%' index-usable; without it the
-- free-text filter degrades to a sequential scan on every keystroke.
-- Supabase's convention is to keep extensions out of `public`.
CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "extensions";
--> statement-breakpoint

-- All four are PARTIAL (WHERE is_published). The directory never reads an
-- unpublished row, so indexing them would only cost write throughput. The
-- admin dashboard reads unpublished rows but is small and unfiltered.
CREATE INDEX IF NOT EXISTS "instructors_category_published_idx"
  ON "public"."instructors" ("category_id")
  WHERE "is_published";
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "instructors_hourly_rate_published_idx"
  ON "public"."instructors" ("hourly_rate_cents")
  WHERE "is_published";
--> statement-breakpoint

-- One expression index over both columns, because the filter searches them as
-- a single blob. The directory query must use this exact expression —
-- (headline || ' ' || bio) ILIKE $1 — or the planner cannot use the index.
CREATE INDEX IF NOT EXISTS "instructors_search_trgm_idx"
  ON "public"."instructors"
  USING gin (("headline" || ' ' || "bio") "extensions"."gin_trgm_ops")
  WHERE "is_published";
--> statement-breakpoint

-- Not named in the spec, but `languages` is a required directory filter and
-- array containment (languages @> ARRAY[...]) is unindexable without GIN.
CREATE INDEX IF NOT EXISTS "instructors_languages_gin_idx"
  ON "public"."instructors" USING gin ("languages")
  WHERE "is_published";
--> statement-breakpoint


-- ===========================================================================
-- 2. Seed the categories reference table
-- ===========================================================================
-- Reference data, not user data: it belongs in a migration so every
-- environment agrees on the slugs the directory URLs are built from.
INSERT INTO "public"."categories" ("slug", "name") VALUES
  ('music',      'Music'),
  ('languages',  'Languages'),
  ('fitness',    'Fitness'),
  ('academics',  'Academics'),
  ('business',   'Business'),
  ('technology', 'Technology'),
  ('creative',   'Creative Arts')
ON CONFLICT ("slug") DO NOTHING;
--> statement-breakpoint


-- ===========================================================================
-- 3. Policy helper functions
-- ===========================================================================
-- Every one of these is SECURITY DEFINER for the same reason: a policy that
-- queries a table re-enters that table's policies. `is_admin()` reading
-- profiles from inside a profiles policy would recurse and fail outright
-- (Postgres raises "infinite recursion detected in policy"). SECURITY DEFINER
-- runs the body as the table owner, which is not subject to RLS, so the chain
-- terminates.
--
-- SET search_path = '' plus fully-qualified names: without it, a role able to
-- create objects could shadow `public.profiles` and hijack a definer function.
--
-- They are STABLE so the planner hoists them to an InitPlan and evaluates them
-- once per statement rather than once per row.
--
-- Each returns only a boolean about the *caller*, so a definer function leaks
-- nothing the caller could not already ask about themselves.

-- Is the caller an admin?
CREATE OR REPLACE FUNCTION "public"."is_admin"()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid()) AND role = 'admin'
  );
$$;
--> statement-breakpoint

-- Does the caller own this instructor listing?
CREATE OR REPLACE FUNCTION "public"."owns_instructor"(p_instructor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.instructors
    WHERE id = p_instructor_id AND profile_id = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

-- Does the caller own the listing this slot belongs to?
CREATE OR REPLACE FUNCTION "public"."owns_slot"(p_slot_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.availability_slots s
    JOIN public.instructors i ON i.id = s.instructor_id
    WHERE s.id = p_slot_id AND i.profile_id = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

-- Has the caller booked this slot? Lets a client read the slot they booked,
-- which slots_select_open hides once status flips to 'booked'.
CREATE OR REPLACE FUNCTION "public"."booked_slot"(p_slot_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings
    WHERE slot_id = p_slot_id AND client_id = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

-- Does this profile front a published listing? Lets the directory and the
-- instructor detail page show a real name instead of "Instructor".
CREATE OR REPLACE FUNCTION "public"."has_published_listing"(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.instructors
    WHERE profile_id = p_profile_id AND is_published
  );
$$;
--> statement-breakpoint

-- Has this profile booked one of the caller's slots? Lets an instructor see
-- who booked them, without opening up the whole profiles table.
CREATE OR REPLACE FUNCTION "public"."books_with_me"(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.bookings b
    JOIN public.availability_slots s ON s.id = b.slot_id
    JOIN public.instructors i        ON i.id = s.instructor_id
    WHERE b.client_id = p_profile_id AND i.profile_id = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

-- Policies are evaluated as the caller, so the caller needs EXECUTE.
REVOKE ALL ON FUNCTION "public"."is_admin"()                        FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."owns_instructor"(uuid)             FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."owns_slot"(uuid)                   FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."booked_slot"(uuid)                 FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."has_published_listing"(uuid)       FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."books_with_me"(uuid)               FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."is_admin"()                  TO "authenticated";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."owns_instructor"(uuid)       TO "authenticated";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."owns_slot"(uuid)             TO "authenticated";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."booked_slot"(uuid)           TO "authenticated";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."has_published_listing"(uuid) TO "authenticated";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."books_with_me"(uuid)         TO "authenticated";
--> statement-breakpoint


-- ===========================================================================
-- 4. GRANTs
-- ===========================================================================
-- Two independent gates: a GRANT says whether the operation is permitted at
-- all, RLS says which rows. Both must pass.
--
-- The COLUMN-level grants below are the load-bearing part. RLS can only judge
-- the row that results from a write, never which columns a statement touched —
-- so "an instructor may never write status" cannot be said in a policy. A
-- column privilege says it exactly: an UPDATE naming `status` fails with a
-- 42501 privilege error before any policy is evaluated.

-- categories: reference data, read-only to users.
GRANT SELECT ON "public"."categories" TO "authenticated";
--> statement-breakpoint

-- instructors: users may create and edit their own listing.
-- Note what is absent from both lists: `is_published` (admin-only, via the
-- function in section 6), `id`, and — on UPDATE — `profile_id`, so a listing
-- can never be reassigned to another owner.
GRANT INSERT ("profile_id", "headline", "bio", "category_id",
              "hourly_rate_cents", "languages", "location", "avatar_url")
  ON "public"."instructors" TO "authenticated";
--> statement-breakpoint
GRANT UPDATE ("headline", "bio", "category_id",
              "hourly_rate_cents", "languages", "location", "avatar_url")
  ON "public"."instructors" TO "authenticated";
--> statement-breakpoint

-- availability_slots: instructors now manage their own.
-- `status` appears in neither list. book_slot() is SECURITY DEFINER, so it
-- writes status as the table owner and is unaffected.
GRANT INSERT ("instructor_id", "starts_at", "ends_at")
  ON "public"."availability_slots" TO "authenticated";
--> statement-breakpoint
GRANT UPDATE ("starts_at", "ends_at")
  ON "public"."availability_slots" TO "authenticated";
--> statement-breakpoint
GRANT DELETE ON "public"."availability_slots" TO "authenticated";
--> statement-breakpoint

-- RLS is default-deny, and categories is the only new table.
ALTER TABLE "public"."categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint


-- ===========================================================================
-- 5. RLS policies
-- ===========================================================================
-- Multiple PERMISSIVE policies for the same command are OR'd: a row is
-- readable if ANY select policy admits it.

-- --- categories ------------------------------------------------------------
DROP POLICY IF EXISTS "categories_select_all" ON "public"."categories";
--> statement-breakpoint
CREATE POLICY "categories_select_all" ON "public"."categories"
  FOR SELECT TO "authenticated"
  USING (true);
--> statement-breakpoint

-- --- profiles --------------------------------------------------------------
-- profiles_select_own and profiles_update_own from migration 0001 stay as-is.
-- These three widen SELECT only, each through a definer helper so none of them
-- re-enters the profiles policies.

-- Admins list users.
DROP POLICY IF EXISTS "profiles_select_admin" ON "public"."profiles";
--> statement-breakpoint
CREATE POLICY "profiles_select_admin" ON "public"."profiles"
  FOR SELECT TO "authenticated"
  USING ((SELECT public.is_admin()));
--> statement-breakpoint

-- Anyone may see the name behind a PUBLISHED listing. Scoped to published
-- rows: an unpublished instructor's profile stays private.
DROP POLICY IF EXISTS "profiles_select_published_instructor" ON "public"."profiles";
--> statement-breakpoint
CREATE POLICY "profiles_select_published_instructor" ON "public"."profiles"
  FOR SELECT TO "authenticated"
  USING (public.has_published_listing(id));
--> statement-breakpoint

-- An instructor may see the name of a client who booked one of their slots.
DROP POLICY IF EXISTS "profiles_select_own_bookers" ON "public"."profiles";
--> statement-breakpoint
CREATE POLICY "profiles_select_own_bookers" ON "public"."profiles"
  FOR SELECT TO "authenticated"
  USING (public.books_with_me(id));
--> statement-breakpoint

-- --- instructors -----------------------------------------------------------
-- Replaces Phase 0's instructors_select_all, which exposed every listing to
-- every signed-in user. Unpublished listings are now private to their owner
-- and to admins.
DROP POLICY IF EXISTS "instructors_select_all" ON "public"."instructors";
--> statement-breakpoint

DROP POLICY IF EXISTS "instructors_select_published" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_select_published" ON "public"."instructors"
  FOR SELECT TO "authenticated"
  USING ("is_published");
--> statement-breakpoint

DROP POLICY IF EXISTS "instructors_select_own" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_select_own" ON "public"."instructors"
  FOR SELECT TO "authenticated"
  USING ((SELECT auth.uid()) = "profile_id");
--> statement-breakpoint

DROP POLICY IF EXISTS "instructors_select_admin" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_select_admin" ON "public"."instructors"
  FOR SELECT TO "authenticated"
  USING ((SELECT public.is_admin()));
--> statement-breakpoint

-- Create your own listing, unpublished. The is_published check is belt to the
-- column grant's braces: even if the column privilege were widened later, a
-- listing still could not be born published.
DROP POLICY IF EXISTS "instructors_insert_own" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_insert_own" ON "public"."instructors"
  FOR INSERT TO "authenticated"
  WITH CHECK ((SELECT auth.uid()) = "profile_id" AND "is_published" = false);
--> statement-breakpoint

-- Edit your own listing. USING picks the targetable rows, WITH CHECK validates
-- the result, so neither the row you start from nor the row you end with may
-- belong to anyone else.
DROP POLICY IF EXISTS "instructors_update_own" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_update_own" ON "public"."instructors"
  FOR UPDATE TO "authenticated"
  USING ((SELECT auth.uid()) = "profile_id")
  WITH CHECK ((SELECT auth.uid()) = "profile_id");
--> statement-breakpoint

-- Admins may edit any listing — but note they hold the same column privileges
-- as everyone else, so this policy does NOT let them write is_published.
-- That goes through set_instructor_published() in section 6.
DROP POLICY IF EXISTS "instructors_update_admin" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_update_admin" ON "public"."instructors"
  FOR UPDATE TO "authenticated"
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));
--> statement-breakpoint

-- --- availability_slots ----------------------------------------------------
-- slots_select_open from migration 0001 stays: any signed-in user reads OPEN
-- slots. These add the owner's, the booker's, and the admin's view.

DROP POLICY IF EXISTS "slots_select_own" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_select_own" ON "public"."availability_slots"
  FOR SELECT TO "authenticated"
  USING (public.owns_instructor("instructor_id"));
--> statement-breakpoint

-- A client's own booked slot. Without this the client dashboard could list a
-- booking but not show when it is, because slots_select_open hides it.
DROP POLICY IF EXISTS "slots_select_booked_by_me" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_select_booked_by_me" ON "public"."availability_slots"
  FOR SELECT TO "authenticated"
  USING (public.booked_slot("id"));
--> statement-breakpoint

DROP POLICY IF EXISTS "slots_select_admin" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_select_admin" ON "public"."availability_slots"
  FOR SELECT TO "authenticated"
  USING ((SELECT public.is_admin()));
--> statement-breakpoint

-- Create slots on your own listing only, and only open ones. `status` is not
-- in the INSERT column grant, so it always takes its 'open' default; the
-- WITH CHECK states the intent regardless.
DROP POLICY IF EXISTS "slots_insert_own" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_insert_own" ON "public"."availability_slots"
  FOR INSERT TO "authenticated"
  WITH CHECK (public.owns_instructor("instructor_id") AND "status" = 'open');
--> statement-breakpoint

-- Reschedule an OPEN slot you own.
--   USING  status = 'open'  → a booked slot is not even targetable, so it can
--                             never be moved out from under the client.
--   CHECK  status = 'open'  → the row must still be open afterwards, so this
--                             is not a route to marking something booked.
-- Together with the column grant (starts_at, ends_at only), `status` is
-- unwritable by `authenticated` three different ways.
DROP POLICY IF EXISTS "slots_update_own_open" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_update_own_open" ON "public"."availability_slots"
  FOR UPDATE TO "authenticated"
  USING (public.owns_instructor("instructor_id") AND "status" = 'open')
  WITH CHECK (public.owns_instructor("instructor_id") AND "status" = 'open');
--> statement-breakpoint

-- Delete an OPEN slot you own. The status = 'open' in USING is what stops an
-- instructor deleting a booked slot — which would cascade the client's booking
-- row away with it.
DROP POLICY IF EXISTS "slots_delete_own_open" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_delete_own_open" ON "public"."availability_slots"
  FOR DELETE TO "authenticated"
  USING (public.owns_instructor("instructor_id") AND "status" = 'open');
--> statement-breakpoint

-- --- bookings --------------------------------------------------------------
-- bookings_select_own and bookings_insert_own from 0001 stay. Still no UPDATE
-- and no DELETE policy for anyone: a booking is immutable in Phase 1.

DROP POLICY IF EXISTS "bookings_select_instructor" ON "public"."bookings";
--> statement-breakpoint
CREATE POLICY "bookings_select_instructor" ON "public"."bookings"
  FOR SELECT TO "authenticated"
  USING (public.owns_slot("slot_id"));
--> statement-breakpoint

DROP POLICY IF EXISTS "bookings_select_admin" ON "public"."bookings";
--> statement-breakpoint
CREATE POLICY "bookings_select_admin" ON "public"."bookings"
  FOR SELECT TO "authenticated"
  USING ((SELECT public.is_admin()));
--> statement-breakpoint


-- ===========================================================================
-- 6. The admin publish path
-- ===========================================================================
-- Publishing needs a privilege no `authenticated` role holds (UPDATE on the
-- is_published column), so it takes the same shape as book_slot(): a narrow
-- SECURITY DEFINER function that re-checks the caller in SQL. The privilege
-- belongs to the vetted function, not to the role.
CREATE OR REPLACE FUNCTION "public"."set_instructor_published"(
  p_instructor_id uuid,
  p_published     boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Never trust the UI: this function is reachable by any authenticated
  -- caller over the Data API.
  IF NOT public.is_admin() THEN
    RETURN 'forbidden';
  END IF;

  UPDATE public.instructors
    SET is_published = p_published
    WHERE id = p_instructor_id;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  RETURN 'ok';
EXCEPTION
  -- instructors_publishable_check: a listing with no category or no rate would
  -- show in the directory but match no filter. Report it, don't 500.
  WHEN check_violation THEN
    RETURN 'incomplete_listing';
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."set_instructor_published"(uuid, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."set_instructor_published"(uuid, boolean) TO "authenticated";
--> statement-breakpoint


-- ===========================================================================
-- 7. anon lockdown
-- ===========================================================================
-- Same posture as migration 0002: every policy is scoped TO authenticated, so
-- anon can already read nothing. Make the privilege list say so.
REVOKE ALL ON "public"."categories" FROM "anon";
--> statement-breakpoint
REVOKE TRUNCATE, REFERENCES, TRIGGER ON "public"."categories" FROM "authenticated";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."is_admin"()                              FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."owns_instructor"(uuid)                   FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."owns_slot"(uuid)                         FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."booked_slot"(uuid)                       FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."has_published_listing"(uuid)             FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."books_with_me"(uuid)                     FROM "anon";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."set_instructor_published"(uuid, boolean)  FROM "anon";

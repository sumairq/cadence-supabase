-- Phase 3: a public read surface for the marketing page and the directory.
--
-- Until now `anon` held nothing at all: every policy was `TO authenticated` and
-- 0002/0006/0014 progressively revoked anon's table and function privileges
-- until the list was empty. That was right for Phases 0-2, which had no
-- anonymous surface. Phase 3 introduces one — a marketing page and a browsable
-- directory that a logged-out visitor must be able to read — so the anonymous
-- surface has to be defined rather than absent.
--
-- The shape of it is deliberate:
--
--   * Column-level SELECT grants, not table-level. `anon` is granted exactly
--     the columns the public pages render and nothing else. stripe_account_id,
--     payouts_enabled, profiles.role, profiles.created_at and
--     availability_slots.held_until are all withheld, so a `select("*")` from
--     an anonymous context fails with a permission error rather than quietly
--     returning internal state. This mirrors what 0014 did for `authenticated`
--     on bookings.
--
--   * RLS policies scoped `TO anon` that are strictly narrower than their
--     authenticated counterparts. A row is public only if the instructor is
--     BOTH published and charges_enabled — the same pair the directory query
--     and instructors_publishable_check enforce. anon never sees a draft
--     listing, an instructor who cannot take money, a past slot, a held slot,
--     a booking, or any profile that does not front a live listing.
--
--   * The policies delegate to SECURITY DEFINER helpers, matching 0006. A
--     policy expression is evaluated as the caller, so an inline EXISTS against
--     `instructors` would re-enter that table's own policies; a definer helper
--     answers the question once, with a fixed empty search_path.
--
-- Nothing here is granted INSERT, UPDATE or DELETE. `anon` remains unable to
-- write anything anywhere, and every Phase 0-2 policy is left untouched.

-- ===========================================================================
-- 1. Helpers
-- ===========================================================================

-- Is this listing live — published AND able to take money?
--
-- The pair is the single definition of "public" used by every policy below,
-- so widening the directory later is one edit rather than four.
CREATE OR REPLACE FUNCTION "public"."live_listing"(p_instructor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.instructors
    WHERE id = p_instructor_id AND is_published AND charges_enabled
  );
$$;
--> statement-breakpoint

-- Does this profile front a live listing? The anonymous counterpart to
-- has_published_listing(), which stops at is_published because at the time it
-- was written charges_enabled did not exist.
CREATE OR REPLACE FUNCTION "public"."has_live_listing"(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.instructors
    WHERE profile_id = p_profile_id AND is_published AND charges_enabled
  );
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."live_listing"(uuid)     FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."has_live_listing"(uuid) FROM PUBLIC;
--> statement-breakpoint
-- Policies are evaluated as the caller, so the caller needs EXECUTE.
GRANT EXECUTE ON FUNCTION "public"."live_listing"(uuid)     TO "anon", "authenticated";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."has_live_listing"(uuid) TO "anon", "authenticated";
--> statement-breakpoint


-- ===========================================================================
-- 2. Column-level SELECT grants for anon
-- ===========================================================================

-- The reference table. Nothing in it is private.
GRANT SELECT ON "public"."categories" TO "anon";
--> statement-breakpoint

-- A public listing card: who, what, how much, where, in what language.
-- Withheld: stripe_account_id, payouts_enabled.
-- is_published and charges_enabled are readable because the verified badge is
-- driven by the real flag rather than by a value the page assumes.
GRANT SELECT (
  "id",
  "profile_id",
  "headline",
  "bio",
  "category_id",
  "hourly_rate_cents",
  "languages",
  "location",
  "avatar_url",
  "is_published",
  "charges_enabled",
  "search_text"
) ON "public"."instructors" TO "anon";
--> statement-breakpoint

-- Only the display identity. role and created_at stay private.
GRANT SELECT ("id", "full_name", "avatar_url") ON "public"."profiles" TO "anon";
--> statement-breakpoint

-- Enough to place a mark on the availability ribbon and link to it.
-- held_until is withheld: how long someone else's reservation has left is not
-- public information, and the ribbon only ever shows open slots anyway.
GRANT SELECT ("id", "instructor_id", "starts_at", "ends_at", "status")
  ON "public"."availability_slots" TO "anon";
--> statement-breakpoint


-- ===========================================================================
-- 3. Policies scoped TO anon
-- ===========================================================================

DROP POLICY IF EXISTS "categories_select_public" ON "public"."categories";
--> statement-breakpoint
CREATE POLICY "categories_select_public" ON "public"."categories"
  FOR SELECT TO "anon"
  USING (true);
--> statement-breakpoint

-- Narrower than instructors_select_published, which is OR'd with the owner and
-- admin policies. anon has no owner and no admin case: live listings, or
-- nothing.
DROP POLICY IF EXISTS "instructors_select_public" ON "public"."instructors";
--> statement-breakpoint
CREATE POLICY "instructors_select_public" ON "public"."instructors"
  FOR SELECT TO "anon"
  USING ("is_published" AND "charges_enabled");
--> statement-breakpoint

DROP POLICY IF EXISTS "profiles_select_public_instructor" ON "public"."profiles";
--> statement-breakpoint
CREATE POLICY "profiles_select_public_instructor" ON "public"."profiles"
  FOR SELECT TO "anon"
  USING (public.has_live_listing("id"));
--> statement-breakpoint

-- Open, in the future, belonging to a live listing. Held and booked slots are
-- invisible: a visitor sees what they can act on, and the density of the rest
-- of the week comes from the aggregate function below rather than from row
-- access.
DROP POLICY IF EXISTS "slots_select_public_open" ON "public"."availability_slots";
--> statement-breakpoint
CREATE POLICY "slots_select_public_open" ON "public"."availability_slots"
  FOR SELECT TO "anon"
  USING (
    "status" = 'open'
    AND "starts_at" > now()
    AND public.live_listing("instructor_id")
  );
--> statement-breakpoint


-- ===========================================================================
-- 4. Aggregates for the marketing page
-- ===========================================================================

-- Per-category counts, price range and open availability, for the "browse by
-- category" rows and the headline figures above the hero ribbon.
--
-- An RPC rather than seven client queries, and SECURITY INVOKER rather than
-- DEFINER: it runs with the caller's privileges, so the policies above still
-- apply and the function cannot become a way to count things the caller may
-- not see.
--
-- The predicates in the joins are therefore not redundant with RLS, they are
-- what makes the answer the SAME for everyone. anon's slot policy already
-- restricts to open future slots; `authenticated`'s slots_select_open does not
-- restrict by time, so without `starts_at > now()` stated here a signed-in
-- visitor would see a larger availability count than a logged-out one on the
-- same page. RLS can then only narrow this further, and for these two roles it
-- does not.
--
-- Every category is returned, including empty ones, so the page decides how to
-- present a category with no live instructors instead of the query silently
-- deciding it does not exist.
CREATE OR REPLACE FUNCTION "public"."public_category_counts"()
RETURNS TABLE (
  "slug"              text,
  "name"              text,
  "instructor_count"  bigint,
  "min_rate_cents"    integer,
  "max_rate_cents"    integer,
  "open_slot_count"   bigint
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    c.slug,
    c.name,
    count(DISTINCT i.id)                       AS instructor_count,
    min(i.hourly_rate_cents)::integer          AS min_rate_cents,
    max(i.hourly_rate_cents)::integer          AS max_rate_cents,
    count(s.id)                                AS open_slot_count
  FROM public.categories c
  LEFT JOIN public.instructors i
    ON i.category_id = c.id
   AND i.is_published
   AND i.charges_enabled
  LEFT JOIN public.availability_slots s
    ON s.instructor_id = i.id
   AND s.status = 'open'
   AND s.starts_at > now()
  GROUP BY c.slug, c.name
  ORDER BY count(DISTINCT i.id) DESC, c.name ASC;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."public_category_counts"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."public_category_counts"() TO "anon", "authenticated";
--> statement-breakpoint

-- The directory's language filter has to work for a logged-out visitor too.
-- directory_languages() is SECURITY INVOKER, so granting anon EXECUTE widens
-- nothing: it can only ever describe rows anon may already read.
GRANT EXECUTE ON FUNCTION "public"."directory_languages"() TO "anon";

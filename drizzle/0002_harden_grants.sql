-- Least-privilege hardening.
--
-- Supabase's default privileges hand the API roles more than this app needs.
-- TRUNCATE is the one that matters: it is NOT subject to row level security,
-- so a role holding it could empty a table regardless of policy. PostgREST
-- never issues TRUNCATE, so this is defence in depth rather than a live hole —
-- but the grants should say what we actually mean.
--
-- Intentionally left in place: SELECT/UPDATE on profiles, SELECT on
-- instructors, SELECT on availability_slots, SELECT/INSERT on bookings.
-- Those are the grants 0001 made deliberately; RLS narrows them to the
-- right rows.

REVOKE TRUNCATE, REFERENCES, TRIGGER ON
  "public"."profiles",
  "public"."instructors",
  "public"."availability_slots",
  "public"."bookings"
FROM "authenticated";
--> statement-breakpoint

-- Phase 0 has no anonymous surface: every policy is scoped TO authenticated,
-- so anon can already read nothing. Drop the table grants too, so the
-- privilege list matches the intent.
REVOKE ALL ON
  "public"."profiles",
  "public"."instructors",
  "public"."availability_slots",
  "public"."bookings"
FROM "anon";
--> statement-breakpoint

-- book_slot() requires a real session (it returns 'not_authenticated' when
-- auth.uid() is null), so anon has no business holding EXECUTE.
REVOKE ALL ON FUNCTION "public"."book_slot"(uuid) FROM "anon";

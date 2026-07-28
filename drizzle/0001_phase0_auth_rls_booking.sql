-- Cadence Phase 0 — auth wiring, RLS, and the atomic booking function.
-- Everything Drizzle's schema can't express lives here.

-- ---------------------------------------------------------------------------
-- 1. Tie profiles to Supabase Auth users.
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."profiles"
  ADD CONSTRAINT "profiles_id_auth_users_id_fk"
  FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. Auto-create a profile row on signup (raw SQL trigger on auth.users).
--    role defaults to 'client' via the table default.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."handle_new_user"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (new.id, new.raw_user_meta_data ->> 'full_name');
  RETURN new;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "on_auth_user_created" ON "auth"."users";
--> statement-breakpoint
CREATE TRIGGER "on_auth_user_created"
  AFTER INSERT ON "auth"."users"
  FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_user"();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. Base table grants for Supabase's authenticated role.
--    (RLS narrows WHICH rows; these GRANTs allow the operation at all.)
--    Note: NO update/delete on availability_slots for users — only the vetted
--    book_slot() function may flip a slot's status.
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA "public" TO "authenticated";
--> statement-breakpoint
GRANT SELECT, UPDATE ON "public"."profiles" TO "authenticated";
--> statement-breakpoint
GRANT SELECT ON "public"."instructors" TO "authenticated";
--> statement-breakpoint
GRANT SELECT ON "public"."availability_slots" TO "authenticated";
--> statement-breakpoint
GRANT SELECT, INSERT ON "public"."bookings" TO "authenticated";
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. Enable RLS (default-deny) and write real policies.
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."instructors" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."availability_slots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."bookings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- profiles: a user sees and edits only their own row.
CREATE POLICY "profiles_select_own" ON "public"."profiles"
  FOR SELECT TO "authenticated"
  USING ((SELECT auth.uid()) = id);
--> statement-breakpoint
CREATE POLICY "profiles_update_own" ON "public"."profiles"
  FOR UPDATE TO "authenticated"
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);
--> statement-breakpoint

-- instructors: readable by any signed-in user (that's the point of the listing
-- page). RLS is on so the table isn't exposed policy-less via the Data API;
-- there is deliberately no insert/update — instructors are seeded in Phase 0.
CREATE POLICY "instructors_select_all" ON "public"."instructors"
  FOR SELECT TO "authenticated"
  USING (true);
--> statement-breakpoint

-- availability_slots: any authenticated user may read OPEN slots only.
CREATE POLICY "slots_select_open" ON "public"."availability_slots"
  FOR SELECT TO "authenticated"
  USING (status = 'open');
--> statement-breakpoint

-- bookings: a client may read and insert only their own rows. No update/delete.
CREATE POLICY "bookings_select_own" ON "public"."bookings"
  FOR SELECT TO "authenticated"
  USING ((SELECT auth.uid()) = client_id);
--> statement-breakpoint
CREATE POLICY "bookings_insert_own" ON "public"."bookings"
  FOR INSERT TO "authenticated"
  WITH CHECK ((SELECT auth.uid()) = client_id);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. The atomic booking path.
--    INSERT booking + UPDATE slot status in ONE transaction (function body).
--    The UNIQUE(slot_id) violation — NOT app code — rejects the 2nd booker.
--    SECURITY DEFINER lets it flip slot status (users can't); auth.uid() still
--    reflects the CALLER's JWT, so identity is the real user, not service role.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."book_slot"(p_slot_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_client uuid := auth.uid();
BEGIN
  IF v_client IS NULL THEN
    RETURN 'not_authenticated';
  END IF;

  -- Sole guard against double-booking: UNIQUE(slot_id). No check-then-insert.
  INSERT INTO public.bookings (slot_id, client_id)
  VALUES (p_slot_id, v_client);

  -- Only reached if the insert above succeeded (same transaction).
  UPDATE public.availability_slots
    SET status = 'booked'
    WHERE id = p_slot_id;

  RETURN 'ok';
EXCEPTION
  WHEN unique_violation THEN
    -- Someone already holds this slot.
    RETURN 'already_taken';
  WHEN foreign_key_violation THEN
    -- slot_id doesn't exist.
    RETURN 'slot_not_found';
END;
$$;
--> statement-breakpoint

-- Only signed-in users may call it; never anon, never the world.
REVOKE ALL ON FUNCTION "public"."book_slot"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."book_slot"(uuid) TO "authenticated";

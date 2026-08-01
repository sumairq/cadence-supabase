-- Cadence Phase 1 — teach the signup trigger about OAuth identities.
--
-- Phase 0's handle_new_user() read exactly one key, `full_name`, which our own
-- email/password form writes. Google writes a different shape, so the trigger
-- now normalises across providers and can never abort a signup.
--
-- Landing shape (identical for every provider):
--   profiles.id         = auth.users.id
--   profiles.full_name  = best available human name, or NULL
--   profiles.avatar_url = best available picture URL, or NULL
--   profiles.role       = 'client' (table default)

CREATE OR REPLACE FUNCTION "public"."handle_new_user"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- A user created through the admin API may have no metadata at all.
  v_meta       jsonb := COALESCE(new.raw_user_meta_data, '{}'::jsonb);
  v_full_name  text;
  v_avatar_url text;
BEGIN
  -- Name: our signup form sends `full_name`; Google sends `name` (and Supabase
  -- usually mirrors it to `full_name`); some providers only send the parts.
  -- Each candidate is blank-normalised so "" never beats a real later value.
  v_full_name := COALESCE(
    NULLIF(BTRIM(v_meta ->> 'full_name'), ''),
    NULLIF(BTRIM(v_meta ->> 'name'), ''),
    NULLIF(BTRIM(CONCAT_WS(' ', v_meta ->> 'given_name', v_meta ->> 'family_name')), '')
  );

  -- Picture: Supabase normalises Google's `picture` to `avatar_url`, but not
  -- for every provider, so accept either.
  v_avatar_url := COALESCE(
    NULLIF(BTRIM(v_meta ->> 'avatar_url'), ''),
    NULLIF(BTRIM(v_meta ->> 'picture'), '')
  );

  -- ON CONFLICT: identity linking (same email arriving via a second provider)
  -- and any re-run must not raise. Existing non-null values win — a later
  -- provider with sparse metadata must not blank out what we already have.
  INSERT INTO public.profiles (id, full_name, avatar_url)
  VALUES (new.id, v_full_name, v_avatar_url)
  ON CONFLICT (id) DO UPDATE
  SET full_name  = COALESCE(public.profiles.full_name, EXCLUDED.full_name),
      avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url);

  RETURN new;
EXCEPTION
  -- This trigger runs inside the signup transaction: an uncaught exception
  -- here would roll back auth.users and fail the signup outright. A missing
  -- profile row is recoverable; a user who cannot sign up is not. Log and
  -- continue.
  WHEN OTHERS THEN
    RAISE WARNING 'handle_new_user: profile not created for % (SQLSTATE %): %',
      new.id, SQLSTATE, SQLERRM;
    RETURN new;
END;
$$;
--> statement-breakpoint

-- Recreated so a freshly migrated database and a long-lived one are byte-for-byte
-- identical in pg_trigger, rather than relying on the old binding still pointing
-- at the replaced function body.
DROP TRIGGER IF EXISTS "on_auth_user_created" ON "auth"."users";
--> statement-breakpoint
CREATE TRIGGER "on_auth_user_created"
  AFTER INSERT ON "auth"."users"
  FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_user"();
--> statement-breakpoint

-- Backfill: profiles created before this migration have no avatar, and any
-- pre-existing OAuth user would have a NULL name. Pull both from auth.users so
-- old and new rows are indistinguishable.
UPDATE "public"."profiles" p
SET full_name = COALESCE(
      p.full_name,
      NULLIF(BTRIM(u.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(BTRIM(u.raw_user_meta_data ->> 'name'), '')
    ),
    avatar_url = COALESCE(
      p.avatar_url,
      NULLIF(BTRIM(u.raw_user_meta_data ->> 'avatar_url'), ''),
      NULLIF(BTRIM(u.raw_user_meta_data ->> 'picture'), '')
    )
FROM "auth"."users" u
WHERE u.id = p.id;
--> statement-breakpoint

-- No new grant needed: migration 0001 granted SELECT, UPDATE on profiles to
-- `authenticated` at table level, so avatar_url inherits it, and the
-- profiles_select_own / profiles_update_own policies still scope every read and
-- write to the caller's own row.

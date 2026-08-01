-- Cadence Phase 1 — Supabase Storage: two buckets, path-based RLS.
--
-- The rule this migration enforces, in one line:
--   a user may only write under a folder named for their own auth.uid().
--
-- The path is the permission. An object key looks like
--
--     <auth.uid()>/avatar-1712345678.webp
--      ^^^^^^^^^^^ the first path segment IS the authorization check
--
-- so `storage.foldername(name)[1] = auth.uid()::text` is the whole policy. This
-- lives in the database, not in app code, because the Storage API is reachable
-- directly with any user's JWT — an upload never has to pass through our server
-- action, so a check in that action would be advisory only.
--
-- Note the buckets are NOT created through the dashboard. They are rows in
-- storage.buckets, so putting them here keeps every environment identical and
-- reviewable in git.


-- ===========================================================================
-- 1. Buckets
-- ===========================================================================
-- file_size_limit and allowed_mime_types are enforced by the Storage API
-- itself, before a byte is persisted. This is the *real* server-side
-- enforcement the spec asks for: unlike a check in a server action, it cannot
-- be bypassed by uploading straight to the Storage endpoint. The matching
-- client-side check in src/lib/storage.ts exists to give a fast, friendly
-- error — it is UX, not security.

-- avatars: public. Profile and cover images are shown to everyone browsing the
-- directory, so they are served from the public CDN URL with no signing.
INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types")
VALUES (
  'avatars',
  'avatars',
  true,
  2097152,  -- 2 MiB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
ON CONFLICT ("id") DO UPDATE SET
  "public"             = EXCLUDED."public",
  "file_size_limit"    = EXCLUDED."file_size_limit",
  "allowed_mime_types" = EXCLUDED."allowed_mime_types";
--> statement-breakpoint

-- credentials: private. Instructor documents (certifications, ID). `public` is
-- false, so there is no public URL for these objects at all — the only way to
-- read one is a short-lived signed URL minted by someone whose session passes
-- the SELECT policy below.
INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types")
VALUES (
  'credentials',
  'credentials',
  false,
  10485760,  -- 10 MiB
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT ("id") DO UPDATE SET
  "public"             = EXCLUDED."public",
  "file_size_limit"    = EXCLUDED."file_size_limit",
  "allowed_mime_types" = EXCLUDED."allowed_mime_types";
--> statement-breakpoint


-- ===========================================================================
-- 2. Path-based policies on storage.objects
-- ===========================================================================
-- RLS is already enabled on storage.objects and there are zero policies, so
-- the current state is deny-everything. Each policy below opens exactly one
-- door.
--
-- On the shape of the check:
--   * (SELECT auth.uid()) is wrapped so the planner hoists it to an InitPlan
--     and evaluates it once per statement instead of once per row.
--   * An object at the bucket root has foldername(name) = '{}', so [1] is NULL
--     and the comparison is NULL — not true. Root-level uploads are rejected,
--     which matters because a root object belongs to nobody.
--   * DELETE and UPDATE need USING (which row may I target); INSERT needs
--     WITH CHECK (what may I create); UPDATE needs both, so a user cannot move
--     one of their own files into somebody else's folder.
--
-- On the DELETE policies specifically: Supabase installs a
-- storage.protect_objects_delete trigger that rejects any DELETE issued as raw
-- SQL, and the Storage API sets a `storage.allow_delete_query` GUC to get past
-- it. So these policies only ever come into play on the real API path — which
-- is exactly where they are needed, since that path runs as `authenticated`.

-- --- avatars ---------------------------------------------------------------
-- Readable by any signed-in user through the API. The bucket is public, so
-- object bytes are already served unauthenticated from the CDN URL; this
-- policy governs the Data/Storage API surface (list, download) only.
DROP POLICY IF EXISTS "avatars_select_all" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "avatars_select_all" ON "storage"."objects"
  FOR SELECT TO "authenticated"
  USING ("bucket_id" = 'avatars');
--> statement-breakpoint

DROP POLICY IF EXISTS "avatars_insert_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "avatars_insert_own_folder" ON "storage"."objects"
  FOR INSERT TO "authenticated"
  WITH CHECK (
    "bucket_id" = 'avatars'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  );
--> statement-breakpoint

-- Overwriting an existing avatar is an UPDATE (supabase-js `upsert: true`).
DROP POLICY IF EXISTS "avatars_update_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "avatars_update_own_folder" ON "storage"."objects"
  FOR UPDATE TO "authenticated"
  USING (
    "bucket_id" = 'avatars'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    "bucket_id" = 'avatars'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  );
--> statement-breakpoint

DROP POLICY IF EXISTS "avatars_delete_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "avatars_delete_own_folder" ON "storage"."objects"
  FOR DELETE TO "authenticated"
  USING (
    "bucket_id" = 'avatars'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  );
--> statement-breakpoint

-- --- credentials -----------------------------------------------------------
-- Read is owner-only, plus admins. Admin read is what makes the bucket
-- worth having: credentials exist to be vetted, and a document nobody may
-- ever open is write-only storage. Clients and other instructors get nothing.
DROP POLICY IF EXISTS "credentials_select_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "credentials_select_own_folder" ON "storage"."objects"
  FOR SELECT TO "authenticated"
  USING (
    "bucket_id" = 'credentials'
    AND (
      (storage.foldername("name"))[1] = (SELECT auth.uid())::text
      OR (SELECT public.is_admin())
    )
  );
--> statement-breakpoint

DROP POLICY IF EXISTS "credentials_insert_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "credentials_insert_own_folder" ON "storage"."objects"
  FOR INSERT TO "authenticated"
  WITH CHECK (
    "bucket_id" = 'credentials'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  );
--> statement-breakpoint

DROP POLICY IF EXISTS "credentials_update_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "credentials_update_own_folder" ON "storage"."objects"
  FOR UPDATE TO "authenticated"
  USING (
    "bucket_id" = 'credentials'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    "bucket_id" = 'credentials'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  );
--> statement-breakpoint

-- Deliberately owner-only, with no admin clause: an admin may review a
-- document but must not be able to destroy an instructor's evidence.
DROP POLICY IF EXISTS "credentials_delete_own_folder" ON "storage"."objects";
--> statement-breakpoint
CREATE POLICY "credentials_delete_own_folder" ON "storage"."objects"
  FOR DELETE TO "authenticated"
  USING (
    "bucket_id" = 'credentials'
    AND (storage.foldername("name"))[1] = (SELECT auth.uid())::text
  );
--> statement-breakpoint


-- ===========================================================================
-- 3. Hardening we CANNOT do here, and why that is acceptable
-- ===========================================================================
-- Migration 0002 revoked TRUNCATE/REFERENCES/TRIGGER on our own tables, since
-- TRUNCATE is not subject to row level security and would empty a table
-- regardless of policy. Supabase's defaults hand the same privileges — plus
-- full DELETE/INSERT/UPDATE/SELECT — to `anon` and `authenticated` on
-- storage.objects.
--
-- We cannot revoke them. storage.objects is owned by supabase_storage_admin,
-- and REVOKE requires ownership or grant option; the `postgres` role we migrate
-- as has neither, and is not a member of that role:
--
--     select pg_has_role('postgres','supabase_storage_admin','MEMBER');  -- f
--     SET ROLE supabase_storage_admin;  -- ERROR: permission denied
--
-- A REVOKE here would not error, it would silently do nothing, which is worse
-- than not writing it. So it is not written.
--
-- Why the residual risk is acceptable:
--   * These privileges are only exploitable through a SQL path. PostgREST is
--     the only SQL surface users can reach, and it refuses the schema outright:
--
--       GET /rest/v1/objects   (Accept-Profile: storage)
--       -> PGRST106 "Only the following schemas are exposed:
--                    public, graphql_public"
--
--   * The Storage API service connects as supabase_storage_admin and switches
--     to `authenticated` only for RLS evaluation. It issues no TRUNCATE, and
--     its DELETE path is additionally gated by protect_objects_delete.
--
-- So the eight policies above are the whole enforcement surface for users, and
-- they are sufficient. If Supabase ever exposes `storage` to PostgREST, this
-- becomes a live gap and the revokes would have to be run by a role that owns
-- the table.
--
-- storage.buckets is left at its Supabase default of RLS-on with no policies:
-- deny-all. The app never lists buckets; uploads address a bucket by id.

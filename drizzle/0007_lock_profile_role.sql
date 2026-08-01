-- Close a privilege escalation: users could promote themselves to admin.
--
-- Migration 0001 wrote `GRANT SELECT, UPDATE ON profiles TO authenticated`.
-- A table-level UPDATE grant covers EVERY column, including `role`. Paired with
-- profiles_update_own (USING auth.uid() = id), that let any signed-in user run:
--
--     UPDATE profiles SET role = 'admin' WHERE id = auth.uid();
--
-- and succeed. The policy was doing its job — it only ever admitted the
-- caller's own row — but "your own row" includes your own role.
--
-- Latent in Phase 0, because nothing read profiles.role. Migration 0006 made it
-- live: is_admin() reads that column, and admins can see every profile, every
-- booking, and publish any listing. Verified before this migration:
--
--     before: is_admin() = f
--     self-promotion UPDATE affected 1 row(s)
--     after:  is_admin() = t
--     now sees 1 booking(s) across the whole platform
--
-- RLS cannot fix this. A policy judges the resulting row, not which columns the
-- statement touched, and `role = 'admin'` on your own row is a row you are
-- entitled to write. Only a column privilege can express "not this column".

REVOKE UPDATE ON "public"."profiles" FROM "authenticated";
--> statement-breakpoint

-- Exactly what a user may edit about themselves. `role` is now writable only by
-- the table owner: the seed script (secret key) and any future admin RPC, which
-- would take the same SECURITY DEFINER shape as set_instructor_published().
-- `id` and `created_at` are excluded because they are identity, not profile.
GRANT UPDATE ("full_name", "avatar_url") ON "public"."profiles" TO "authenticated";

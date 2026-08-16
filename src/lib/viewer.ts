import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/supabase/database.types";

/**
 * Who is asking, resolved once per request.
 *
 * Everything here is convenience for RENDERING — deciding which nav links to
 * show, which page to redirect to. None of it is a security boundary. A page
 * that used `viewer.isAdmin` to decide whether to *fetch* something would still
 * be safe, because the fetch itself is governed by RLS: an admin-only query run
 * by a client returns zero rows regardless of what this object says.
 *
 * `role` is read from the caller's own profile row, which profiles_select_own
 * already admits, so this costs one query and no extra policy surface.
 */

export type Viewer = {
  id: string;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
  role: UserRole;
  isAdmin: boolean;
  /** The caller's own instructor listing id, if they have one. */
  instructorId: string | null;
};

/**
 * Resolves the viewer, or sends them to sign in.
 *
 * `next` round-trips the destination so a signed-out user landing on a deep
 * dashboard link returns there instead of the directory.
 */
export async function requireViewer(currentPath: string): Promise<Viewer> {
  const viewer = await optionalViewer();
  if (!viewer) {
    redirect(`/login?next=${encodeURIComponent(currentPath)}`);
  }
  return viewer;
}

/**
 * The same resolution, but signed out is an answer rather than a redirect.
 *
 * The app shell needs this: the directory is public, so the header renders for
 * visitors who have no session and must show them "Log in" rather than bounce
 * them to it.
 */
export async function optionalViewer(): Promise<Viewer | null> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const [{ data: profile }, { data: listing }] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, avatar_url, role")
      .eq("id", user.id)
      .maybeSingle(),
    // instructors_select_own admits this; returns null for a plain client.
    supabase
      .from("instructors")
      .select("id")
      .eq("profile_id", user.id)
      .maybeSingle(),
  ]);

  const role: UserRole = profile?.role ?? "client";

  return {
    id: user.id,
    email: user.email ?? null,
    fullName: profile?.full_name ?? null,
    avatarUrl: profile?.avatar_url ?? null,
    role,
    isAdmin: role === "admin",
    instructorId: listing?.id ?? null,
  };
}

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import type { Database } from "./database.types";

/** Routes that make no sense without a session. */
const PROTECTED_PREFIXES = ["/dashboard"] as const;

/**
 * Refreshes the Supabase auth session and keeps auth cookies in sync between
 * the browser and Server Components. Called from `src/proxy.ts`.
 *
 * It also bounces signed-out visitors away from /dashboard. That redirect is
 * UX — it turns a confusing empty page into a sign-in prompt. It is NOT what
 * protects the data. Assume it can be bypassed, because it can: the Supabase
 * Data API is reachable directly with any JWT and never passes through here.
 * RLS is the boundary, and scripts/verify-dashboards.ts proves it holds with
 * no Next server involved at all.
 */
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    env.supabaseUrl,
    env.supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // IMPORTANT: don't run code between createServerClient and getUser().
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  const needsSession = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!user && needsSession) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    // Round-trip the destination so signing in returns them here.
    loginUrl.searchParams.set("next", pathname);

    // Carries the refreshed auth cookies onto the redirect rather than
    // dropping them, which would cost the user their session on every bounce.
    const redirectResponse = NextResponse.redirect(loginUrl);
    supabaseResponse.cookies
      .getAll()
      .forEach((cookie) => redirectResponse.cookies.set(cookie));
    return redirectResponse;
  }

  return supabaseResponse;
}

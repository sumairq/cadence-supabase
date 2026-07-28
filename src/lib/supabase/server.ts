import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env } from "@/lib/env";
import type { Database } from "./database.types";

/**
 * Server Supabase client bound to the request's cookies. It sends the user's
 * JWT to Postgres, so RLS and `auth.uid()` apply to everything it does —
 * including the `book_slot` RPC on the booking path. Never uses the service role.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    env.supabaseUrl,
    env.supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // `setAll` called from a Server Component — safe to ignore because
            // the proxy refreshes the session cookie on every request.
          }
        },
      },
    },
  );
}

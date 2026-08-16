import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import type { Database } from "./database.types";

/**
 * The service-role client. There is exactly ONE legitimate caller:
 * `src/app/api/webhooks/stripe/route.ts`.
 *
 * A Stripe webhook has no user session to run as — it is authenticated by the
 * signature on the request body, not by a JWT — so it cannot use the
 * cookie-bound client every other server path uses. This is the exception, and
 * it is deliberately confined to one file.
 *
 * Two things keep the blast radius small even here:
 *
 *   - `server-only` makes importing this from a Client Component a build
 *     error, so the secret key cannot reach a browser bundle.
 *   - `service_role` holds NO table privileges in this database (a Phase 1
 *     discovery, kept on purpose). Everything it can do, it does through the
 *     narrow SECURITY DEFINER functions it has been granted EXECUTE on. A
 *     leaked key cannot read the bookings table, let alone rewrite it.
 *
 * If you find yourself importing this anywhere else, the answer is almost
 * certainly a new definer function instead.
 */
export function createServiceRoleClient() {
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error(
      "SUPABASE_SECRET_KEY is not set. The Stripe webhook cannot apply events without it.",
    );
  }

  return createClient<Database>(env.supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

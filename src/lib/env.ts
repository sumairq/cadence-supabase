/**
 * Centralised, typed access to environment variables so nothing on the app
 * path reaches for `process.env.X!` with a non-null assertion.
 */

function required(name: string, value: string | undefined): string {
  if (!value || value.length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  supabaseUrl: required(
    "NEXT_PUBLIC_SUPABASE_URL",
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  ),
  // Supabase's current-generation client key (`sb_publishable_...`), the
  // replacement for the legacy `anon` JWT. Same `anon`/`authenticated`
  // Postgres roles, so RLS and auth.uid() are unaffected. Safe in the browser.
  supabasePublishableKey: required(
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  ),
} as const;

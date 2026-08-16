/**
 * Demo mode.
 *
 * This deployment is a portfolio demo, so the accounts below are public on
 * purpose: a link nobody can get into demonstrates nothing. What makes that
 * acceptable is not secrecy, it is that there is nothing behind the door worth
 * taking — Stripe is in test mode, the seed data describes nobody real, the
 * destructive admin actions refuse while this flag is on, and a scheduled job
 * restores the whole thing on a six-hour cadence.
 *
 * WHAT THIS FLAG IS NOT: it is not authorization. `NEXT_PUBLIC_` means the
 * value is compiled into the browser bundle, so it is readable and, in a
 * doctored client, settable. Every guard that reads it does so ON THE SERVER,
 * where the environment is real, and every guard is a REFUSAL layered on top of
 * RLS — this flag can take capability away, never grant it. Turning it off does
 * not lock anything down that was not already locked down by `is_admin()` and
 * the policies; it only stops the app volunteering credentials.
 *
 * Unset means false. Production defaults to the closed state.
 */

/**
 * Written as a full `process.env.NEXT_PUBLIC_DEMO_MODE` member expression, not
 * destructured: Next inlines `NEXT_PUBLIC_*` by literal text substitution at
 * build time, and a destructured read is not a literal it can find.
 */
export function demoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === "true";
}

export type DemoAccount = {
  email: string;
  label: string;
  /** What this account is for, in the words the interface uses elsewhere. */
  sees: string;
};

/**
 * Mirrors the accounts src/db/seed.ts creates. If you add one there, add it
 * here — nothing enforces the correspondence, because the seed runs against the
 * database and this is display copy.
 */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    email: "client@cadence.dev",
    label: "Client",
    sees: "Books sessions and pays for them.",
  },
  {
    email: "instructor@cadence.dev",
    label: "Instructor",
    sees: "Publishes a listing and opens availability.",
  },
  {
    email: "admin@cadence.dev",
    label: "Admin",
    sees: "Reviews every listing and payment. Changes nothing in the demo.",
  },
] as const;

/** Set in src/db/seed.ts. Shared across all three accounts. */
export const DEMO_PASSWORD = "cadence-demo-1234";

/** Stripe's universal test-mode success card. Any future expiry, any CVC. */
export const DEMO_TEST_CARD = "4242 4242 4242 4242";

/**
 * The refusal a destructive action returns while the demo is live.
 *
 * One string, so the toast and the inline message cannot drift apart, and so
 * the words match the button that was pressed rather than describing an error
 * that did not happen — nothing went wrong, the demo simply declines.
 */
export const DEMO_REFUSAL =
  "Disabled in the demo. This account can read everything and change nothing.";

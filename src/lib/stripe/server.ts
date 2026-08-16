import "server-only";
import Stripe from "stripe";

/**
 * The one Stripe client.
 *
 * `server-only` at the top is load-bearing: importing this file from a Client
 * Component becomes a build error rather than a secret key in a JS bundle.
 */

// Pricing lives in ./pricing — pure arithmetic with no credential, so it is
// importable from plain Node (the verification scripts) as well as from the
// bundler. Re-exported here so callers still have one obvious import.
export {
  PLATFORM_FEE_BPS,
  STRIPE_MINIMUM_CHARGE_CENTS,
  platformFeeCents,
} from "./pricing";

function requireSecretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) {
    throw new Error(
      "STRIPE_SECRET_KEY is not set. Copy a test-mode key from the Stripe dashboard into .env.local.",
    );
  }
  return key;
}

let cached: Stripe | null = null;

/**
 * Lazily constructed so that merely importing this module does not throw in an
 * environment without the key — the error should surface when a payment path
 * is actually exercised, naming the missing variable.
 *
 * The API version is left at the SDK's pinned default (`2026-07-29.dahlia` for
 * stripe@22). Pinning it separately here would mean two places to update, and
 * the types shipped with the SDK describe exactly that version — overriding the
 * string without upgrading the package produces requests the types no longer
 * match.
 */
export function stripe(): Stripe {
  if (!cached) {
    cached = new Stripe(requireSecretKey(), {
      appInfo: { name: "Cadence", url: "https://github.com/sumairq/cadence-supabase" },
    });
  }
  return cached;
}

/** True when a Stripe key is configured at all. Lets the UI explain itself. */
export function stripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

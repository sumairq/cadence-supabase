/**
 * Pricing arithmetic. Pure, dependency-free, and deliberately NOT marked
 * `server-only` — there is no credential here, and keeping it separate from the
 * Stripe client means the verification scripts can exercise the real constants
 * rather than a copy of them.
 *
 * Nothing in this file talks to Stripe or to the database.
 */

/**
 * Platform fee, in basis points (100 bps = 1%). 1000 = 10%.
 *
 * The brief asks for "one server-side constant", and this is it — nothing else
 * in the codebase may hardcode a percentage. It is applied as
 * `application_fee_amount` on a destination charge, so Stripe moves the
 * remainder to the instructor's connected account without us touching funds.
 *
 * Basis points rather than a float percentage on purpose: 0.1 * 12345 is
 * 1234.5000000000002 in IEEE-754, and money arithmetic should not start from a
 * value that cannot be represented.
 */
export const PLATFORM_FEE_BPS = 1000;

/** Stripe rejects charges below this. book_slot() refuses a hold under it. */
export const STRIPE_MINIMUM_CHARGE_CENTS = 50;

/**
 * How long a slot stays reserved while the client pays.
 *
 * The authority is `book_slot()`, which writes `now() + interval '15 minutes'`
 * — this constant mirrors it for display, and does not enforce it. It exists
 * so the marketing page's "held for 15 minutes" and the booking flow's own
 * wording cannot drift apart while the database says something else.
 */
export const HOLD_MINUTES = 15;

/**
 * Stripe requires a Checkout Session to expire between 30 minutes and 24 hours
 * from creation.
 */
const MIN_SESSION_SECONDS = 30 * 60;

/**
 * The platform's cut of an amount, in whole cents.
 *
 * Rounded DOWN, so rounding always favours the instructor and the fee can
 * never exceed the charge — which bookings_amount_check enforces at the
 * database level too.
 */
export function platformFeeCents(amountCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error(`platformFeeCents: bad amount ${amountCents}`);
  }
  return Math.floor((amountCents * PLATFORM_FEE_BPS) / 10_000);
}

/**
 * When the Checkout Session should expire, as a unix timestamp.
 *
 * Our hold is 15 minutes, so the brief's "align the session expiry to
 * held_until" is not literally satisfiable — 30 minutes is Stripe's floor. The
 * consequence is a real window where the hold has lapsed and the slot is open
 * again while the client's payment page still works; the webhook is where that
 * is handled, by refusing to promote a slot whose booking is no longer pending.
 *
 * Written as a max rather than a constant so the intent stays legible: if the
 * hold is ever lengthened past 30 minutes, the expiry tracks held_until
 * exactly, with no change needed here.
 */
export function checkoutExpiresAt(
  heldUntil: Date,
  now: Date = new Date(),
): number {
  return Math.max(
    Math.floor(heldUntil.getTime() / 1000),
    Math.floor(now.getTime() / 1000) + MIN_SESSION_SECONDS,
  );
}

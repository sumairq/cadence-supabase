/**
 * Money display. Integer cents in, string out — no arithmetic here beyond the
 * final division, so cents stay the unit of account everywhere else.
 */

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** `12345` -> `$123.45`. NULL renders as an em dash, not `$0.00`. */
export function formatMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  return USD.format(cents / 100);
}

/**
 * What the instructor keeps: the charge minus the platform's cut.
 *
 * Returns null when either figure is missing — which is the honest answer for
 * a booking made before payments existed, rather than a misleading zero.
 */
export function netToInstructorCents(
  amountCents: number | null,
  applicationFeeCents: number | null,
): number | null {
  if (amountCents === null) return null;
  return amountCents - (applicationFeeCents ?? 0);
}

/** Human label for a booking's payment state. */
export const PAYMENT_LABELS = {
  pending: "Awaiting payment",
  paid: "Paid",
  failed: "Not completed",
  refunded: "Refunded",
} as const;

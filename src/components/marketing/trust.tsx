/**
 * Trust, stated as mechanisms rather than reassurance.
 *
 * Every claim here is checkable against the code: card details never reach
 * this app because payment happens on Stripe's own Checkout page; a listing
 * cannot be published while charges_enabled is false, which a database CHECK
 * enforces; and an unpaid hold is swept back to open by a scheduled job.
 *
 * No badges, no seals, no "bank-level security". A claim that cannot be
 * checked is not trust, it is decoration.
 */
import { HOLD_MINUTES } from "@/lib/stripe/pricing";

const CLAIMS = [
  {
    title: "Cadence never sees your card",
    body: "Payment happens on Stripe's own checkout page. This app is told whether the charge succeeded and nothing else — no card number ever reaches it.",
  },
  {
    title: "Verified means payouts are live",
    body: "An instructor can only appear here once Stripe has enabled charges on their account. The money has somewhere to go before you are allowed to book them.",
  },
  {
    title: `An unpaid hold expires in ${HOLD_MINUTES} minutes`,
    body: "Start paying and the hour is yours while you do. Change your mind and it returns to the calendar on its own. Nothing is charged, and there is nothing to cancel.",
  },
] as const;

export function Trust() {
  return (
    <ul className="grid gap-x-8 gap-y-10 sm:grid-cols-3">
      {CLAIMS.map((claim) => (
        <li key={claim.title}>
          <h3 className="font-display text-m-lead font-semibold text-m-ink">
            {claim.title}
          </h3>
          <p className="mt-2 text-m-body text-m-ink-muted">{claim.body}</p>
        </li>
      ))}
    </ul>
  );
}

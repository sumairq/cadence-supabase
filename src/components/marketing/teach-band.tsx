/**
 * The supply-side call to action.
 *
 * A full-bleed Inkberry band and the only inverted block on the page, placed
 * between the featured instructors and the trust section so it interrupts the
 * demand-side read rather than trailing it. On a two-sided marketplace the
 * supply side is not a footer link.
 *
 * The three figures are the real terms, pulled from the same constants the
 * payment code uses.
 */
import Link from "next/link";
import { HOLD_MINUTES, PLATFORM_FEE_BPS } from "@/lib/stripe/pricing";

const FEE_PERCENT = PLATFORM_FEE_BPS / 100;
const INSTRUCTOR_PERCENT = 100 - FEE_PERCENT;

const TERMS = [
  {
    figure: `${INSTRUCTOR_PERCENT}%`,
    label: "of every session is yours",
    detail: `Cadence keeps ${FEE_PERCENT}%. There is no listing fee and no monthly charge.`,
  },
  {
    figure: "Same day",
    label: "the money reaches your Stripe balance",
    detail:
      "Stripe splits each payment at the moment it succeeds and pays out on your normal schedule.",
  },
  {
    figure: `${HOLD_MINUTES} min`,
    label: "is the longest an hour is ever blocked",
    detail:
      "If a client does not finish paying, the hour returns to your calendar by itself.",
  },
] as const;

export function TeachBand() {
  return (
    <section
      id="teach"
      aria-labelledby="teach-heading"
      className="bg-m-brand text-m-brand-ink"
    >
      <div className="mx-auto w-full max-w-page px-gutter py-section">
        <div className="max-w-prose">
          <p className="font-ui text-m-caption tracking-label text-m-brand-ink-muted uppercase">
            Teach on Cadence
          </p>
          <h2
            id="teach-heading"
            className="mt-3 font-display text-m-title font-semibold text-balance"
          >
            Publish the hours you want to teach, and get paid for the ones
            somebody takes.
          </h2>
          <p className="mt-3 text-m-body text-m-brand-ink-muted">
            You set the rate and the calendar. Clients pay at the moment they
            book, so you are never chasing an invoice for a session you have
            already taught.
          </p>
        </div>

        <dl className="mt-12 grid gap-8 sm:grid-cols-3">
          {TERMS.map((term) => (
            <div key={term.figure}>
              <dt className="tnum font-display text-[2rem] leading-none font-semibold text-m-honey">
                {term.figure}
              </dt>
              <dd className="mt-3 font-ui text-m-ui font-medium">
                {term.label}
              </dd>
              <dd className="mt-2 text-m-ui text-m-brand-ink-muted">
                {term.detail}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-12 flex flex-wrap items-center gap-4">
          <Link
            href="/signup"
            className="inline-flex h-12 items-center rounded-m bg-m-brand-ink px-6 font-ui text-m-ui font-medium text-m-brand transition-colors hover:bg-m-honey focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-brand-ink"
          >
            Start teaching
          </Link>
          <Link
            href="/dashboard/instructor"
            className="font-ui text-m-ui text-m-brand-ink-muted underline decoration-m-brand-ink-muted/40 underline-offset-4 transition-colors hover:decoration-m-brand-ink-muted focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m-brand-ink"
          >
            Already teaching? Open your dashboard
          </Link>
        </div>
      </div>
    </section>
  );
}

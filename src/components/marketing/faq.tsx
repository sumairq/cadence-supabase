/**
 * Questions.
 *
 * Native <details>/<summary>: no JavaScript, keyboard-operable for free, and
 * every answer is in the DOM whether or not it is open, so it is findable by
 * search and by the browser's own find-in-page.
 *
 * The answers are the real behaviour, including where that is a limitation.
 * Times really are shown in UTC, and refunds really do go through an admin —
 * saying so is more useful than a confident half-truth.
 */
import { HOLD_MINUTES, PLATFORM_FEE_BPS } from "@/lib/stripe/pricing";

const FEE_PERCENT = PLATFORM_FEE_BPS / 100;
const INSTRUCTOR_PERCENT = 100 - FEE_PERCENT;

const QUESTIONS = [
  {
    q: "What does a session cost?",
    a: `Whatever the instructor charges per hour, shown on their listing before you book. Cadence adds nothing on top: the price you see is the price you pay, and ${FEE_PERCENT}% of it is our cut.`,
  },
  {
    q: "When am I charged?",
    a: "Once, at checkout, for that one session. There is no subscription and no package to buy up front.",
  },
  {
    q: "What if I do not finish paying?",
    a: `The hold lasts ${HOLD_MINUTES} minutes. After that the hour goes back on the instructor's calendar automatically and your card is never touched.`,
  },
  {
    q: "Can two people end up with the same slot?",
    a: "No. One booking per slot is a uniqueness constraint in the database, not a check in the app, so the second attempt is rejected by Postgres even if both arrive in the same instant.",
  },
  {
    q: "How do I cancel or get a refund?",
    a: "Email us and an administrator refunds it through Stripe, which also reverses the instructor's transfer and our fee. Instructors cannot issue refunds themselves yet.",
  },
  {
    q: "What does the verified badge mean?",
    a: "That Stripe has enabled charges on that instructor's connected account. It is a fact about their payment setup, not a rating of their teaching.",
  },
  {
    q: "How do I get paid for teaching?",
    a: `You connect a Stripe account during onboarding. Every payment is split at the moment it succeeds — ${INSTRUCTOR_PERCENT}% into your Stripe balance, which pays out to your bank on your usual schedule.`,
  },
  {
    q: "Which timezone are the times in?",
    a: "UTC, everywhere on the site, for now. Per-person timezones are not built yet, so check the offset before you book across one.",
  },
] as const;

export function Faq() {
  return (
    <div className="max-w-prose border-t border-m-rule">
      {QUESTIONS.map(({ q, a }) => (
        <details key={q} className="group border-b border-m-rule">
          <summary className="flex cursor-pointer list-none items-start justify-between gap-4 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-focus [&::-webkit-details-marker]:hidden">
            <h3 className="font-ui text-m-ui font-medium text-m-ink">{q}</h3>
            <span
              aria-hidden="true"
              className="mt-1 shrink-0 text-m-ink-faint transition-transform duration-200 group-open:rotate-45"
            >
              <PlusIcon />
            </span>
          </summary>
          <p className="pb-5 text-m-body text-m-ink-muted">{a}</p>
        </details>
      ))}
    </div>
  );
}

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 14 14"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M7 1.5v11M1.5 7h11" />
    </svg>
  );
}

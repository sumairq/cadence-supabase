/**
 * How it works, told from both sides at once.
 *
 * The usual three-icon row can only tell one side of a two-sided marketplace,
 * and it hides the fact that the two sides are the SAME events seen from
 * different chairs. This is a ledger on one shared time axis: your row and
 * theirs sit on the same line because they happen at the same moment.
 *
 * The axis is the sequence, which is why there are no 01/02/03 markers.
 *
 * Every number below is imported, not typed: the fee comes from the constant
 * that Stripe is actually called with, and the hold from the one that mirrors
 * book_slot().
 */
import { HOLD_MINUTES, PLATFORM_FEE_BPS } from "@/lib/stripe/pricing";

const FEE_PERCENT = PLATFORM_FEE_BPS / 100;
const INSTRUCTOR_PERCENT = 100 - FEE_PERCENT;

type Step = {
  when: string;
  client: string;
  instructor: string;
};

const STEPS: readonly Step[] = [
  {
    when: "You pick a time",
    client:
      "Choose an hour that is genuinely open on their calendar. Nothing to negotiate over email.",
    instructor:
      "You publish the hours you want to teach. The calendar is the offer.",
  },
  {
    when: "The slot is held",
    client: `It is yours for ${HOLD_MINUTES} minutes while you pay. Nobody else can take it in the meantime.`,
    instructor:
      "The hour leaves your calendar the moment somebody starts paying for it.",
  },
  {
    when: "You pay",
    client:
      "Card details go to Stripe's own checkout page. Cadence never sees them.",
    instructor: `Stripe splits the payment: ${INSTRUCTOR_PERCENT}% to your account, ${FEE_PERCENT}% to Cadence.`,
  },
  {
    when: "It is confirmed",
    client:
      "The booking turns confirmed only when Stripe tells us the charge went through.",
    instructor:
      "Your earnings land in your Stripe balance and pay out on your normal schedule.",
  },
];

export function HowItWorks() {
  return (
    <div>
      {/* Column headers. Hidden below md, where each step stacks and labels
          itself instead. */}
      <div className="hidden border-b border-m-rule pb-3 md:grid md:grid-cols-[9.5rem_1fr_1fr] md:gap-8">
        <span />
        <h3 className="font-ui text-m-caption tracking-label text-m-ink-faint uppercase">
          Booking a session
        </h3>
        <h3 className="font-ui text-m-caption tracking-label text-m-ink-faint uppercase">
          Teaching on Cadence
        </h3>
      </div>

      <ol>
        {STEPS.map((step) => (
          <li
            key={step.when}
            className="grid grid-cols-1 gap-x-8 gap-y-3 border-b border-m-rule py-6 md:grid-cols-[9.5rem_1fr_1fr]"
          >
            <p className="font-ui text-m-ui font-medium text-m-brand">
              {step.when}
            </p>

            <div>
              <span className="font-ui text-m-caption tracking-label text-m-ink-faint uppercase md:hidden">
                You
              </span>
              <p className="text-m-body text-m-ink md:mt-0">{step.client}</p>
            </div>

            <div>
              <span className="font-ui text-m-caption tracking-label text-m-ink-faint uppercase md:hidden">
                Them
              </span>
              <p className="text-m-body text-m-ink-muted">{step.instructor}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

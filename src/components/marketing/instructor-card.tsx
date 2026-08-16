/**
 * A featured instructor.
 *
 * Led by the face, because that is the committed direction — and where there
 * is no photograph, by the monogram that stands in for one. Then the name, the
 * headline, the rate, and their own week at card scale.
 *
 * The verified badge is `chargesEnabled` and nothing else. It says "payouts
 * verified" rather than a bare tick because that is the only claim the flag
 * supports: Stripe has enabled charges on their connected account, so the
 * money has somewhere to go. It is not an opinion about how well they teach.
 */
import Link from "next/link";
import { buildRibbon, type FeaturedInstructor, type OpenSlot } from "@/lib/landing";
import { formatRate } from "@/lib/directory";
import { AvailabilityRibbon } from "@/components/availability-ribbon";
import { Avatar } from "./monogram";

export function InstructorCard({
  instructor,
  slots,
  now,
}: {
  instructor: FeaturedInstructor;
  slots: readonly OpenSlot[];
  now: Date;
}) {
  const mine = slots.filter((slot) => slot.instructorId === instructor.id);

  return (
    <li className="h-full">
      <Link
        href={`/instructors/${instructor.id}`}
        // A one-pixel lift and a slightly firmer border. Any more than this on
        // a grid of six cards and the page starts twitching under the cursor.
        className="flex h-full flex-col rounded-m border border-m-rule bg-m-surface p-5 transition-[border-color,transform] duration-150 ease-soft hover:-translate-y-px hover:border-m-rule-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-focus motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      >
        <div className="flex items-start gap-4">
          <Avatar
            name={instructor.name}
            categorySlug={instructor.categorySlug}
            avatarUrl={instructor.avatarUrl}
            size={56}
          />

          <div className="min-w-0 flex-1">
            <h3 className="font-display text-m-lead font-semibold text-m-ink">
              {instructor.name}
            </h3>
            {/* Two lines' worth of space whether or not the headline needs
                both, so the badge and the rate line up across a row of cards
                instead of stepping down wherever a headline wrapped. */}
            <p className="mt-0.5 line-clamp-2 min-h-[2lh] text-m-ui text-m-ink-muted">
              {instructor.headline}
            </p>
          </div>
        </div>

        {instructor.chargesEnabled && (
          <p className="mt-4 inline-flex w-fit items-center gap-1.5 rounded-full bg-m-pine-wash px-2.5 py-1 font-ui text-m-caption font-medium text-m-pine">
            <CheckIcon />
            Payouts verified
          </p>
        )}

        <dl className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-ui text-m-caption text-m-ink-muted">
          <div className="flex items-baseline gap-1.5">
            <dt className="sr-only">Rate</dt>
            <dd className="tnum text-m-ui font-medium text-m-ink">
              {formatRate(instructor.hourlyRateCents)}
            </dd>
          </div>
          {instructor.categoryName && (
            <div>
              <dt className="sr-only">Category</dt>
              <dd>{instructor.categoryName}</dd>
            </div>
          )}
          {instructor.location && (
            <div>
              <dt className="sr-only">Location</dt>
              <dd>{instructor.location}</dd>
            </div>
          )}
        </dl>

        <div className="mt-auto pt-5">
          <AvailabilityRibbon
            days={buildRibbon(mine, now)}
            variant="card"
            openings={mine.slice(0, 3)}
            label={`${instructor.name}: ${instructor.openSlotCount} open sessions over the next seven days.`}
          />
          <p className="mt-2 font-ui text-m-caption text-m-ink-faint">
            <span className="tnum">{instructor.openSlotCount}</span>{" "}
            {instructor.openSlotCount === 1 ? "hour" : "hours"} open this week
          </p>
        </div>
      </Link>
    </li>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 6.4 4.6 9 10 3.2" />
    </svg>
  );
}

/**
 * Browse by category.
 *
 * Rows rather than icon tiles, because the interesting content is the numbers.
 * A guitar icon carries no information; "3 instructors, $65-$90, and this is
 * what their week looks like" carries all of it, and every figure is read from
 * the database by public_category_counts().
 *
 * Categories with nobody live in them are dropped rather than shown as empty
 * shelves — the RPC returns all seven so the page can make that call rather
 * than the query making it silently.
 */
import Link from "next/link";
import { buildRibbon, type CategoryCount, type OpenSlot } from "@/lib/landing";
import { AvailabilityRibbon } from "@/components/availability-ribbon";

function formatRange(min: number | null, max: number | null): string {
  if (min === null || max === null) return "Rate on request";
  const lo = Math.round(min / 100);
  const hi = Math.round(max / 100);
  return lo === hi ? `$${lo}/hr` : `$${lo}–$${hi}/hr`;
}

export function CategoryRows({
  categories,
  slots,
  now,
}: {
  categories: readonly CategoryCount[];
  slots: readonly OpenSlot[];
  now: Date;
}) {
  const live = categories.filter((category) => category.instructorCount > 0);

  return (
    <ul className="border-t border-m-rule">
      {live.map((category) => {
        const categorySlots = slots.filter(
          (slot) => slot.categorySlug === category.slug,
        );

        return (
          <li key={category.slug} className="border-b border-m-rule">
            <Link
              href={`/instructors?category=${encodeURIComponent(category.slug)}`}
              className="group grid grid-cols-1 items-center gap-4 py-5 transition-colors hover:bg-m-rule/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-focus sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,14rem)] sm:gap-8 sm:px-3"
            >
              <div className="min-w-0">
                <h3 className="font-display text-m-lead font-semibold text-m-ink">
                  {category.name}
                </h3>
                <p className="mt-1 font-ui text-m-caption text-m-ink-muted">
                  <span className="tnum">{category.instructorCount}</span>{" "}
                  {category.instructorCount === 1 ? "instructor" : "instructors"}
                  <span aria-hidden="true"> · </span>
                  <span className="tnum">{category.openSlotCount}</span> open
                  this week
                </p>
              </div>

              <p className="tnum font-ui text-m-ui text-m-ink sm:text-right">
                {formatRange(category.minRateCents, category.maxRateCents)}
              </p>

              <div className="hidden sm:block">
                <AvailabilityRibbon
                  days={buildRibbon(categorySlots, now)}
                  variant="card"
                  openings={[]}
                  label={`${category.name}: ${category.openSlotCount} open sessions this week.`}
                />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A directory result.
 *
 * The dense cousin of the marketing instructor card. Same information, but this
 * is a working surface: the rate is tabular so a column of them aligns, the bio
 * is two lines rather than three, and the ribbon carries the week at card scale
 * so you can tell "free most evenings" from "two hours on Saturday" without
 * opening anybody's page.
 *
 * The ribbon is the reason this component exists rather than more inline JSX.
 * It is the same device as the hero's, one scale down, and it is what makes a
 * list of names into a list of times.
 */
import Link from "next/link";
import { AvailabilityRibbon } from "@/components/availability-ribbon";
import { Badge } from "@/components/ui/badge";
import { formatRate } from "@/lib/directory";
import { buildRibbon, type OpenSlot } from "@/lib/ribbon";

export type DirectoryRow = {
  id: string;
  headline: string;
  bio: string;
  hourly_rate_cents: number | null;
  languages: string[];
  location: string | null;
  profiles: { full_name: string | null } | null;
  categories: { slug: string; name: string } | null;
};

export function InstructorRow({
  row,
  slots,
  now,
}: {
  row: DirectoryRow;
  /** Already narrowed to this instructor by the caller. */
  slots: readonly OpenSlot[];
  now: Date;
}) {
  const name = row.profiles?.full_name ?? "Instructor";

  return (
    <li className="h-full">
      <Link
        href={`/instructors/${row.id}`}
        className="flex h-full flex-col rounded-a border border-a-rule bg-a-surface p-4 transition-[border-color,box-shadow] duration-150 ease-soft hover:border-a-rule-strong hover:shadow-[0_1px_2px_rgb(0_0_0/0.04)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-a-lead font-semibold text-a-ink">
            {name}
          </h2>
          <span className="tnum shrink-0 text-a-ui font-medium text-a-ink">
            {formatRate(row.hourly_rate_cents)}
          </span>
        </div>

        <p className="mt-0.5 text-a-ui text-a-ink-muted">{row.headline}</p>

        <p className="mt-2.5 line-clamp-2 flex-1 text-a-caption leading-relaxed text-a-ink-faint">
          {row.bio}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {row.categories && <Badge>{row.categories.name}</Badge>}
          {row.location && (
            <span className="text-a-caption text-a-ink-faint">
              {row.location}
            </span>
          )}
          {row.languages.length > 0 && (
            <span className="text-a-caption text-a-ink-faint">
              {row.languages.join(", ")}
            </span>
          )}
        </div>

        <div className="mt-4 border-t border-a-rule pt-3">
          <AvailabilityRibbon
            days={buildRibbon(slots, now)}
            variant="card"
            openings={slots.slice(0, 3)}
            label={`${name}: ${slots.length} open ${
              slots.length === 1 ? "session" : "sessions"
            } over the next seven days.`}
          />
          <p className="mt-2 text-a-caption text-a-ink-faint">
            {slots.length === 0 ? (
              "No open hours this week"
            ) : (
              <>
                <span className="tnum">{slots.length}</span>{" "}
                {slots.length === 1 ? "hour" : "hours"} open this week
              </>
            )}
          </p>
        </div>
      </Link>
    </li>
  );
}

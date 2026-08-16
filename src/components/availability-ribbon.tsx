/**
 * The availability ribbon — the one thing this page is meant to be remembered
 * by.
 *
 * Seven columns, one per day. Within a column a mark sits at its real vertical
 * position on a fixed 06:00-22:00 scale, so the VERTICAL AXIS IS THE CLOCK.
 * That single decision is what separates it from a row of pills: an instructor
 * who teaches at seven in the morning and one who teaches at eight at night
 * produce visibly different shapes, from a 40px strip on a card.
 *
 * Three scales, one component:
 *
 *   hero    180px, labelled axis, aggregated across every live instructor, and
 *           the only one that animates in. A mark's WIDTH is how many people
 *           are free at that hour. With twelve instructors the same hours recur
 *           every day, so encoding density in opacity alone left fifteen
 *           near-identical full-width bars per column — a barcode. Length
 *           separates them and says something true.
 *   detail  132px, labelled, ONE instructor. Shorter and with thicker marks
 *           than the hero: a single person's week is sparse where the whole
 *           directory's is dense, and a 3px mark that reads clearly among
 *           hundreds nearly vanishes when there are nine of them in a tall
 *           column. No entrance animation — an arrival is a landing-page
 *           moment, and an app surface should simply be there.
 *   card    40px, unlabelled, a single instructor. Every count is 1, so every
 *           mark is full width and the shape is purely the shape of their week.
 *
 * What it deliberately does NOT draw: the hours that are already taken. Held
 * and booked slots are invisible to the public read surface, on purpose, and
 * inventing a "busy" mark from data we cannot see would be a lie about someone
 * else's calendar. The ribbon shows what you can act on.
 *
 * Renders on the server with no client JavaScript. Heights are fixed at both
 * scales, so it reserves its own space and cannot shift the layout.
 *
 * Colour comes from the scale-agnostic --ribbon-* tokens rather than --m-* or
 * --a-*, so this one component serves the marketing page and the app surfaces
 * without a prop or a fork. Whichever theme wraps it re-points them; see
 * section 3b of tokens.css.
 */
import {
  RIBBON_END_HOUR,
  RIBBON_START_HOUR,
  peakCount,
  type OpenSlot,
  type RibbonDay,
} from "@/lib/ribbon";

/** Hours drawn as gridlines, and labelled on the hero scale. */
const AXIS_HOURS = [6, 10, 14, 18, 22] as const;

const SPAN = RIBBON_END_HOUR - RIBBON_START_HOUR;

/** Width of the hour-label gutter. Also the offset the day headers need. */
const AXIS_WIDTH = "1.75rem";

/**
 * The hero's geometry, from the design handoff's week calendar.
 *
 * Absolute pixels rather than percentages because the handoff states them that
 * way and the track is a fixed height: a 220px track with 06:00 at 14px and
 * 22:00 at 206px, so the sixteen-hour span occupies 192px with a little air
 * top and bottom. Percentages would have pinned the first and last hour flush
 * to the edges.
 */
/** Track height is 220px — written as a literal in the class, see below. */
const HERO_TOP_PX = 14;
const HERO_SPAN_PX = 192;
/** Hour rail width, and the offset the day headers need to clear it. */
const HERO_AXIS_WIDTH = "34px";
/** Bars are inset this far from both edges — see the note on width below. */
const HERO_INSET_PX = 8;

/**
 * The hero's arrival. A column starts a beat after the one before it, and the
 * marks inside run down the day. Worst case is 6 * 70 + 15 * 14 = 630ms before
 * the last mark begins, so the whole sequence finishes inside a second.
 */
const DAY_STAGGER_MS = 70;
const MARK_STAGGER_MS = 14;

const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** Vertical position of an hour, as a percentage from the top. */
function offsetPercent(hour: number): number {
  return ((hour - RIBBON_START_HOUR) / SPAN) * 100;
}

/** The same position on the hero's fixed 220px track, in pixels. */
function heroOffsetPx(hour: number): number {
  return HERO_TOP_PX + ((hour - RIBBON_START_HOUR) / SPAN) * HERO_SPAN_PX;
}

/** Two-digit clock label for the axis: 6 -> "06". */
function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

type RibbonProps = {
  days: readonly RibbonDay[];
  variant: "hero" | "detail" | "card";
  /**
   * The openings a screen reader gets, in time order. The visual grid is
   * hidden from the accessibility tree — a hundred and forty positioned marks
   * are noise — and this list is the accessible equivalent.
   */
  openings: readonly OpenSlot[];
  /** Names the list. Required: it is the only label a screen reader hears. */
  label: string;
};

export function AvailabilityRibbon({
  days,
  variant,
  openings,
  label,
}: RibbonProps) {
  const hero = variant === "hero";
  const detail = variant === "detail";
  // Hero and detail share the labelled axis and day headers; only the hero
  // animates in, because an entrance is a landing-page moment and an app
  // surface should just be there when you arrive.
  const labelled = hero || detail;
  const peak = peakCount(days);
  const columnGap = hero
    ? "gap-3"
    : labelled
      ? "gap-2 sm:gap-3"
      : "gap-[3px]";
  // Written out, not interpolated: Tailwind scans source text, so a class
  // assembled from a constant at runtime produces no rule at all. HERO_TRACK_PX
  // stays the single source for the arithmetic below.
  const columnHeight = hero ? "h-[220px]" : detail ? "h-[132px]" : "h-10";
  // One instructor's week is sparse where the whole directory's is dense, so a
  // 3px mark that reads clearly on the landing page nearly disappears here.
  const markHeight = detail ? "h-[5px]" : "h-[3px]";

  return (
    <div className="w-full">
      <div aria-hidden="true">
        {/* Day headers, offset by the axis gutter so a column's label sits
            over its own column rather than over the hour numbers. */}
        {labelled && (
          <div
            className={`mb-2 grid grid-cols-7 ${columnGap}`}
            style={{
              marginLeft: hero ? HERO_AXIS_WIDTH : AXIS_WIDTH,
              paddingLeft: "0.75rem",
            }}
          >
            {days.map((day) => (
              <div
                key={`head-${day.date.toISOString()}`}
                className="flex min-w-0 items-baseline gap-1"
              >
                {/* At 375px a column is ~35px wide, which fits a date but not
                    "WED 12". The weekday is the droppable half: the columns
                    are consecutive, so one of them being Thursday is
                    recoverable from the rest. */}
                <span
                  className={`hidden text-[11px] tracking-[0.1em] uppercase sm:inline ${
                    hero ? "font-label" : "font-ui tracking-label"
                  } ${day.isToday && hero ? "text-ribbon-today" : "text-ribbon-label"}`}
                >
                  {day.weekdayLabel}
                </span>
                <span
                  className={`tnum text-[11px] ${
                    day.isToday
                      ? "font-semibold text-ribbon-today"
                      : "text-ribbon-label"
                  }`}
                >
                  {day.dayLabel}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className={`flex w-full ${labelled ? "gap-3" : "gap-0"}`}>
          {/* Hour axis. Labelled scales only — on a card it would outweigh
              the data it is meant to explain. */}
          {labelled && (
            <div
              className={`relative shrink-0 ${columnHeight}`}
              style={{ width: hero ? HERO_AXIS_WIDTH : AXIS_WIDTH }}
            >
              {AXIS_HOURS.map((hour) => (
                <span
                  key={hour}
                  className={`tnum absolute right-0 leading-none ${
                    hero
                      ? "font-label text-[11px] text-ribbon-axis"
                      : "-translate-y-1/2 text-[0.6875rem] text-ribbon-label"
                  }`}
                  style={
                    hero
                      ? { top: `${heroOffsetPx(hour)}px` }
                      : { top: `${offsetPercent(hour)}%` }
                  }
                >
                  {hourLabel(hour)}
                </span>
              ))}
            </div>
          )}

          <div className={`grid flex-1 grid-cols-7 ${columnGap}`}>
            {days.map((day) => (
              <div
                key={day.date.toISOString()}
                className={`relative w-full min-w-0 rounded-[3px] ${columnHeight} ${
                  hero ? "bg-ribbon-track" : "bg-ribbon-rule/30"
                }`}
                // Two dividers at the thirds on the hero, per the handoff —
                // they are rhythm, not hour marks, which is why they do not
                // line up with the labelled hours on the rail.
                //
                // Elsewhere: gridlines every four hours as a repeating
                // gradient rather than five positioned spans per column. This
                // page draws fourteen ribbons, and the span version cost
                // roughly five hundred DOM nodes for decoration alone.
                style={
                  hero
                    ? {
                        backgroundImage:
                          "linear-gradient(var(--ribbon-rule) 0 0), linear-gradient(var(--ribbon-rule) 0 0)",
                        backgroundSize: "100% 1px, 100% 1px",
                        backgroundPosition: "0 33.33%, 0 66.66%",
                        backgroundRepeat: "no-repeat",
                      }
                    : {
                        backgroundImage:
                          "repeating-linear-gradient(to bottom, var(--ribbon-rule) 0 1px, transparent 1px 25%)",
                      }
                }
              >
                {day.cells.map((cell, cellIndex) => {
                  // Width is the data. A lone opening reads as a short tick,
                  // an hour when half the directory is free reads as a full
                  // bar, and adjacent hours stay visibly separate either way.
                  const share = peak === 1 ? 1 : cell.count / peak;

                  // Chronological arrival: each column starts a beat after the
                  // one before it, and marks within a column run down the day.
                  // Computed here so the CSS animation needs no JavaScript at
                  // all; see ribbon-in in tokens.css.
                  const delay = hero
                    ? cell.day * DAY_STAGGER_MS + cellIndex * MARK_STAGGER_MS
                    : 0;

                  return (
                    <span
                      key={`${cell.day}-${cell.hour}`}
                      className={`absolute ${markHeight} -translate-y-1/2 bg-ribbon-mark ${
                        hero ? "ribbon-mark-animated" : "left-0 rounded-full"
                      }`}
                      style={{
                        // The handoff warns that percentage widths near 100%
                        // overflow the column. Measuring the share against the
                        // column MINUS both insets makes that unrepresentable:
                        // at share 1 the bar ends exactly on the right inset.
                        ...(hero
                          ? {
                              top: `${heroOffsetPx(cell.hour)}px`,
                              left: `${HERO_INSET_PX}px`,
                              width: `calc((100% - ${HERO_INSET_PX * 2}px) * ${(
                                0.12 +
                                share * 0.88
                              ).toFixed(3)})`,
                              ["--mark-delay" as string]: `${delay}ms`,
                            }
                          : {
                              top: `${offsetPercent(cell.hour)}%`,
                              width: `${12 + Math.round(share * 88)}%`,
                            }),
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <ul className="sr-only">
        <li>{label}</li>
        {openings.map((slot) => (
          <li key={slot.id}>
            {dayFormat.format(new Date(slot.startsAt))},{" "}
            {timeFormat.format(new Date(slot.startsAt))} UTC with{" "}
            {slot.instructorName}
          </li>
        ))}
      </ul>
    </div>
  );
}

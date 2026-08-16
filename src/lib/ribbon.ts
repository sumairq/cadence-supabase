/**
 * The ribbon, as arithmetic.
 *
 * A column is a day, a row is an hour, and a cell counts how many instructors
 * are free then. That count is the whole reason the ribbon is worth drawing: it
 * makes the shape of a week legible at a glance, and it is real.
 *
 * Pure — no `server-only`, no Supabase, no React. It was extracted from
 * landing.ts when the ribbon started appearing on the app surfaces as well as
 * the marketing page: the fetchers there are server-bound, but the maths is not,
 * and a client component drawing a booking grid needs these types.
 */

/** Hours the ribbon's vertical axis spans. Outside this, nobody teaches. */
export const RIBBON_START_HOUR = 6;
export const RIBBON_END_HOUR = 22;
/** Columns. One week is the horizon a person can actually plan against. */
export const RIBBON_DAYS = 7;

export type OpenSlot = {
  id: string;
  instructorId: string;
  instructorName: string;
  categorySlug: string | null;
  startsAt: string;
  endsAt: string;
};

export type RibbonCell = {
  /** 0-based column, day 0 being today. */
  day: number;
  /** Fractional hour, e.g. 9.5 for 09:30. */
  hour: number;
  /** How many open slots fall in this cell. 1 on a single instructor's card. */
  count: number;
  /**
   * The slots behind the count, in time order.
   *
   * Carried so the booking grid can turn a mark into a real target — it needs
   * the slot id to book, which a bare count cannot give it. The marketing
   * ribbon ignores this and draws the count alone.
   */
  slots: OpenSlot[];
};

export type RibbonDay = {
  /** Midnight UTC of the column. */
  date: Date;
  weekdayLabel: string;
  dayLabel: string;
  isToday: boolean;
  cells: RibbonCell[];
};

const weekdayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: "UTC",
});
const dayNumberFormat = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  timeZone: "UTC",
});

/**
 * Buckets slots into `RIBBON_DAYS` columns starting today.
 *
 * Times are read in UTC throughout, matching src/lib/format.ts. Formatting in
 * the viewer's zone on the server produces different text than the browser's
 * re-render and trips a hydration mismatch; fixing the zone makes the two
 * agree. The axis is labelled UTC so the page never implies otherwise.
 */
export function buildRibbon(slots: readonly OpenSlot[], now: Date): RibbonDay[] {
  const origin = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );

  const days: RibbonDay[] = Array.from({ length: RIBBON_DAYS }, (_, index) => {
    const date = new Date(origin);
    date.setUTCDate(origin.getUTCDate() + index);
    return {
      date,
      weekdayLabel: weekdayFormat.format(date),
      dayLabel: dayNumberFormat.format(date),
      isToday: index === 0,
      cells: [],
    };
  });

  // Cells are keyed by "day:hour" so two instructors free at the same hour
  // stack into one denser mark instead of two overlapping ones.
  const byKey = new Map<string, RibbonCell>();

  for (const slot of slots) {
    const start = new Date(slot.startsAt);
    const dayIndex = Math.floor(
      (Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()) -
        origin.getTime()) /
        86_400_000,
    );
    if (dayIndex < 0 || dayIndex >= RIBBON_DAYS) continue;

    const hour = start.getUTCHours() + start.getUTCMinutes() / 60;
    if (hour < RIBBON_START_HOUR || hour > RIBBON_END_HOUR) continue;

    const key = `${dayIndex}:${hour}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
      existing.slots.push(slot);
      continue;
    }
    const cell: RibbonCell = { day: dayIndex, hour, count: 1, slots: [slot] };
    byKey.set(key, cell);
    days[dayIndex]?.cells.push(cell);
  }

  return days;
}

/** The densest cell in the ribbon, so intensity can be scaled against it. */
export function peakCount(days: readonly RibbonDay[]): number {
  let peak = 1;
  for (const day of days) {
    for (const cell of day.cells) {
      if (cell.count > peak) peak = cell.count;
    }
  }
  return peak;
}

/**
 * "in 4 hours", "tomorrow", "in 3 days" — the gap to the next opening.
 *
 * Deliberately coarse. A countdown to the minute would be wrong within a
 * second of rendering, and this is a page, not a clock. The hold countdown,
 * which genuinely is a clock, does its own arithmetic against the server.
 */
export function describeGap(from: Date, to: Date): string {
  const minutes = Math.round((to.getTime() - from.getTime()) / 60_000);
  if (minutes < 60) return `in ${Math.max(1, minutes)} minutes`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;

  const days = Math.round(hours / 24);
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

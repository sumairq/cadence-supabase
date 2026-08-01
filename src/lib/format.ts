/**
 * Date formatting, pinned to UTC.
 *
 * Formatting on the server in the viewer's local zone would produce different
 * text than the browser's re-render and trip a hydration mismatch. Fixing the
 * zone makes server and client agree. The visible cost is that times read as
 * UTC rather than local — acceptable for Phase 1, and the thing to revisit if
 * per-user timezones are ever added.
 */

const dayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const dayWithYearFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

export function formatDay(iso: string): string {
  return dayFormat.format(new Date(iso));
}

export function formatDayWithYear(iso: string): string {
  return dayWithYearFormat.format(new Date(iso));
}

export function formatTimeRange(startIso: string, endIso: string): string {
  return `${timeFormat.format(new Date(startIso))} – ${timeFormat.format(new Date(endIso))}`;
}

export function formatSlot(startIso: string, endIso: string): string {
  return `${formatDayWithYear(startIso)}, ${formatTimeRange(startIso, endIso)}`;
}

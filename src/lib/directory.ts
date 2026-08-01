/**
 * Directory filter state.
 *
 * The URL is the only source of truth: every filter lives in searchParams, is
 * parsed here, and is turned into a Postgres predicate by the server component.
 * Nothing is ever filtered in the browser, so a page of results is exactly what
 * the database returned — which is also what makes the state shareable,
 * bookmarkable, and survive a refresh for free.
 */

export const PAGE_SIZE = 6;

/** Raw searchParams as Next hands them over. */
export type RawSearchParams = Record<string, string | string[] | undefined>;

export type DirectoryQuery = {
  /** Category slug, matched against the categories table. */
  category: string | null;
  /** Inclusive price bounds, in cents. */
  minCents: number | null;
  maxCents: number | null;
  language: string | null;
  /** Free-text term, matched against instructors.search_text. */
  q: string | null;
  /** 1-based. */
  page: number;
};

/** A repeated param (?q=a&q=b) arrives as an array; take the first. */
function firstValue(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Whole currency units in the URL (`?min=50`), cents in the database. Keeping
 * the URL human means someone can edit it by hand, so every value here is
 * treated as hostile: non-numeric, negative, and absurd inputs all collapse to
 * null rather than reaching the query.
 */
function parseMoney(value: string | string[] | undefined): number | null {
  const raw = firstValue(value);
  if (raw === null) return null;
  const units = Number(raw);
  if (!Number.isFinite(units) || units < 0) return null;
  return Math.round(Math.min(units, 100_000) * 100);
}

function parsePage(value: string | string[] | undefined): number {
  const raw = firstValue(value);
  if (raw === null) return 1;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1) return 1;
  return Math.min(page, 10_000);
}

/**
 * `%` is a LIKE wildcard. Left in place, a search for "100%" would silently
 * match everything — PostgREST's ilike has no ESCAPE clause to neutralise it,
 * so it is stripped. `_` is left alone: matching one extra character is
 * harmless, and underscores appear in real search terms.
 */
function parseSearchTerm(value: string | string[] | undefined): string | null {
  const raw = firstValue(value);
  if (raw === null) return null;
  const cleaned = raw.replace(/[%\\]/g, "").slice(0, 100).trim();
  return cleaned === "" ? null : cleaned;
}

export function parseDirectoryQuery(params: RawSearchParams): DirectoryQuery {
  const minCents = parseMoney(params.min);
  const maxCents = parseMoney(params.max);

  // A reversed range would return nothing with no explanation; swap it.
  const swap = minCents !== null && maxCents !== null && minCents > maxCents;

  return {
    category: firstValue(params.category),
    minCents: swap ? maxCents : minCents,
    maxCents: swap ? minCents : maxCents,
    language: firstValue(params.lang),
    q: parseSearchTerm(params.q),
    page: parsePage(params.page),
  };
}

/** True when any filter is active — drives the "Clear filters" affordance. */
export function hasActiveFilters(query: DirectoryQuery): boolean {
  return (
    query.category !== null ||
    query.minCents !== null ||
    query.maxCents !== null ||
    query.language !== null ||
    query.q !== null
  );
}

/**
 * Rebuilds the querystring, carrying current filters and overriding some.
 * Used for pagination links so that paging never drops the active filters.
 */
export function buildDirectoryHref(
  query: DirectoryQuery,
  overrides: Partial<DirectoryQuery> = {},
): string {
  const merged = { ...query, ...overrides };
  const params = new URLSearchParams();

  if (merged.category) params.set("category", merged.category);
  if (merged.minCents !== null) params.set("min", String(merged.minCents / 100));
  if (merged.maxCents !== null) params.set("max", String(merged.maxCents / 100));
  if (merged.language) params.set("lang", merged.language);
  if (merged.q) params.set("q", merged.q);
  if (merged.page > 1) params.set("page", String(merged.page));

  const qs = params.toString();
  return qs === "" ? "/instructors" : `/instructors?${qs}`;
}

export function formatRate(cents: number | null): string {
  if (cents === null) return "Rate on request";
  return `$${(cents / 100).toFixed(0)}/hr`;
}

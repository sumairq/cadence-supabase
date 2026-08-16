/**
 * Everything the public surfaces read: the marketing page and the directory.
 *
 * The arithmetic that turns these rows into a ribbon moved to src/lib/ribbon.ts
 * when the app surfaces started drawing one too. This module is the server-only
 * half — the queries — and re-exports the pure half so a caller needing both
 * has one import.
 *
 * All of it goes through the ordinary user-session Supabase client, so RLS
 * decides what comes back — for a logged-out visitor that is migration 0019's
 * anon policies, for a signed-in one their own. The service-role key is not
 * reachable from here and must never be: the webhook route is the only
 * legitimate caller in the app.
 *
 * Note the explicit predicates on every query. They are NOT redundant with
 * RLS. anon's slot policy already restricts to open, future slots; a signed-in
 * visitor's `slots_select_open` does not restrict by time and additionally
 * exposes their own booked slots. Without saying `status = 'open'` and
 * `starts_at > now()` here, the same page would draw a different ribbon
 * depending on who was looking at it.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { OpenSlot } from "@/lib/ribbon";

export {
  RIBBON_START_HOUR,
  RIBBON_END_HOUR,
  RIBBON_DAYS,
  buildRibbon,
  peakCount,
  describeGap,
} from "@/lib/ribbon";
export type { OpenSlot, RibbonCell, RibbonDay } from "@/lib/ribbon";

/** How far ahead the public surfaces look. The seed fills fourteen. */
const HORIZON_DAYS = 7;

/**
 * Enough rows to draw a week of marks and not one more. At twelve live
 * instructors the real number is around 140; the cap is what stops a much
 * larger directory from turning the landing page into a bulk export.
 */
const SLOT_LIMIT = 600;

export type FeaturedInstructor = {
  id: string;
  name: string;
  headline: string;
  hourlyRateCents: number | null;
  location: string | null;
  languages: string[];
  avatarUrl: string | null;
  categorySlug: string | null;
  categoryName: string | null;
  /**
   * Straight from the column. The verified badge is this flag and nothing
   * else — it means Stripe has enabled charges on their connected account,
   * which is a fact about the world rather than an opinion about the person.
   */
  chargesEnabled: boolean;
  /** Open slots in the ribbon window, counted from the same rows it draws. */
  openSlotCount: number;
};

export type CategoryCount = {
  slug: string;
  name: string;
  instructorCount: number;
  minRateCents: number | null;
  maxRateCents: number | null;
  openSlotCount: number;
};

type Client = SupabaseClient<Database>;

/**
 * Open slots across every live listing for the next week.
 *
 * The embed is `instructors!inner(...)` so a slot whose instructor is not
 * publicly visible is dropped by the join rather than rendered nameless.
 */
export async function fetchOpenSlots(supabase: Client): Promise<OpenSlot[]> {
  const now = new Date();
  const horizon = new Date(now);
  horizon.setUTCDate(horizon.getUTCDate() + HORIZON_DAYS);

  const { data, error } = await supabase
    .from("availability_slots")
    // Must stay a single string literal: postgrest-js derives the row type
    // from it, and concatenation widens it to `string`, degrading every field.
    .select(
      "id, instructor_id, starts_at, ends_at, instructors!inner(id, profiles!inner(full_name), categories(slug))",
    )
    .eq("status", "open")
    .gt("starts_at", now.toISOString())
    .lt("starts_at", horizon.toISOString())
    .order("starts_at", { ascending: true })
    .limit(SLOT_LIMIT);

  if (error) throw new Error(`Failed to load availability: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id,
    instructorId: row.instructor_id,
    instructorName: row.instructors?.profiles?.full_name ?? "Instructor",
    categorySlug: row.instructors?.categories?.slug ?? null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));
}

/**
 * The live directory, ordered by how much availability each person has in the
 * ribbon window.
 *
 * Two deliberate choices. The row set is decided in Postgres — `is_published`
 * and `charges_enabled` are predicates, not a filter applied afterwards, so
 * nothing that should be invisible ever crosses the wire. The ORDERING is done
 * here, over those already-filtered rows, because "most open this week" is an
 * aggregate over a second table that PostgREST cannot sort by; it is a ranking
 * of a complete result set, not a search through a partial one.
 *
 * Ranking by availability rather than by rate or recency is the honest version
 * of "featured": the people the page puts forward are the ones a visitor can
 * actually book this week.
 */
export async function fetchFeaturedInstructors(
  supabase: Client,
  slots: readonly OpenSlot[],
  limit: number,
): Promise<FeaturedInstructor[]> {
  const { data, error } = await supabase
    .from("instructors")
    // Single string literal — see fetchOpenSlots.
    .select(
      "id, headline, hourly_rate_cents, languages, location, avatar_url, charges_enabled, profiles!inner(full_name), categories(slug, name)",
    )
    .eq("is_published", true)
    .eq("charges_enabled", true);

  if (error) throw new Error(`Failed to load instructors: ${error.message}`);

  const openByInstructor = new Map<string, number>();
  for (const slot of slots) {
    openByInstructor.set(
      slot.instructorId,
      (openByInstructor.get(slot.instructorId) ?? 0) + 1,
    );
  }

  return (data ?? [])
    .map((row) => ({
      id: row.id,
      name: row.profiles?.full_name ?? "Instructor",
      headline: row.headline,
      hourlyRateCents: row.hourly_rate_cents,
      location: row.location,
      languages: row.languages,
      avatarUrl: row.avatar_url,
      categorySlug: row.categories?.slug ?? null,
      categoryName: row.categories?.name ?? null,
      chargesEnabled: row.charges_enabled,
      openSlotCount: openByInstructor.get(row.id) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.openSlotCount - a.openSlotCount || a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

/**
 * Open slots for a named set of instructors — the directory's ribbon data.
 *
 * Scoped to the ids already on the page rather than fetching the world and
 * filtering: a directory page shows six of them, and the whole-catalogue query
 * that serves the landing page would be an order of magnitude more rows for the
 * same six ribbons.
 *
 * Carries the same explicit `status`/`starts_at` predicates as fetchOpenSlots,
 * for the same reason — see the note at the top of this file. RLS alone would
 * draw one ribbon for a visitor and a different one for a signed-in user.
 */
export async function fetchOpenSlotsFor(
  supabase: Client,
  instructorIds: readonly string[],
): Promise<OpenSlot[]> {
  // `.in()` with an empty array is valid SQL that matches nothing, but it still
  // costs a round trip to be told so.
  if (instructorIds.length === 0) return [];

  const now = new Date();
  const horizon = new Date(now);
  horizon.setUTCDate(horizon.getUTCDate() + HORIZON_DAYS);

  const { data, error } = await supabase
    .from("availability_slots")
    // Single string literal — see fetchOpenSlots.
    .select(
      "id, instructor_id, starts_at, ends_at, instructors!inner(id, profiles!inner(full_name), categories(slug))",
    )
    .in("instructor_id", [...instructorIds])
    .eq("status", "open")
    .gt("starts_at", now.toISOString())
    .lt("starts_at", horizon.toISOString())
    .order("starts_at", { ascending: true })
    .limit(SLOT_LIMIT);

  if (error) throw new Error(`Failed to load availability: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id,
    instructorId: row.instructor_id,
    instructorName: row.instructors?.profiles?.full_name ?? "Instructor",
    categorySlug: row.instructors?.categories?.slug ?? null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));
}

/** Per-category counts, price range and open availability. */
export async function fetchCategoryCounts(
  supabase: Client,
): Promise<CategoryCount[]> {
  const { data, error } = await supabase.rpc("public_category_counts");
  if (error) throw new Error(`Failed to load categories: ${error.message}`);

  return (data ?? []).map((row) => ({
    slug: row.slug,
    name: row.name,
    instructorCount: Number(row.instructor_count),
    minRateCents: row.min_rate_cents,
    maxRateCents: row.max_rate_cents,
    openSlotCount: Number(row.open_slot_count),
  }));
}

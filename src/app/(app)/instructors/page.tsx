import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { InstructorRow } from "@/components/app/instructor-row";
import { fetchOpenSlotsFor } from "@/lib/landing";
import type { OpenSlot } from "@/lib/ribbon";
import {
  PAGE_SIZE,
  buildDirectoryHref,
  hasActiveFilters,
  parseDirectoryQuery,
  type RawSearchParams,
} from "@/lib/directory";
import { DirectoryFilters } from "./filters";

export const metadata: Metadata = { title: "Instructors · Cadence" };

// Session-dependent and RLS-scoped, so never statically cached.
export const dynamic = "force-dynamic";

// Next 16: searchParams is a Promise.
type DirectoryPageProps = {
  searchParams: Promise<RawSearchParams>;
};

/** PostgREST's code for "you asked for rows past the end of the result set". */
const RANGE_NOT_SATISFIABLE = "PGRST103";

export default async function DirectoryPage({ searchParams }: DirectoryPageProps) {
  const query = parseDirectoryQuery(await searchParams);

  const supabase = await createClient();

  // Phase 3: no auth guard. The catalogue is the shopfront — the landing page
  // search submits here, and a marketplace that hides its catalogue behind a
  // login cannot be marketed. Nothing below changes shape for a logged-out
  // visitor: migration 0019 gives `anon` its own policies over exactly the
  // rows and columns this page already asks for, so the same query serves
  // both. Booking still requires a session, one route further in.

  // Filter option sources. Both are database-derived: the category list from
  // the reference table, the language list from an RPC that does the DISTINCT
  // in Postgres rather than shipping every row here to be deduped.
  const [categoriesResult, languagesResult] = await Promise.all([
    supabase.from("categories").select("id, slug, name").order("name"),
    supabase.rpc("directory_languages"),
  ]);

  if (categoriesResult.error) {
    throw new Error(`Failed to load categories: ${categoriesResult.error.message}`);
  }
  const categoryOptions = categoriesResult.data ?? [];
  const languageOptions = (languagesResult.data ?? []).map((row) => row.language);

  // ---------------------------------------------------------------------
  // One query. Every filter below becomes SQL; nothing is filtered in JS.
  // ---------------------------------------------------------------------
  let builder = supabase
    .from("instructors")
    // Must stay a single string literal: postgrest-js parses this at the type
    // level to derive the row type, and concatenation widens it to `string`,
    // which silently degrades every field to an error type.
    .select(
      "id, headline, bio, hourly_rate_cents, languages, location, avatar_url, profiles(full_name, avatar_url), categories(slug, name)",
      { count: "exact" },
    )
    // NOT redundant with RLS. instructors_select_published is OR'd with
    // instructors_select_own and instructors_select_admin, so without this an
    // instructor would see their own unpublished draft in the directory and an
    // admin would see everybody's. It also lets the planner use the partial
    // indexes, which are all WHERE is_published.
    .eq("is_published", true)
    // Phase 2: "an instructor cannot be published or bookable until
    // charges_enabled is true", stated in the query as the brief asks.
    //
    // It is the third of three independent layers, and the weakest — a filter
    // is something a future edit can drop. The two that do not depend on
    // remembering are instructors_publishable_check, which makes the
    // combination unrepresentable, and instructors_select_published, which
    // will not serve such a row over the Data API at all.
    .eq("charges_enabled", true);

  // Slug -> id, resolved from the list already fetched above, so filtering by
  // category stays a plain indexed equality rather than a join.
  if (query.category !== null) {
    const match = categoryOptions.find((c) => c.slug === query.category);
    // An unknown slug must return nothing, not silently ignore the filter.
    builder = match
      ? builder.eq("category_id", match.id)
      : builder.eq("category_id", "00000000-0000-0000-0000-000000000000");
  }
  if (query.minCents !== null) {
    builder = builder.gte("hourly_rate_cents", query.minCents);
  }
  if (query.maxCents !== null) {
    builder = builder.lte("hourly_rate_cents", query.maxCents);
  }
  if (query.language !== null) {
    // languages @> ARRAY[...] — served by instructors_languages_gin_idx.
    builder = builder.contains("languages", [query.language]);
  }
  if (query.q !== null) {
    // search_text is the generated headline || ' ' || bio column; the trigram
    // index makes this leading-wildcard ILIKE index-backed.
    builder = builder.ilike("search_text", `%${query.q}%`);
  }

  // Deterministic ordering is a correctness requirement, not decoration:
  // without a total order, two pages can repeat or skip the same row. `id`
  // breaks ties between equal rates.
  const ordered = builder
    .order("hourly_rate_cents", { ascending: true })
    .order("id", { ascending: true });

  const fetchPage = async (page: number) => {
    const from = (page - 1) * PAGE_SIZE;
    return ordered.range(from, from + PAGE_SIZE - 1);
  };

  let page = query.page;
  let result = await fetchPage(page);

  // PostgREST answers an out-of-range offset with a hard 416 and no count, so
  // ?page=50 on a 2-page result would otherwise render as "no matches" — which
  // is a lie about the filters. A bad page number falls back to the first page.
  if (result.error?.code === RANGE_NOT_SATISFIABLE && page !== 1) {
    page = 1;
    result = await fetchPage(page);
  }

  const { data, count, error } = result;
  if (error && error.code !== RANGE_NOT_SATISFIABLE) {
    throw new Error(`Failed to load instructors: ${error.message}`);
  }

  const rows = data ?? [];
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = hasActiveFilters(query);

  // Availability for the six rows on this page, in one query, so each card can
  // draw its own week. Scoped to the ids above rather than the whole catalogue.
  const now = new Date();
  const slots = await fetchOpenSlotsFor(
    supabase,
    rows.map((row) => row.id),
  );
  const slotsByInstructor = new Map<string, OpenSlot[]>();
  for (const slot of slots) {
    const bucket = slotsByInstructor.get(slot.instructorId);
    if (bucket) bucket.push(slot);
    else slotsByInstructor.set(slot.instructorId, [slot]);
  }

  return (
    <main id="main" className="mx-auto w-full max-w-page px-gutter py-10">
      {/* Sign-in state and sign-out now live in the shell header for the whole
          (app) group, so this page states what it is and nothing else. */}
      <header className="mb-7">
        <h1 className="font-display text-a-display font-semibold tracking-tight text-a-ink">
          Find an instructor
        </h1>
        <p className="mt-1 text-a-lead text-a-ink-muted">
          Book a 1:1 session with someone who teaches for a living.
        </p>
      </header>

      <DirectoryFilters
        query={query}
        categories={categoryOptions}
        languages={languageOptions}
      />

      {/* Always a live region so a filter change is announced, but visually
          hidden when empty — the empty state below already says it, and
          hearing it once beats reading it twice. */}
      <p
        aria-live="polite"
        className={
          total === 0 ? "sr-only" : "mb-5 text-a-ui text-a-ink-muted"
        }
      >
        {total === 0
          ? "No instructors match these filters."
          : `${total} instructor${total === 1 ? "" : "s"}${filtered ? (total === 1 ? " matches these filters" : " match these filters") : ""}` +
            (totalPages > 1 ? ` · page ${Math.min(page, totalPages)} of ${totalPages}` : "")}
      </p>

      {rows.length === 0 ? (
        <EmptyState
          title="No instructors match these filters"
          body={
            filtered
              ? "Every filter narrows the list further. Widening the price range or clearing the search usually brings people back."
              : "No instructors are published yet. Check back shortly."
          }
          action={
            filtered ? (
              // Same words as the link in the filter bar: one action, one name.
              <Button variant="outline" render={<Link href="/instructors" />}>
                Clear filters
              </Button>
            ) : (
              <Button variant="outline" render={<Link href="/" />}>
                Back to home
              </Button>
            )
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((row) => (
            <InstructorRow
              key={row.id}
              row={row}
              slots={slotsByInstructor.get(row.id) ?? []}
              now={now}
            />
          ))}
        </ul>
      )}

      {totalPages > 1 && (
        <nav
          className="mt-9 flex items-center justify-between border-t border-a-rule pt-5"
          aria-label="Pagination"
        >
          <PageLink
            href={buildDirectoryHref(query, { page: page - 1 })}
            disabled={page <= 1}
          >
            ← Previous
          </PageLink>
          <span className="text-a-caption text-a-ink-muted">
            Page <span className="tnum">{Math.min(page, totalPages)}</span> of{" "}
            <span className="tnum">{totalPages}</span>
          </span>
          <PageLink
            href={buildDirectoryHref(query, { page: page + 1 })}
            disabled={page >= totalPages}
          >
            Next →
          </PageLink>
        </nav>
      )}
    </main>
  );
}

/** Plain links, so paging needs no client JavaScript at all. */
function PageLink({
  href,
  disabled,
  children,
}: {
  href: string;
  disabled: boolean;
  children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <span
        aria-disabled="true"
        className="cursor-not-allowed text-a-ui text-a-ink-faint/50"
      >
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      className="rounded-a text-a-ui text-a-ink underline underline-offset-4 transition-colors hover:text-a-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
    >
      {children}
    </Link>
  );
}

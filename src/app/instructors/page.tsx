import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/app/(auth)/actions";
import {
  PAGE_SIZE,
  buildDirectoryHref,
  formatRate,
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
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent("/instructors")}`);
  }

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
    .eq("is_published", true);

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

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <header className="mb-8 flex items-start justify-between gap-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            Find an instructor
          </h1>
          <p className="mt-1 text-muted-foreground">
            Book a 1:1 session with a Cadence expert.
          </p>
        </div>
        <form action={signOutAction}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </header>

      <DirectoryFilters
        query={query}
        categories={categoryOptions}
        languages={languageOptions}
      />

      <p className="mb-6 text-sm text-muted-foreground" aria-live="polite">
        {total === 0
          ? "No instructors match these filters."
          : `${total} instructor${total === 1 ? "" : "s"}${filtered ? (total === 1 ? " matches these filters" : " match these filters") : ""}` +
            (totalPages > 1 ? ` · page ${Math.min(page, totalPages)} of ${totalPages}` : "")}
      </p>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed px-6 py-16 text-center">
          <p className="text-sm text-muted-foreground">
            Nothing here. Try widening the price range or clearing the search.
          </p>
          {filtered && (
            <Link
              href="/instructors"
              className="mt-4 inline-block text-sm underline underline-offset-4"
            >
              Clear all filters
            </Link>
          )}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                href={`/instructors/${row.id}`}
                className="flex h-full flex-col rounded-lg bg-card p-5 ring-1 ring-foreground/10 transition hover:ring-foreground/25"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-medium">
                    {row.profiles?.full_name ?? "Instructor"}
                  </h2>
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {formatRate(row.hourly_rate_cents)}
                  </span>
                </div>

                <p className="mt-1 text-sm text-muted-foreground">
                  {row.headline}
                </p>

                <p className="mt-3 line-clamp-3 flex-1 text-sm leading-relaxed text-muted-foreground/80">
                  {row.bio}
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {row.categories && (
                    <span className="rounded-full bg-foreground/5 px-2 py-0.5">
                      {row.categories.name}
                    </span>
                  )}
                  {row.location && <span>{row.location}</span>}
                  {row.languages.length > 0 && (
                    <span>· {row.languages.join(", ")}</span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 && (
        <nav
          className="mt-10 flex items-center justify-between"
          aria-label="Pagination"
        >
          <PageLink
            href={buildDirectoryHref(query, { page: page - 1 })}
            disabled={page <= 1}
          >
            ← Previous
          </PageLink>
          <span className="text-sm text-muted-foreground">
            Page {Math.min(page, totalPages)} of {totalPages}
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
      <span className="cursor-not-allowed text-sm text-muted-foreground/40">
        {children}
      </span>
    );
  }
  return (
    <Link href={href} className="text-sm underline underline-offset-4">
      {children}
    </Link>
  );
}

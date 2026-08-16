import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasActiveFilters, type DirectoryQuery } from "@/lib/directory";

/**
 * The filter bar.
 *
 * A plain `<form method="get">`, and therefore a Server Component with no
 * client JavaScript. Submitting navigates to /instructors?…, the server
 * component re-reads searchParams, and Postgres runs the new query. The URL
 * genuinely is the state — there is no client-side copy of it to drift.
 *
 * Native <select> rather than the shadcn Select, which would force this whole
 * component to the client for no gain.
 */

type CategoryOption = { id: string; slug: string; name: string };

type DirectoryFiltersProps = {
  query: DirectoryQuery;
  categories: readonly CategoryOption[];
  languages: readonly string[];
};

// Matches the shadcn Input's metrics so the row of controls sits on one line.
const selectClass =
  "h-9 w-full rounded-a border border-a-rule-strong bg-a-surface px-2.5 text-a-ui text-a-ink " +
  "focus:outline-2 focus:outline-offset-2 focus:outline-a-focus";

export function DirectoryFilters({
  query,
  categories,
  languages,
}: DirectoryFiltersProps) {
  const filtered = hasActiveFilters(query);

  return (
    <form
      method="get"
      action="/instructors"
      className="mb-5 rounded-a border border-a-rule bg-a-surface p-4"
    >
      {/* Any filter change resets to page 1 — page 3 of the old result set is
          meaningless against a new one. Omitting the field is what does it. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex flex-col gap-2 lg:col-span-2">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            name="q"
            type="search"
            placeholder="piano, statistics, pitch…"
            defaultValue={query.q ?? ""}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="category">Category</Label>
          <select
            id="category"
            name="category"
            defaultValue={query.category ?? ""}
            className={selectClass}
          >
            <option value="">Any category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.slug}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="lang">Language</Label>
          <select
            id="lang"
            name="lang"
            defaultValue={query.language ?? ""}
            className={selectClass}
          >
            <option value="">Any language</option>
            {languages.map((language) => (
              <option key={language} value={language}>
                {language}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-a-ui font-medium text-a-ink">
            Price / hour
          </legend>
          <div className="flex items-center gap-2">
            <Input
              aria-label="Minimum hourly rate in dollars"
              name="min"
              type="number"
              min={0}
              step={5}
              placeholder="Min"
              defaultValue={query.minCents === null ? "" : query.minCents / 100}
            />
            <span className="text-a-ink-faint">–</span>
            <Input
              aria-label="Maximum hourly rate in dollars"
              name="max"
              type="number"
              min={0}
              step={5}
              placeholder="Max"
              defaultValue={query.maxCents === null ? "" : query.maxCents / 100}
            />
          </div>
        </fieldset>
      </div>

      <div className="mt-4 flex items-center gap-4">
        <Button type="submit" size="sm">
          Apply filters
        </Button>
        {filtered && (
          <Link
            href="/instructors"
            className="rounded-a text-a-ui text-a-ink-muted underline underline-offset-4 transition-colors hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
          >
            Clear filters
          </Link>
        )}
      </div>
    </form>
  );
}

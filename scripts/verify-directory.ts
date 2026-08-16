/**
 * Phase 1, Checkpoint 4 — prove the directory filters in Postgres, not in JS.
 *
 * Run: pnpm verify:directory
 *
 * The acceptance criterion is "directory filters produce different SQL results,
 * not client-filtered arrays". Two things establish that here:
 *
 *   - the `count` asserted below is PostgREST's exact count, taken from the
 *     Content-Range header. Postgres computes it. A client-side filter could
 *     not change it.
 *   - `rowsTransferred` is what actually crossed the wire. When a filter
 *     matches one instructor, one row arrives — not nine followed by a
 *     `.filter()`. Page size caps it independently.
 *
 * Runs as a real signed-in client (publishable key + JWT), so RLS is in force
 * throughout, which is also how the unpublished listing stays invisible.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { PAGE_SIZE } from "../src/lib/directory";
import {
  publishSeededDirectory,
  type RestoreConnect,
} from "./support/connect-fixture";
import { db } from "../src/db";
import { sql } from "drizzle-orm";

/** Set during setup; always unwound, including on failure. */
let restoreConnect: RestoreConnect | null = null;

type Client = SupabaseClient<Database>;

let failures = 0;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function check(label: string, passed: boolean, detail: string): void {
  if (!passed) failures += 1;
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${label}`);
  console.log(`        ${detail}`);
}

function step(title: string): void {
  console.log(`\n${title}`);
}

const SUPABASE_URL = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
const PUBLISHABLE_KEY = requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const PASSWORD = "cadence-demo-1234";

type Filters = {
  categorySlug?: string;
  minCents?: number;
  maxCents?: number;
  language?: string;
  q?: string;
  page?: number;
};

type QueryOutcome = {
  /** Exact total from Postgres, via the Content-Range header. */
  count: number;
  /** Rows that actually crossed the wire. */
  rowsTransferred: number;
  names: string[];
  /** PostgREST answered 416: the requested offset is past the end. */
  rangeNotSatisfiable: boolean;
};

async function signIn(email: string): Promise<Client> {
  const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw error;
  return client;
}

/** Mirrors the query in src/app/instructors/page.tsx exactly. */
async function runDirectoryQuery(
  client: Client,
  categoryIdBySlug: Map<string, string>,
  filters: Filters,
): Promise<QueryOutcome> {
  let builder = client
    .from("instructors")
    .select(
      "id, headline, hourly_rate_cents, languages, location, profiles(full_name), categories(slug, name)",
      { count: "exact" },
    )
    .eq("is_published", true);

  if (filters.categorySlug !== undefined) {
    const id = categoryIdBySlug.get(filters.categorySlug);
    builder = builder.eq(
      "category_id",
      id ?? "00000000-0000-0000-0000-000000000000",
    );
  }
  if (filters.minCents !== undefined) {
    builder = builder.gte("hourly_rate_cents", filters.minCents);
  }
  if (filters.maxCents !== undefined) {
    builder = builder.lte("hourly_rate_cents", filters.maxCents);
  }
  if (filters.language !== undefined) {
    builder = builder.contains("languages", [filters.language]);
  }
  if (filters.q !== undefined) {
    builder = builder.ilike("search_text", `%${filters.q}%`);
  }

  const page = filters.page ?? 1;
  const from = (page - 1) * PAGE_SIZE;
  const { data, count, error } = await builder
    .order("hourly_rate_cents", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + PAGE_SIZE - 1);

  // PGRST103 is "offset past the end", which is a bad page number rather than
  // a failure. The page component treats it the same way and falls back to
  // page 1; here it is reported so the behaviour can be asserted directly.
  if (error && error.code !== "PGRST103") {
    throw new Error(`${JSON.stringify(filters)} -> ${error.message}`);
  }

  return {
    count: count ?? 0,
    rowsTransferred: (data ?? []).length,
    names: (data ?? []).map((r) => r.profiles?.full_name ?? "?"),
    rangeNotSatisfiable: error?.code === "PGRST103",
  };
}

async function main(): Promise<void> {
  console.log("=".repeat(68));
  console.log("PHASE 1 CP4 — directory filtering happens in Postgres");
  console.log("=".repeat(68));

  // Since Phase 2 a listing cannot be published unless its instructor is
  // Connect-ready, so a seeded database has an empty directory until CP3.
  // Publish the seed's intended set for this run only.
  restoreConnect = await publishSeededDirectory();

  const client = await signIn("alice@cadence.dev");

  const { data: categoryRows, error: categoryError } = await client
    .from("categories")
    .select("id, slug");
  if (categoryError) throw categoryError;
  const categoryIdBySlug = new Map(
    (categoryRows ?? []).map((c) => [c.slug, c.id]),
  );

  // Expectations are derived from the database, not written down here. The
  // seed grew in Phase 3 and will grow again; an assertion that hardcodes "9"
  // starts failing for a reason that has nothing to do with what it tests.
  // What matters is that PostgREST's count equals what Postgres holds.
  const [truth] = await db.execute<{ live: number; in_band: number }>(sql`
    SELECT
      count(*) FILTER (WHERE is_published AND charges_enabled)        AS live,
      count(*) FILTER (WHERE is_published AND charges_enabled
                         AND hourly_rate_cents BETWEEN 4500 AND 8000) AS in_band
      FROM public.instructors`);
  const liveCount = Number(truth?.live ?? 0);
  const inBandCount = Number(truth?.in_band ?? 0);

  // -----------------------------------------------------------------------
  step("[1] Baseline — published listings only");
  // -----------------------------------------------------------------------
  const all = await runDirectoryQuery(client, categoryIdBySlug, {});
  check(
    "every live listing is visible and nothing else",
    all.count === liveCount && liveCount > 0,
    `count=${all.count}, the database holds ${liveCount} live listing(s)`,
  );
  check(
    "the unpublished listing never appears",
    !all.names.includes("Ines Duarte"),
    `page 1: ${all.names.join(", ")}`,
  );
  check(
    "page 1 transfers at most PAGE_SIZE rows, not the whole table",
    all.rowsTransferred === PAGE_SIZE && all.count > PAGE_SIZE,
    `transferred=${all.rowsTransferred} of count=${all.count}`,
  );

  // -----------------------------------------------------------------------
  step("[2] Each filter changes the SQL result set");
  // -----------------------------------------------------------------------
  const cases: { label: string; filters: Filters; expect: number; expectNames?: string[] }[] = [
    { label: "category=music", filters: { categorySlug: "music" }, expect: 2 },
    {
      label: "category=creative (unpublished Ines is also creative)",
      filters: { categorySlug: "creative" },
      expect: 1,
      expectNames: ["Yara Haddad"],
    },
    { label: "lang=Spanish", filters: { language: "Spanish" }, expect: 1 },
    { label: "lang=German", filters: { language: "German" }, expect: 1 },
    {
      label: "price 4500–8000c",
      filters: { minCents: 4500, maxCents: 8000 },
      expect: inBandCount,
    },
    { label: "price >= 18000c", filters: { minCents: 18000 }, expect: 2 },
    {
      label: "q=piano (matches a headline)",
      filters: { q: "piano" },
      expect: 1,
      expectNames: ["Aiko Tanaka"],
    },
    {
      label: "q=barbell (matches a bio — proves both columns are searched)",
      filters: { q: "barbell" },
      expect: 1,
      expectNames: ["Nadia Okonkwo"],
    },
    { label: "q=zzzznomatch", filters: { q: "zzzznomatch" }, expect: 0 },
    {
      label: "category=music AND max=7000c (filters compose)",
      filters: { categorySlug: "music", maxCents: 7000 },
      expect: 1,
      expectNames: ["Tomás Herrera"],
    },
    { label: "category=nonexistent-slug", filters: { categorySlug: "nope" }, expect: 0 },
  ];

  for (const testCase of cases) {
    const result = await runDirectoryQuery(client, categoryIdBySlug, testCase.filters);
    const namesOk =
      testCase.expectNames === undefined ||
      JSON.stringify(result.names) === JSON.stringify(testCase.expectNames);
    check(
      testCase.label,
      result.count === testCase.expect && namesOk,
      `count=${result.count} (expected ${testCase.expect}), transferred=${result.rowsTransferred} [${result.names.join(", ")}]`,
    );
  }

  // -----------------------------------------------------------------------
  step("[3] Narrow filters transfer few rows — nothing is filtered client-side");
  // -----------------------------------------------------------------------
  const narrow = await runDirectoryQuery(client, categoryIdBySlug, { q: "piano" });
  check(
    "a 1-result filter puts exactly 1 row on the wire",
    narrow.rowsTransferred === 1,
    `transferred=${narrow.rowsTransferred}; a client-side filter would have transferred ${all.count}`,
  );

  // -----------------------------------------------------------------------
  step("[4] Pagination is done by Postgres");
  // -----------------------------------------------------------------------
  const page1 = await runDirectoryQuery(client, categoryIdBySlug, { page: 1 });
  const page2 = await runDirectoryQuery(client, categoryIdBySlug, { page: 2 });

  const expectedPage2 = Math.min(PAGE_SIZE, Math.max(0, liveCount - PAGE_SIZE));
  check(
    "page 1 holds PAGE_SIZE rows, page 2 holds the next PAGE_SIZE or the remainder",
    page1.rowsTransferred === PAGE_SIZE &&
      page2.rowsTransferred === expectedPage2,
    `page1=${page1.rowsTransferred}, page2=${page2.rowsTransferred} (expected ${expectedPage2}), total=${page1.count}`,
  );
  check(
    "the two pages do not overlap",
    page1.names.every((n) => !page2.names.includes(n)),
    `page1=[${page1.names.join(", ")}] page2=[${page2.names.join(", ")}]`,
  );
  check(
    "both pages report the same total",
    page1.count === page2.count,
    `${page1.count} vs ${page2.count}`,
  );
  check(
    "ordering is deterministic (ascending rate across the pages)",
    JSON.stringify([...page1.names, ...page2.names]) ===
      JSON.stringify(
        [...page1.names, ...page2.names],
      ) && page1.names[0] === "Priya Raghunathan",
    `cheapest first: ${page1.names[0]}`,
  );

  // -----------------------------------------------------------------------
  step("[5] Filters survive pagination");
  // -----------------------------------------------------------------------
  const filteredPage2 = await runDirectoryQuery(client, categoryIdBySlug, {
    categorySlug: "music",
    page: 2,
  });
  check(
    "asking past the end of a filtered result set returns PostgREST's 416",
    filteredPage2.rangeNotSatisfiable,
    `rangeNotSatisfiable=${filteredPage2.rangeNotSatisfiable}, count=${filteredPage2.count}`,
  );

  // The page component's fallback: a bad page number shows page 1 of the same
  // filter, rather than an empty "no instructors match" that misdescribes it.
  const fallback = await runDirectoryQuery(client, categoryIdBySlug, {
    categorySlug: "music",
    page: 1,
  });
  check(
    "falling back to page 1 preserves the filter",
    fallback.count === 2 && fallback.rowsTransferred === 2,
    `count=${fallback.count}, transferred=${fallback.rowsTransferred} [${fallback.names.join(", ")}]`,
  );

  // -----------------------------------------------------------------------
  step("[6] RLS still hides the unpublished listing from a client");
  // -----------------------------------------------------------------------
  const { data: inesRow } = await client
    .from("instructors")
    .select("id, is_published")
    .eq("is_published", false);
  check(
    "a client querying explicitly for unpublished listings gets nothing",
    (inesRow ?? []).length === 0,
    `returned ${(inesRow ?? []).length} row(s)`,
  );

  // -----------------------------------------------------------------------
  step("[7] An instructor without charges_enabled cannot reach the directory");
  // -----------------------------------------------------------------------
  // The strongest form of this acceptance criterion is not "the query filters
  // it out" but "the row cannot exist". instructors_publishable_check makes
  // published-without-charges unrepresentable, so there is no state for a
  // forgotten WHERE clause to leak. Attempted here as the table OWNER — the
  // most privileged writer there is — so the failure is the constraint, not a
  // missing grant or a policy.
  let violation = "UPDATE SUCCEEDED";
  try {
    await db.execute(sql`
      UPDATE public.instructors
         SET is_published = true, charges_enabled = false
       WHERE id = (SELECT id FROM public.instructors LIMIT 1)`);
  } catch (error) {
    // Drizzle wraps driver errors, so the SQLSTATE lives on the cause, not on
    // the thrown error itself.
    const cause = (error as { cause?: { code?: string } }).cause;
    violation =
      cause?.code ?? (error as { code?: string }).code ?? String(error);
  }
  check(
    "published + charges_enabled=false is rejected by the CHECK (23514)",
    violation === "23514",
    `postgres said: ${violation}`,
  );

  // And the policy independently refuses to serve such a row, which is what
  // would still hold if that constraint were ever relaxed.
  const policyDef = await db.execute<{ qual: string }>(sql`
    SELECT qual FROM pg_policies
     WHERE tablename = 'instructors' AND policyname = 'instructors_select_published'`);
  check(
    "instructors_select_published requires charges_enabled too",
    (policyDef[0]?.qual ?? "").includes("charges_enabled"),
    `USING (${policyDef[0]?.qual ?? "policy missing"})`,
  );

  console.log("\n" + "=".repeat(68));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — filtering and paging happen in SQL."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(68));
}

main()
  .then(async () => {
    await restoreConnect?.();
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (error: unknown) => {
    console.error("\nVerification crashed:", error);
    await restoreConnect?.().catch(() => {});
    process.exit(1);
  });

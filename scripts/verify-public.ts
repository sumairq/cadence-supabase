/**
 * Phase 3 — prove the anonymous read surface is exactly as wide as the
 * marketing page needs and not one column wider.
 *
 * Run: pnpm verify:public
 *
 * Migration 0019 is the first time in this codebase that `anon` may read
 * anything at all. Everything before it assumed the answer was "nothing", so
 * this script exists to pin down the new answer:
 *
 *   - a logged-out visitor sees live listings only: published AND
 *     charges_enabled, never a draft;
 *   - the columns anon was not granted are refused outright, so a future
 *     `select("*")` fails loudly instead of leaking stripe_account_id;
 *   - only open, future slots are visible — never a held or booked one, and
 *     never anybody's booking;
 *   - anon still cannot write, and still cannot call book_slot();
 *   - the category aggregates are the same numbers for a logged-out visitor
 *     and a signed-in client, which is what makes the marketing page and the
 *     directory agree.
 *
 * Runs entirely through PostgREST with the publishable key and no session, so
 * it exercises the same path a browser would.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
import type { Database } from "../src/lib/supabase/database.types";
import { db } from "../src/db";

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

/** Postgres: insufficient_privilege. What a missing column GRANT looks like. */
const INSUFFICIENT_PRIVILEGE = "42501";

function anonClient(): Client {
  return createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function signIn(email: string): Promise<Client> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw error;
  return client;
}

async function main(): Promise<void> {
  console.log("=".repeat(68));
  console.log("Phase 3 — the anonymous read surface");
  console.log("=".repeat(68));

  const anon = anonClient();

  // Ground truth, straight from the database as the owner.
  const [truth] = await db.execute<{
    live: number;
    draft: number;
    open_future: number;
    not_open_or_past: number;
  }>(sql`
    SELECT
      (SELECT count(*) FROM public.instructors
        WHERE is_published AND charges_enabled)                       AS live,
      (SELECT count(*) FROM public.instructors
        WHERE NOT (is_published AND charges_enabled))                 AS draft,
      (SELECT count(*) FROM public.availability_slots s
         JOIN public.instructors i ON i.id = s.instructor_id
        WHERE s.status = 'open' AND s.starts_at > now()
          AND i.is_published AND i.charges_enabled)                   AS open_future,
      (SELECT count(*) FROM public.availability_slots
        WHERE status <> 'open' OR starts_at <= now())                 AS not_open_or_past
  `);
  if (!truth) throw new Error("Could not read ground truth from the database.");

  // -------------------------------------------------------------------
  step("1. Listings — live only, never a draft");
  // -------------------------------------------------------------------
  const listings = await anon
    .from("instructors")
    .select("id, headline, is_published, charges_enabled", { count: "exact" });

  check(
    "anon reads every live listing",
    listings.count === Number(truth.live) && Number(truth.live) > 0,
    `anon saw ${listings.count}, the database holds ${truth.live} live`,
  );
  check(
    "anon sees no unpublished or unchargeable listing",
    (listings.data ?? []).every((r) => r.is_published && r.charges_enabled),
    `${truth.draft} such listing(s) exist and none came back`,
  );

  // -------------------------------------------------------------------
  step("2. Columns — the grant is the boundary, not the query");
  // -------------------------------------------------------------------
  const secret = await anon.from("instructors").select("id, stripe_account_id");
  check(
    "asking for stripe_account_id is refused",
    secret.error?.code === INSUFFICIENT_PRIVILEGE,
    `postgrest said: ${secret.error?.code ?? "no error"} ${secret.error?.message ?? ""}`.trim(),
  );

  const star = await anon.from("instructors").select("*");
  check(
    'select("*") is refused rather than over-serving',
    star.error?.code === INSUFFICIENT_PRIVILEGE,
    `postgrest said: ${star.error?.code ?? "no error — it returned rows"}`,
  );

  const role = await anon.from("profiles").select("id, role");
  check(
    "asking for profiles.role is refused",
    role.error?.code === INSUFFICIENT_PRIVILEGE,
    `postgrest said: ${role.error?.code ?? "no error"}`,
  );

  const held = await anon.from("availability_slots").select("id, held_until");
  check(
    "asking for held_until is refused",
    held.error?.code === INSUFFICIENT_PRIVILEGE,
    `postgrest said: ${held.error?.code ?? "no error"}`,
  );

  // -------------------------------------------------------------------
  step("3. Names — only the people who front a live listing");
  // -------------------------------------------------------------------
  const names = await anon
    .from("profiles")
    .select("id, full_name", { count: "exact" });
  check(
    "anon reads exactly the live instructors' names",
    names.count === Number(truth.live),
    `anon saw ${names.count} profile(s); ${truth.live} live listing(s) exist`,
  );

  const [draftProfile] = await db.execute<{ id: string; full_name: string }>(sql`
    SELECT p.id, p.full_name
      FROM public.profiles p
      JOIN public.instructors i ON i.profile_id = p.id
     WHERE NOT (i.is_published AND i.charges_enabled)
     LIMIT 1`);
  if (draftProfile) {
    const hidden = await anon
      .from("profiles")
      .select("id")
      .eq("id", draftProfile.id);
    check(
      "the draft instructor's own name stays hidden",
      (hidden.data ?? []).length === 0,
      `${draftProfile.full_name} returned ${(hidden.data ?? []).length} row(s)`,
    );
  }

  // -------------------------------------------------------------------
  step("4. Availability — open and in the future, nothing else");
  // -------------------------------------------------------------------
  const slots = await anon
    .from("availability_slots")
    .select("id, starts_at, status", { count: "exact" });

  check(
    "anon reads every open future slot on a live listing",
    slots.count === Number(truth.open_future) && Number(truth.open_future) > 0,
    `anon saw ${slots.count}, the database holds ${truth.open_future}`,
  );
  const now = Date.now();
  check(
    "no slot in the past and none that is held or booked",
    (slots.data ?? []).every(
      (s) => s.status === "open" && new Date(s.starts_at).getTime() > now,
    ),
    `${truth.not_open_or_past} such slot(s) exist and none came back`,
  );

  const bookingRows = await anon.from("bookings").select("id");
  check(
    "bookings are unreadable",
    bookingRows.error !== null || (bookingRows.data ?? []).length === 0,
    `postgrest said: ${bookingRows.error?.code ?? `no error, ${(bookingRows.data ?? []).length} row(s)`}`,
  );

  // -------------------------------------------------------------------
  step("5. Still read-only, still cannot book");
  // -------------------------------------------------------------------
  const someSlot = (slots.data ?? [])[0];
  if (someSlot) {
    const insert = await anon
      .from("bookings")
      .insert({ slot_id: someSlot.id, client_id: someSlot.id });
    check(
      "anon cannot insert a booking",
      insert.error !== null,
      `postgrest said: ${insert.error?.code ?? "no error — it inserted"}`,
    );

    const rpc = await anon.rpc("book_slot", { p_slot_id: someSlot.id });
    check(
      "anon cannot call book_slot()",
      rpc.error !== null,
      `postgrest said: ${rpc.error?.code ?? "no error — it ran"} ${rpc.error?.message ?? ""}`.trim(),
    );
  }

  const publish = await anon
    .from("instructors")
    .update({ headline: "hijacked" })
    .neq("id", "00000000-0000-0000-0000-000000000000");
  check(
    "anon cannot update a listing",
    publish.error !== null,
    `postgrest said: ${publish.error?.code ?? "no error — it wrote"}`,
  );

  // -------------------------------------------------------------------
  step("6. Aggregates agree with the signed-in view");
  // -------------------------------------------------------------------
  const anonCounts = await anon.rpc("public_category_counts");
  check(
    "public_category_counts() is callable by anon",
    anonCounts.error === null,
    anonCounts.error?.message ?? `${(anonCounts.data ?? []).length} categor(ies)`,
  );

  const client = await signIn("client@cadence.dev");
  const clientCounts = await client.rpc("public_category_counts");
  check(
    "a signed-in client gets identical numbers",
    JSON.stringify(anonCounts.data) === JSON.stringify(clientCounts.data),
    `anon: ${JSON.stringify(anonCounts.data)}\n        client: ${JSON.stringify(clientCounts.data)}`,
  );

  const summed = (anonCounts.data ?? []).reduce(
    (total, row) => total + Number(row.instructor_count),
    0,
  );
  check(
    "the counts add up to the live directory",
    summed === Number(truth.live),
    `categories sum to ${summed}, ${truth.live} live listing(s) exist`,
  );

  const openSummed = (anonCounts.data ?? []).reduce(
    (total, row) => total + Number(row.open_slot_count),
    0,
  );
  check(
    "the availability counts add up to the open slots",
    openSummed === Number(truth.open_future),
    `categories sum to ${openSummed}, ${truth.open_future} open future slot(s) exist`,
  );

  console.log("\n" + "=".repeat(68));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — anon reads the shopfront and nothing else."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(68));
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((error: unknown) => {
    console.error("\nVerification crashed:", error);
    process.exit(1);
  });

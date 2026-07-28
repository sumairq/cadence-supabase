/**
 * Checkpoint 5 — prove double-booking is impossible AT THE DATABASE LAYER.
 *
 * Run: pnpm verify:race
 *
 * What this proves, in order:
 *   1. Two real users, each with their OWN authenticated session (publishable
 *      key + JWT), race for the same slot concurrently.
 *   2. Exactly one wins. The loser is rejected by the UNIQUE(slot_id)
 *      constraint surfaced as 'already_taken' — not by app logic.
 *   3. The winning transaction did BOTH halves: booking row + slot flipped.
 *   4. A raw INSERT that bypasses book_slot() entirely still fails, with
 *      Postgres error 23505 (unique_violation). This is the load-bearing
 *      proof: the guarantee lives in the schema, not in our code.
 *   5. RLS isolation: neither user can read the other's booking.
 *
 * The service role is used ONLY to provision test users and to inspect final
 * state — never on the booking path.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { db } from "../src/db";
import { availabilitySlots, bookings } from "../src/db/schema";
import type { Database } from "../src/lib/supabase/database.types";

type Client = SupabaseClient<Database>;

const PASSWORD = "cadence-demo-1234";
const USERS = [
  { email: "alice@cadence.dev", fullName: "Alice Alpha" },
  { email: "bob@cadence.dev", fullName: "Bob Beta" },
] as const;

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

const admin = createClient<Database>(
  SUPABASE_URL,
  requireEnv("SUPABASE_SECRET_KEY"),
  { auth: { autoRefreshToken: false, persistSession: false } },
);

/** Creates the user if absent. email_confirm skips the confirmation email. */
async function ensureUser(email: string, fullName: string): Promise<string> {
  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) throw listError;

  const existing = list.users.find((u) => u.email === email);
  if (existing) return existing.id;

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw error;
  if (!data.user) throw new Error(`createUser returned no user for ${email}`);
  return data.user.id;
}

/** A client carrying this user's real session — RLS applies to everything it does. */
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

async function main(): Promise<void> {
  console.log("=".repeat(68));
  console.log("CHECKPOINT 5 — double-booking rejected at the database layer");
  console.log("=".repeat(68));

  // ---------------------------------------------------------------------
  step("[1] Provision two client users and reset slot state");
  // ---------------------------------------------------------------------
  const [aliceId, bobId] = await Promise.all([
    ensureUser(USERS[0].email, USERS[0].fullName),
    ensureUser(USERS[1].email, USERS[1].fullName),
  ]);
  console.log(`  alice = ${aliceId}`);
  console.log(`  bob   = ${bobId}`);

  await db.delete(bookings);
  await db.update(availabilitySlots).set({ status: "open" });

  const [target] = await db
    .select()
    .from(availabilitySlots)
    .orderBy(availabilitySlots.startsAt)
    .limit(1);
  if (!target) throw new Error("No slots found. Run `pnpm db:seed` first.");
  console.log(`  contested slot = ${target.id} (${target.startsAt.toISOString()})`);

  const [alice, bob] = await Promise.all([
    signIn(USERS[0].email),
    signIn(USERS[1].email),
  ]);
  console.log("  both signed in with their own JWTs (publishable key, not service role)");

  // ---------------------------------------------------------------------
  step("[2] Both users call book_slot() on the SAME slot, concurrently");
  // ---------------------------------------------------------------------
  const [aliceRes, bobRes] = await Promise.all([
    alice.rpc("book_slot", { p_slot_id: target.id }),
    bob.rpc("book_slot", { p_slot_id: target.id }),
  ]);

  const aliceOutcome = aliceRes.error ? `ERROR ${aliceRes.error.code}` : aliceRes.data;
  const bobOutcome = bobRes.error ? `ERROR ${bobRes.error.code}` : bobRes.data;
  console.log(`  alice → ${aliceOutcome}`);
  console.log(`  bob   → ${bobOutcome}`);

  const outcomes = [aliceOutcome, bobOutcome].sort();
  check(
    "exactly one winner, one rejected",
    outcomes[0] === "already_taken" && outcomes[1] === "ok",
    `outcomes were [${outcomes.join(", ")}] — expected [already_taken, ok]`,
  );

  const winnerId = aliceOutcome === "ok" ? aliceId : bobId;
  const loser = aliceOutcome === "ok" ? bob : alice;
  const loserId = aliceOutcome === "ok" ? bobId : aliceId;

  // ---------------------------------------------------------------------
  step("[3] Database state: one booking, slot flipped, single transaction");
  // ---------------------------------------------------------------------
  const rows = await db
    .select()
    .from(bookings)
    .where(eq(bookings.slotId, target.id));
  check(
    "exactly one booking row exists for the contested slot",
    rows.length === 1,
    `found ${rows.length} row(s)`,
  );
  check(
    "the booking belongs to the winner",
    rows[0]?.clientId === winnerId,
    `client_id=${rows[0]?.clientId ?? "none"} winner=${winnerId}`,
  );

  const [slotAfter] = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.id, target.id));
  check(
    "slot status flipped to 'booked' in the same transaction",
    slotAfter?.status === "booked",
    `status=${slotAfter?.status ?? "missing"}`,
  );

  // ---------------------------------------------------------------------
  step("[4] Bypass book_slot() entirely — raw INSERT must still be rejected");
  // ---------------------------------------------------------------------
  const { error: rawError } = await loser.from("bookings").insert({
    slot_id: target.id,
    client_id: loserId,
  });

  check(
    "raw INSERT rejected by Postgres UNIQUE constraint (SQLSTATE 23505)",
    rawError?.code === "23505",
    rawError
      ? `code=${rawError.code} message="${rawError.message}"`
      : "INSERT SUCCEEDED — the constraint is not doing its job",
  );

  // ---------------------------------------------------------------------
  step("[5] RLS isolation — the loser cannot read the winner's booking");
  // ---------------------------------------------------------------------
  const { data: loserView, error: loserViewError } = await loser
    .from("bookings")
    .select("id, slot_id, client_id");
  check(
    "loser's session sees zero bookings (RLS: auth.uid() = client_id)",
    !loserViewError && (loserView?.length ?? -1) === 0,
    loserViewError
      ? `query errored: ${loserViewError.message}`
      : `returned ${loserView?.length ?? 0} row(s); admin sees ${rows.length}`,
  );

  const winner = aliceOutcome === "ok" ? alice : bob;
  const { data: winnerView } = await winner
    .from("bookings")
    .select("id, slot_id, client_id");
  check(
    "winner's session sees exactly their own booking",
    winnerView?.length === 1 && winnerView[0]?.client_id === winnerId,
    `returned ${winnerView?.length ?? 0} row(s)`,
  );

  // ---------------------------------------------------------------------
  step("[6] RLS: booked slots are hidden by policy, not by the query");
  // ---------------------------------------------------------------------
  const { data: openSlots } = await loser
    .from("availability_slots")
    .select("id, status");
  const contestedVisible = (openSlots ?? []).some((s) => s.id === target.id);
  check(
    "contested slot no longer visible to users (policy: status = 'open')",
    !contestedVisible,
    `user sees ${openSlots?.length ?? 0} slot(s); contested slot present = ${contestedVisible}`,
  );

  // ---------------------------------------------------------------------
  console.log("\n" + "=".repeat(68));
  if (failures === 0) {
    console.log("RESULT: all checks passed — double-booking is impossible.");
  } else {
    console.log(`RESULT: ${failures} check(s) FAILED.`);
  }
  console.log("=".repeat(68));
  console.log(`\nDemo accounts (password: ${PASSWORD}):`);
  for (const u of USERS) console.log(`  ${u.email}`);
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((error: unknown) => {
    console.error("\nVerification crashed:", error);
    process.exit(1);
  });

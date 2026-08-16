/**
 * P3b — demo durability.
 *
 * Proves the deployed demo heals itself: that availability is always in the
 * future, that the top-up job is genuinely idempotent rather than merely
 * appearing so on a quiet minute, that the reset job releases what visitors
 * consume without touching anything real, and that the demo guard refuses
 * destructive admin work from the server side.
 *
 * Everything here reads and writes through Drizzle as the `postgres` role.
 * That is the same standing the scheduler runs with, which is the point: these
 * functions are granted to nobody, so the only honest way to test them is as
 * the owner. Where a claim is about what an API role can do, the test says so
 * and uses a Supabase client instead.
 */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { availabilitySlots, instructors, profiles } from "../src/db/schema";

const DATABASE_URL = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("Neither DIRECT_URL nor DATABASE_URL is set");

const sql = postgres(DATABASE_URL, { prepare: false });
const db = drizzle(sql);

let failures = 0;

function check(label: string, passed: boolean, detail: string): void {
  if (!passed) failures += 1;
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${label}`);
  console.log(`        ${detail}`);
}

async function scalar<T>(query: postgres.PendingQuery<postgres.Row[]>): Promise<T> {
  const [row] = await query;
  return Object.values(row)[0] as T;
}

async function main(): Promise<void> {
  console.log("\nP3b — demo durability\n");

  // -------------------------------------------------------------------------
  console.log("[1] The scheduled jobs exist and are registered with pg_cron");
  // -------------------------------------------------------------------------
  const jobs = await sql<{ jobname: string; schedule: string; active: boolean }[]>`
    SELECT jobname, schedule, active FROM cron.job ORDER BY jobname`;
  const byName = new Map(jobs.map((j) => [j.jobname, j]));

  for (const name of [
    "cadence-release-expired-holds",
    "cadence-topup-demo-slots",
    "cadence-reset-demo-state",
  ]) {
    const job = byName.get(name);
    check(
      `${name} is scheduled and active`,
      job !== undefined && job.active,
      job ? `schedule="${job.schedule}" active=${job.active}` : "job not found",
    );
  }

  // -------------------------------------------------------------------------
  console.log("\n[2] Seeded availability is always in the future");
  // -------------------------------------------------------------------------
  await sql`SELECT public.topup_demo_slots()`;

  const strandedPast = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n
      FROM public.availability_slots s
     WHERE s.status = 'open'
       AND s.starts_at <= now()
       AND public.is_demo_instructor(s.instructor_id)
       AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.slot_id = s.id)`;
  check(
    "no bookable demo slot lies in the past",
    strandedPast[0].n === 0,
    `${strandedPast[0].n} open, unbooked demo slot(s) with starts_at <= now()`,
  );

  // The prune must not take history with it. Plant a past slot that carries a
  // booking, run the job, and require it to survive — asserting the guard
  // rather than reporting a count that happens to be zero today.
  const [guardVictim] = await sql<{ id: string }[]>`
    SELECT s.id FROM public.availability_slots s
     WHERE s.starts_at > now() AND s.status = 'open'
       AND public.is_demo_instructor(s.instructor_id)
       AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.slot_id = s.id)
     ORDER BY s.starts_at DESC LIMIT 1`;
  const [demoClient] = await sql<{ id: string }[]>`
    SELECT p.id FROM public.profiles p JOIN auth.users u ON u.id = p.id
     WHERE u.email = 'client@cadence.dev' LIMIT 1`;

  await sql`UPDATE public.availability_slots
               SET starts_at = now() - interval '2 days',
                   ends_at   = now() - interval '2 days' + interval '1 hour'
             WHERE id = ${guardVictim.id}`;
  await sql`INSERT INTO public.bookings (slot_id, client_id, payment_status, amount_cents)
            VALUES (${guardVictim.id}, ${demoClient.id}, 'paid', 1234)`;

  await sql`SELECT public.topup_demo_slots()`;
  const [survived] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM public.availability_slots WHERE id = ${guardVictim.id}`;
  check(
    "a past slot carrying booking history survives the prune",
    survived.n === 1,
    survived.n === 1
      ? "the booked past slot was kept; pruning cannot cascade payment history away"
      : "THE SLOT WAS DELETED — the prune would take bookings with it",
  );

  // Put it back the way it was found.
  await sql`DELETE FROM public.bookings WHERE slot_id = ${guardVictim.id}`;
  await sql`DELETE FROM public.availability_slots WHERE id = ${guardVictim.id}`;

  const horizon = await sql<{ days: number }[]>`
    SELECT COALESCE(EXTRACT(DAY FROM max(starts_at) - now()), 0)::int AS days
      FROM public.availability_slots
     WHERE status = 'open'`;
  check(
    "the open horizon reaches at least a week out",
    horizon[0].days >= 7,
    `furthest open slot is ${horizon[0].days} day(s) away`,
  );

  // -------------------------------------------------------------------------
  console.log("\n[3] topup_demo_slots() is idempotent");
  // -------------------------------------------------------------------------
  const firstRun = await scalar<number>(sql`SELECT public.topup_demo_slots()`);
  const secondRun = await scalar<number>(sql`SELECT public.topup_demo_slots()`);
  check(
    "a second consecutive run creates nothing",
    secondRun === 0,
    `first run created ${firstRun}, second created ${secondRun}`,
  );

  // The stronger claim: delete a future slot, and exactly one comes back.
  const [victim] = await sql<{ id: string; instructor_id: string; starts_at: Date }[]>`
    SELECT s.id, s.instructor_id, s.starts_at
      FROM public.availability_slots s
     WHERE s.status = 'open' AND s.starts_at > now() + interval '2 days'
       AND public.is_demo_instructor(s.instructor_id)
       AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.slot_id = s.id)
     ORDER BY s.starts_at LIMIT 1`;

  if (victim) {
    await db.delete(availabilitySlots).where(eq(availabilitySlots.id, victim.id));
    const replaced = await scalar<number>(sql`SELECT public.topup_demo_slots()`);
    const [restored] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM public.availability_slots
       WHERE instructor_id = ${victim.instructor_id} AND starts_at = ${victim.starts_at}`;
    check(
      "a removed future slot is regenerated exactly once",
      replaced === 1 && restored.n === 1,
      `top-up created ${replaced} slot(s); the gap now holds ${restored.n} row(s)`,
    );
  } else {
    check("a removed future slot is regenerated", false, "no eligible slot to test with");
  }

  // -------------------------------------------------------------------------
  console.log("\n[4] reset_demo_state() releases only what it should");
  // -------------------------------------------------------------------------
  const beforeReset = await scalar<number>(sql`SELECT count(*)::int FROM bookings`);
  const released = await scalar<number>(sql`SELECT public.reset_demo_state()`);
  const releasedAgain = await scalar<number>(sql`SELECT public.reset_demo_state()`);
  const afterReset = await scalar<number>(sql`SELECT count(*)::int FROM bookings`);

  check(
    "a second consecutive run releases nothing",
    releasedAgain === 0,
    `first run released ${released}, second released ${releasedAgain}`,
  );
  check(
    "only the released bookings were removed",
    beforeReset - afterReset === released,
    `bookings went ${beforeReset} -> ${afterReset} after releasing ${released}`,
  );

  // A booking made moments ago must outlive a reset, or a visitor watching the
  // confirmation page would see it vanish underneath them.
  const [freshSlot] = await sql<{ id: string }[]>`
    SELECT s.id FROM public.availability_slots s
     WHERE s.starts_at > now() AND s.status = 'open'
       AND public.is_demo_instructor(s.instructor_id)
       AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.slot_id = s.id)
     ORDER BY s.starts_at DESC LIMIT 1`;
  const [fresh] = await sql<{ id: string }[]>`
    INSERT INTO public.bookings (slot_id, client_id, payment_status, amount_cents)
    VALUES (${freshSlot.id}, ${demoClient.id}, 'paid', 4321) RETURNING id`;

  await sql`SELECT public.reset_demo_state()`;
  const [stillThere] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM public.bookings WHERE id = ${fresh.id}`;
  check(
    "a booking inside the grace period survives a reset",
    stillThere.n === 1,
    stillThere.n === 1
      ? "a booking made seconds ago was not swept"
      : "A FRESH BOOKING WAS DELETED — the grace period is not being honoured",
  );

  await sql`DELETE FROM public.bookings WHERE id = ${fresh.id}`;

  const roles = await sql<{ email: string; role: string }[]>`
    SELECT u.email, p.role::text AS role
      FROM public.profiles p JOIN auth.users u ON u.id = p.id
     WHERE u.email IN ('admin@cadence.dev','client@cadence.dev')`;
  const roleFor = (email: string) => roles.find((r) => r.email === email)?.role;
  check(
    "the demo admin and client keep their roles",
    roleFor("admin@cadence.dev") === "admin" &&
      roleFor("client@cadence.dev") === "client",
    `admin=${roleFor("admin@cadence.dev")} client=${roleFor("client@cadence.dev")}`,
  );

  // -------------------------------------------------------------------------
  console.log("\n[5] The jobs are reachable by nobody but the scheduler");
  // -------------------------------------------------------------------------
  for (const fn of ["topup_demo_slots", "reset_demo_state", "is_demo_instructor"]) {
    const grants = await sql<{ grantee: string }[]>`
      SELECT grantee FROM information_schema.role_routine_grants
       WHERE routine_name = ${fn} AND grantee IN ('anon','authenticated','service_role','PUBLIC')`;
    check(
      `${fn}() is granted to no API role`,
      grants.length === 0,
      grants.length === 0
        ? "no grant to anon, authenticated, service_role or PUBLIC"
        : `granted to ${grants.map((g) => g.grantee).join(", ")}`,
    );
  }

  // -------------------------------------------------------------------------
  console.log("\n[6] Every live listing can actually take payment");
  // -------------------------------------------------------------------------
  const live = await db
    .select({
      id: instructors.id,
      name: profiles.fullName,
      account: instructors.stripeAccountId,
      charges: instructors.chargesEnabled,
    })
    .from(instructors)
    .innerJoin(profiles, eq(profiles.id, instructors.profileId))
    .where(eq(instructors.isPublished, true));

  const placeholders = live.filter((i) => i.account?.startsWith("acct_seed_"));
  check(
    "no published instructor is on a placeholder Stripe account",
    placeholders.length === 0,
    placeholders.length === 0
      ? `all ${live.length} live listing(s) hold a real acct_ id`
      : `${placeholders.map((p) => p.name).join(", ")} still on acct_seed_`,
  );
  check(
    "every published instructor has charges_enabled",
    live.every((i) => i.charges),
    `${live.filter((i) => i.charges).length} of ${live.length} live listing(s) chargeable`,
  );

  // -------------------------------------------------------------------------
  console.log("\n[7] Demo mode gates display, never authorization");
  // -------------------------------------------------------------------------
  // The flag is NEXT_PUBLIC_, so it is readable in the browser by design. What
  // must never be true is that turning it OFF grants anything — the guard is a
  // refusal layered on is_admin(), not a replacement for it.
  const fs = await import("node:fs");

  /**
   * Located rather than hardcoded.
   *
   * The previous version opened a literal "src/app/dashboard/admin/actions.ts"
   * and died with ENOENT the moment the dashboards moved into the (app) route
   * group. A path that a legitimate refactor can invalidate is not much of an
   * assertion — searching for the file means this keeps testing the thing it
   * was written to test, and still fails loudly if it genuinely disappears.
   */
  function findFile(name: string, root = "src/app"): string {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const full = `${root}/${entry.name}`;
      if (entry.isDirectory()) {
        const hit = findFile(name, full);
        if (hit) return hit;
      } else if (full.endsWith(name)) {
        return full;
      }
    }
    return "";
  }

  const actionsPath = findFile("dashboard/admin/actions.ts");
  const pagePath = findFile("dashboard/admin/page.tsx");
  check(
    "the admin action module can be located",
    actionsPath !== "" && pagePath !== "",
    actionsPath ? `found at ${actionsPath}` : "admin/actions.ts not found under src/app",
  );

  const source = actionsPath ? fs.readFileSync(actionsPath, "utf8") : "";
  const page = pagePath ? fs.readFileSync(pagePath, "utf8") : "";

  const guards = (source.match(/if \(demoMode\(\)\) return/g) ?? []).length;
  check(
    "both admin mutations consult demoMode() before acting",
    guards === 2,
    `${guards} server-side guard(s) found in ${actionsPath || "admin/actions.ts"}`,
  );
  check(
    "the demo guard never replaces the is_admin() check",
    source.includes('supabase.rpc("is_admin")'),
    source.includes('supabase.rpc("is_admin")')
      ? "is_admin() is still consulted on the refund path"
      : "is_admin() no longer appears — the flag has become the only gate",
  );

  // The disabled button is an affordance, not a guard. It must exist so the
  // demo does not read as broken, and it must never be the only thing there.
  const affordances = (page.match(/unavailableReason=\{demoDisabled\}/g) ?? []).length;
  check(
    "both destructive controls are visibly disabled in demo mode",
    affordances === 2 && page.includes("demoMode() ? DEMO_REFUSAL : null"),
    `${affordances} control(s) carry unavailableReason, resolved server-side from demoMode()`,
  );

  // -------------------------------------------------------------------------
  console.log(
    failures === 0
      ? "\nRESULT: all checks passed — the demo restores itself.\n"
      : `\nRESULT: ${failures} check(s) FAILED.\n`,
  );

  await sql.end();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  await sql.end();
  process.exit(1);
});

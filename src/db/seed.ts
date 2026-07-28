/**
 * Phase 0 seed: one instructor with a handful of open slots.
 *
 * Uses the SECRET key (admin) and the pooled Postgres connection, both of
 * which bypass RLS. That is fine here — this is trusted setup, NOT the booking
 * path. Nothing in `src/app` may import this file.
 *
 * Run: pnpm db:seed   (idempotent — safe to re-run to reset the demo)
 */
import { createClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { db } from "./index";
import { profiles, instructors, availabilitySlots } from "./schema";

const INSTRUCTOR = {
  email: "instructor@cadence.dev",
  password: "cadence-demo-1234",
  fullName: "Dr. Maya Chen",
  headline: "Systems design & distributed databases",
  bio: "Fifteen years building high-throughput booking systems. Sessions focus on schema design, concurrency, and the failure modes people hit in production.",
} as const;

const SLOT_COUNT = 5;
const SLOT_MINUTES = 60;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

/** Five one-hour slots, one per day starting tomorrow at 15:00 UTC. */
function buildSlots(): { startsAt: Date; endsAt: Date }[] {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + 1);
  base.setUTCHours(15, 0, 0, 0);

  return Array.from({ length: SLOT_COUNT }, (_, i) => {
    const startsAt = new Date(base);
    startsAt.setUTCDate(base.getUTCDate() + i);
    const endsAt = new Date(startsAt.getTime() + SLOT_MINUTES * 60_000);
    return { startsAt, endsAt };
  });
}

async function findOrCreateInstructorUser(): Promise<string> {
  const admin = createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SECRET_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) throw listError;

  const existing = list.users.find((u) => u.email === INSTRUCTOR.email);
  if (existing) {
    console.log(`  auth user already exists (${INSTRUCTOR.email})`);
    return existing.id;
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: INSTRUCTOR.email,
    password: INSTRUCTOR.password,
    email_confirm: true,
    user_metadata: { full_name: INSTRUCTOR.fullName },
  });
  if (error) throw error;
  if (!data.user) throw new Error("createUser returned no user");

  console.log(`  created auth user (${INSTRUCTOR.email})`);
  return data.user.id;
}

async function main(): Promise<void> {
  console.log("Seeding Cadence Phase 0...");

  // 1. Auth user. The on_auth_user_created trigger creates the profile row.
  const userId = await findOrCreateInstructorUser();

  // 2. Confirm the trigger fired, then promote the profile to 'instructor'.
  const [profile] = await db
    .update(profiles)
    .set({ role: "instructor", fullName: INSTRUCTOR.fullName })
    .where(eq(profiles.id, userId))
    .returning();

  if (!profile) {
    throw new Error(
      `No profile for ${userId}. The on_auth_user_created trigger did not fire.`,
    );
  }
  console.log(`  profile ${profile.id} → role=${profile.role}`);

  // 3. Instructor record (one per profile).
  const existingInstructor = await db
    .select()
    .from(instructors)
    .where(eq(instructors.profileId, userId));

  const instructor =
    existingInstructor[0] ??
    (
      await db
        .insert(instructors)
        .values({
          profileId: userId,
          headline: INSTRUCTOR.headline,
          bio: INSTRUCTOR.bio,
        })
        .returning()
    )[0];

  if (!instructor) throw new Error("Failed to create instructor row");
  console.log(`  instructor ${instructor.id}`);

  // 4. Reset slots so re-running gives a clean demo (cascades to bookings).
  const cleared = await db
    .delete(availabilitySlots)
    .where(eq(availabilitySlots.instructorId, instructor.id))
    .returning();
  if (cleared.length > 0) console.log(`  cleared ${cleared.length} old slot(s)`);

  const inserted = await db
    .insert(availabilitySlots)
    .values(
      buildSlots().map(({ startsAt, endsAt }) => ({
        instructorId: instructor.id,
        startsAt,
        endsAt,
      })),
    )
    .returning();

  console.log(`  inserted ${inserted.length} open slots:`);
  for (const slot of inserted) {
    console.log(`    ${slot.startsAt.toISOString()}  [${slot.status}]`);
  }

  console.log("\nDone.");
  console.log(`  Instructor page: /instructors/${instructor.id}`);
  console.log(`  Login: ${INSTRUCTOR.email} / ${INSTRUCTOR.password}`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error("\nSeed failed:", error);
    process.exit(1);
  });

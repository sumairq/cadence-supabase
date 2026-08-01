/**
 * Seed: a published instructor directory with enough variety that every filter
 * and pagination itself actually do something.
 *
 * Uses the SECRET key (admin) and the pooled Postgres connection, both of which
 * bypass RLS — and, being the table owner, the column grants too. That is how
 * this script can set `is_published` and `role` at all, neither of which any
 * `authenticated` user may write. It is trusted setup, NOT the booking path.
 * Nothing in `src/app` may import this file.
 *
 * Run: pnpm db:seed   (idempotent — safe to re-run to reset the demo)
 */
import { createClient } from "@supabase/supabase-js";
import { eq, inArray } from "drizzle-orm";
import { db } from "./index";
import { profiles, instructors, availabilitySlots, categories } from "./schema";

const PASSWORD = "cadence-demo-1234";

type SeedInstructor = {
  email: string;
  fullName: string;
  headline: string;
  bio: string;
  categorySlug: string;
  hourlyRateCents: number;
  languages: string[];
  location: string;
  /** Unpublished listings exercise the "invisible to clients" policy. */
  published?: boolean;
};

/**
 * Rates, languages and categories are spread deliberately: the price filter
 * needs values on both sides of a boundary, the language filter needs
 * overlapping multi-language rows, and two share a category so the category
 * filter narrows rather than isolating.
 */
const INSTRUCTORS: readonly SeedInstructor[] = [
  {
    email: "instructor@cadence.dev",
    fullName: "Dr. Maya Chen",
    headline: "Systems design & distributed databases",
    bio: "Fifteen years building high-throughput booking systems. Sessions focus on schema design, concurrency, and the failure modes people hit in production.",
    categorySlug: "technology",
    hourlyRateCents: 18000,
    languages: ["English", "Mandarin"],
    location: "Singapore",
  },
  {
    email: "tomas@cadence.dev",
    fullName: "Tomás Herrera",
    headline: "Classical guitar and music theory",
    bio: "Conservatory-trained guitarist. We work through fingerstyle technique, sight reading, and the theory that makes improvisation feel obvious.",
    categorySlug: "music",
    hourlyRateCents: 6500,
    languages: ["Spanish", "English"],
    location: "Seville",
  },
  {
    email: "aiko@cadence.dev",
    fullName: "Aiko Tanaka",
    headline: "Piano for adult returners",
    bio: "Gentle, structured piano lessons for adults picking the instrument back up. Repertoire chosen around what you actually want to play.",
    categorySlug: "music",
    hourlyRateCents: 9000,
    languages: ["Japanese", "English"],
    location: "Kyoto",
  },
  {
    email: "priya@cadence.dev",
    fullName: "Priya Raghunathan",
    headline: "Conversational Hindi and Tamil",
    bio: "Language coaching built entirely around speaking. No textbooks — we talk from the first session and fix grammar as it comes up.",
    categorySlug: "languages",
    hourlyRateCents: 4500,
    languages: ["Hindi", "Tamil", "English"],
    location: "Chennai",
  },
  {
    email: "lukas@cadence.dev",
    fullName: "Lukas Brandt",
    headline: "German for technical interviews",
    bio: "Business and technical German for engineers relocating to Berlin or Zurich. Vocabulary drawn from real job descriptions.",
    categorySlug: "languages",
    hourlyRateCents: 11000,
    languages: ["German", "English"],
    location: "Berlin",
  },
  {
    email: "nadia@cadence.dev",
    fullName: "Nadia Okonkwo",
    headline: "Strength training and mobility",
    bio: "Programming for people who sit at a desk all day. Barbell fundamentals, plus the mobility work that stops your back complaining.",
    categorySlug: "fitness",
    hourlyRateCents: 7500,
    languages: ["English"],
    location: "Lagos",
  },
  {
    email: "sofia@cadence.dev",
    fullName: "Sofia Marchetti",
    headline: "Statistics and exam preparation",
    bio: "Undergraduate statistics, probability, and the parts of calculus that trip people up. Heavy on worked problems, light on lecturing.",
    categorySlug: "academics",
    hourlyRateCents: 8000,
    languages: ["Italian", "English"],
    location: "Bologna",
  },
  {
    email: "marcus@cadence.dev",
    fullName: "Marcus Bell",
    headline: "Pitch coaching for founders",
    bio: "Former seed-stage investor. We rebuild your narrative, then pressure-test it with the questions the room will actually ask.",
    categorySlug: "business",
    hourlyRateCents: 25000,
    languages: ["English"],
    location: "London",
  },
  {
    email: "yara@cadence.dev",
    fullName: "Yara Haddad",
    headline: "Illustration and visual storytelling",
    bio: "Editorial illustration, composition, and colour. Portfolio reviews for people trying to break into publishing work.",
    categorySlug: "creative",
    hourlyRateCents: 9500,
    languages: ["Arabic", "French", "English"],
    location: "Beirut",
  },
  {
    email: "draft@cadence.dev",
    fullName: "Ines Duarte",
    headline: "Watercolour landscapes (listing in review)",
    bio: "This listing is deliberately left unpublished so the directory can demonstrate that unpublished instructors are invisible to clients.",
    categorySlug: "creative",
    hourlyRateCents: 5000,
    languages: ["Portuguese"],
    location: "Porto",
    published: false,
  },
] as const;

/**
 * Non-instructor demo accounts.
 *
 * The admin exists only here. `profiles.role` is unwritable by any
 * `authenticated` user (migration 0007 closed that privilege escalation), so
 * the seed script — running as the table owner — is the only way to mint one.
 */
const PLAIN_USERS = [
  { email: "admin@cadence.dev", fullName: "Ada Admin", role: "admin" },
  { email: "client@cadence.dev", fullName: "Casey Client", role: "client" },
] as const;

const SLOTS_PER_INSTRUCTOR = 5;
const SLOT_MINUTES = 60;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

const admin = createClient(
  requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
  requireEnv("SUPABASE_SECRET_KEY"),
  { auth: { autoRefreshToken: false, persistSession: false } },
);

/**
 * Slots start tomorrow at 15:00 UTC. `offsetHours` staggers each instructor so
 * the directory does not show ten people all free at the identical minute.
 */
function buildSlots(offsetHours: number): { startsAt: Date; endsAt: Date }[] {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + 1);
  base.setUTCHours(15 + offsetHours, 0, 0, 0);

  return Array.from({ length: SLOTS_PER_INSTRUCTOR }, (_, i) => {
    const startsAt = new Date(base);
    startsAt.setUTCDate(base.getUTCDate() + i);
    const endsAt = new Date(startsAt.getTime() + SLOT_MINUTES * 60_000);
    return { startsAt, endsAt };
  });
}

async function findOrCreateUser(seed: {
  email: string;
  fullName: string;
}): Promise<string> {
  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) throw listError;

  const existing = list.users.find((u) => u.email === seed.email);
  if (existing) return existing.id;

  const { data, error } = await admin.auth.admin.createUser({
    email: seed.email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: seed.fullName },
  });
  if (error) throw error;
  if (!data.user) throw new Error(`createUser returned no user for ${seed.email}`);
  return data.user.id;
}

async function main(): Promise<void> {
  console.log("Seeding the Cadence directory...\n");

  // Categories come from migration 0006; map slug -> id once.
  const categoryRows = await db.select().from(categories);
  const categoryIdBySlug = new Map(categoryRows.map((c) => [c.slug, c.id]));
  if (categoryIdBySlug.size === 0) {
    throw new Error("No categories found. Run `pnpm db:migrate` first.");
  }

  const instructorIds: string[] = [];

  for (const [index, seed] of INSTRUCTORS.entries()) {
    const categoryId = categoryIdBySlug.get(seed.categorySlug);
    if (!categoryId) {
      throw new Error(`Unknown category slug: ${seed.categorySlug}`);
    }

    // 1. Auth user. The on_auth_user_created trigger creates the profile row.
    const userId = await findOrCreateUser(seed);

    // 2. Promote to instructor. Only the table owner may write `role`.
    const [profile] = await db
      .update(profiles)
      .set({ role: "instructor", fullName: seed.fullName })
      .where(eq(profiles.id, userId))
      .returning();
    if (!profile) {
      throw new Error(
        `No profile for ${seed.email}. The on_auth_user_created trigger did not fire.`,
      );
    }

    // 3. The listing. UNIQUE(profile_id) makes this a clean upsert.
    const values = {
      profileId: userId,
      headline: seed.headline,
      bio: seed.bio,
      categoryId,
      hourlyRateCents: seed.hourlyRateCents,
      languages: seed.languages,
      location: seed.location,
      isPublished: seed.published ?? true,
    };

    const [instructor] = await db
      .insert(instructors)
      .values(values)
      .onConflictDoUpdate({ target: instructors.profileId, set: values })
      .returning();
    if (!instructor) throw new Error(`Failed to upsert listing for ${seed.email}`);
    instructorIds.push(instructor.id);

    const rate = (seed.hourlyRateCents / 100).toFixed(2);
    const state = instructor.isPublished ? "published" : "UNPUBLISHED";
    console.log(
      `  ${seed.fullName.padEnd(20)} ${seed.categorySlug.padEnd(11)} $${rate.padStart(7)}/h  ${state}`,
    );

    // 4. Fresh slots. Deleting cascades to any bookings against them.
    await db
      .delete(availabilitySlots)
      .where(eq(availabilitySlots.instructorId, instructor.id));

    await db.insert(availabilitySlots).values(
      buildSlots(index % 4).map(({ startsAt, endsAt }) => ({
        instructorId: instructor.id,
        startsAt,
        endsAt,
      })),
    );
  }

  // Admin and plain client. Only the table owner may write `role`.
  console.log("");
  for (const seed of PLAIN_USERS) {
    const userId = await findOrCreateUser(seed);
    await db
      .update(profiles)
      .set({ role: seed.role, fullName: seed.fullName })
      .where(eq(profiles.id, userId));
    console.log(`  ${seed.fullName.padEnd(20)} ${seed.role}`);
  }

  const slotCount = await db
    .select()
    .from(availabilitySlots)
    .where(inArray(availabilitySlots.instructorId, instructorIds));

  console.log(`\n  ${INSTRUCTORS.length} listings, ${slotCount.length} open slots.`);
  console.log(`\nDone. Directory: /instructors`);
  console.log(`  Every account uses the password: ${PASSWORD}`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error("\nSeed failed:", error);
    process.exit(1);
  });

/**
 * Seed: a published instructor directory with enough variety that every filter
 * and pagination itself actually do something — and, from Phase 3, enough
 * spread that the marketing page has real people, real categories and a real
 * fortnight of availability to render.
 *
 * Uses the SECRET key (admin) and the pooled Postgres connection, both of which
 * bypass RLS — and, being the table owner, the column grants too. That is how
 * this script can set `is_published`, `role` and `charges_enabled` at all, none
 * of which any `authenticated` user may write. It is trusted setup, NOT the
 * booking path. Nothing in `src/app` may import this file.
 *
 * Run: pnpm db:seed   (idempotent — safe to re-run to reset the demo)
 */
import { createClient } from "@supabase/supabase-js";
import { and, eq, gt, inArray, isNull, notInArray } from "drizzle-orm";
import { db } from "./index";
import {
  profiles,
  instructors,
  availabilitySlots,
  bookings,
  categories,
} from "./schema";

const PASSWORD = "cadence-demo-1234";

/**
 * The weekly shape of an instructor's calendar.
 *
 * This is the reason the availability ribbon is worth building: a strip whose
 * vertical axis is the clock only says something if different people teach at
 * different times. Seeding everyone at 15:00 would render twelve identical
 * ribbons and prove nothing.
 *
 * `days` are ISO weekday numbers (1 = Monday). `hours` are UTC starts.
 */
type Shape = {
  readonly days: readonly number[];
  readonly hours: readonly number[];
};

const SHAPES = {
  earlyBird: { days: [1, 2, 3, 4, 5], hours: [7, 8, 9] },
  morning: { days: [1, 3, 5], hours: [9, 10, 11] },
  midday: { days: [2, 4], hours: [11, 12, 13, 14] },
  afternoon: { days: [1, 2, 3, 4], hours: [14, 15, 16] },
  evening: { days: [1, 2, 3, 4, 5], hours: [18, 19, 20] },
  lateEvening: { days: [2, 3, 4], hours: [19, 20, 21] },
  weekend: { days: [6, 7], hours: [9, 10, 11, 14, 15] },
  weekendEvening: { days: [5, 6, 7], hours: [16, 17, 18] },
} as const satisfies Record<string, Shape>;

type SeedInstructor = {
  email: string;
  fullName: string;
  headline: string;
  bio: string;
  categorySlug: string;
  hourlyRateCents: number;
  languages: string[];
  location: string;
  shape: Shape;
  /** Unpublished listings exercise the "invisible to clients" policy. */
  published?: boolean;
};

/**
 * Rates, languages and categories are spread deliberately: the price filter
 * needs values on both sides of a boundary, the language filter needs
 * overlapping multi-language rows, and most categories hold more than one
 * listing so the category filter narrows rather than isolating.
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
    shape: SHAPES.morning,
  },
  {
    email: "devon@cadence.dev",
    fullName: "Devon Ashworth",
    headline: "Frontend performance and accessibility",
    bio: "We profile your actual app, not a toy one. Rendering cost, bundle size, and the accessibility problems that show up in an audit but not in a browser.",
    categorySlug: "technology",
    hourlyRateCents: 13000,
    languages: ["English"],
    location: "Manchester",
    shape: SHAPES.evening,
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
    shape: SHAPES.afternoon,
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
    shape: SHAPES.earlyBird,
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
    shape: SHAPES.midday,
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
    shape: SHAPES.lateEvening,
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
    shape: SHAPES.earlyBird,
  },
  {
    email: "yusuf@cadence.dev",
    fullName: "Yusuf Demir",
    headline: "Running form and race pacing",
    bio: "Video gait analysis, then a plan built around the time you actually have. Most people get faster by running slower; we start there.",
    categorySlug: "fitness",
    hourlyRateCents: 6000,
    languages: ["Turkish", "English"],
    location: "Istanbul",
    shape: SHAPES.weekend,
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
    shape: SHAPES.afternoon,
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
    shape: SHAPES.midday,
  },
  {
    email: "hana@cadence.dev",
    fullName: "Hana Kowalski",
    headline: "Moving into product management",
    bio: "For engineers, designers and analysts making the switch. Portfolio, interview loops, and how to talk about work you did as part of a team.",
    categorySlug: "business",
    hourlyRateCents: 14000,
    languages: ["Polish", "English"],
    location: "Warsaw",
    shape: SHAPES.evening,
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
    shape: SHAPES.weekendEvening,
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
    shape: SHAPES.weekend,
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

/** How far ahead availability is seeded. The ribbon shows the first 7. */
const HORIZON_DAYS = 14;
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
 * A placeholder Connect account id for a seeded instructor.
 *
 * Deliberately not shaped like a real one (`acct_1...`). If any code path ever
 * hands this to Stripe it fails immediately and loudly, rather than quietly
 * addressing somebody's actual account. An instructor who has completed real
 * onboarding keeps the id Stripe gave them — see `main()`.
 */
function placeholderAccountId(email: string): string {
  return `acct_seed_${email.split("@")[0]}`;
}

/**
 * Every open, future slot in the next HORIZON_DAYS matching the shape.
 *
 * Starts from tomorrow rather than today so a re-seed never produces a slot in
 * the past few hours, which would be invisible everywhere and look like a bug.
 */
function buildSlots(shape: Shape): { startsAt: Date; endsAt: Date }[] {
  const slots: { startsAt: Date; endsAt: Date }[] = [];

  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() + 1);

  for (let offset = 0; offset < HORIZON_DAYS; offset += 1) {
    const date = new Date(day);
    date.setUTCDate(day.getUTCDate() + offset);

    // getUTCDay() is 0-6 with Sunday at 0; the shapes use ISO 1-7.
    const isoWeekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    if (!shape.days.includes(isoWeekday)) continue;

    for (const hour of shape.hours) {
      const startsAt = new Date(date);
      startsAt.setUTCHours(hour, 0, 0, 0);
      slots.push({
        startsAt,
        endsAt: new Date(startsAt.getTime() + SLOT_MINUTES * 60_000),
      });
    }
  }

  return slots;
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

/**
 * Replaces this instructor's future availability without touching history.
 *
 * Only open, future, unbooked slots are cleared. A slot that is held or booked,
 * or that any booking still points at, survives — deleting it would cascade
 * away a real booking row and, with it, the evidence of a completed payment.
 * That also makes re-running safe: the future window is rebuilt from scratch
 * each time, so slots never accumulate duplicates.
 */
async function resetFutureSlots(instructorId: string, shape: Shape): Promise<number> {
  const bookedSlotIds = (
    await db.select({ slotId: bookings.slotId }).from(bookings)
  ).map((row) => row.slotId);

  await db.delete(availabilitySlots).where(
    and(
      eq(availabilitySlots.instructorId, instructorId),
      eq(availabilitySlots.status, "open"),
      isNull(availabilitySlots.heldUntil),
      gt(availabilitySlots.startsAt, new Date()),
      // notInArray with an empty list generates `in ()`, which is invalid SQL.
      bookedSlotIds.length > 0
        ? notInArray(availabilitySlots.id, bookedSlotIds)
        : undefined,
    ),
  );

  const rows = buildSlots(shape).map(({ startsAt, endsAt }) => ({
    instructorId,
    startsAt,
    endsAt,
  }));
  await db.insert(availabilitySlots).values(rows);
  return rows.length;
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
  let totalSlots = 0;

  for (const seed of INSTRUCTORS) {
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

    const published = seed.published ?? true;

    // A real connected account, if this instructor has actually onboarded.
    // set_instructor_stripe_account() refuses to re-point an existing link, and
    // overwriting it here would defeat that rule from the one direction it
    // cannot see. Whatever Stripe issued wins.
    const [existing] = await db
      .select({ stripeAccountId: instructors.stripeAccountId })
      .from(instructors)
      .where(eq(instructors.profileId, userId));
    const stripeAccountId =
      existing?.stripeAccountId ?? placeholderAccountId(seed.email);

    // 3. The listing. UNIQUE(profile_id) makes this a clean upsert.
    //
    // charges_enabled and payouts_enabled are Stripe's answer, written in the
    // running app only by the signature-verified account.updated webhook. No
    // role holds the column privilege; the seed can set them solely because it
    // runs as the table owner, and it does so to give the demo a directory that
    // is not one row long. `pnpm verify:webhooks` still proves the app path
    // cannot forge either flag.
    const values = {
      profileId: userId,
      headline: seed.headline,
      bio: seed.bio,
      categoryId,
      hourlyRateCents: seed.hourlyRateCents,
      languages: seed.languages,
      location: seed.location,
      stripeAccountId: published ? stripeAccountId : null,
      chargesEnabled: published,
      payoutsEnabled: published,
      isPublished: published,
    };

    const [instructor] = await db
      .insert(instructors)
      .values(values)
      .onConflictDoUpdate({ target: instructors.profileId, set: values })
      .returning();
    if (!instructor) throw new Error(`Failed to upsert listing for ${seed.email}`);
    instructorIds.push(instructor.id);

    // 4. Fresh future availability.
    const slotCount = await resetFutureSlots(instructor.id, seed.shape);
    totalSlots += slotCount;

    const rate = (seed.hourlyRateCents / 100).toFixed(2);
    const state = published ? "live" : "UNPUBLISHED";
    console.log(
      `  ${seed.fullName.padEnd(20)} ${seed.categorySlug.padEnd(11)} $${rate.padStart(7)}/h  ` +
        `${String(slotCount).padStart(2)} slots  ${state}`,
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

  const live = INSTRUCTORS.filter((i) => i.published !== false).length;
  const openNow = await db
    .select({ id: availabilitySlots.id })
    .from(availabilitySlots)
    .where(
      and(
        inArray(availabilitySlots.instructorId, instructorIds),
        eq(availabilitySlots.status, "open"),
        gt(availabilitySlots.startsAt, new Date()),
      ),
    );

  console.log(
    `\n  ${INSTRUCTORS.length} listings (${live} live), ` +
      `${totalSlots} slots seeded, ${openNow.length} open in the next ${HORIZON_DAYS} days.`,
  );
  console.log(`\nDone. Directory: /instructors`);
  console.log(`  Every account uses the password: ${PASSWORD}`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error("\nSeed failed:", error);
    process.exit(1);
  });

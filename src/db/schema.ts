import {
  pgEnum,
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  boolean,
  index,
  unique,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Cadence — schema (Phase 0 core + Phase 1 marketplace columns).
 *
 * What lives here: tables, columns, keys, plain constraints. What does NOT,
 * because Drizzle cannot express it, and is hand-written in `drizzle/*.sql`:
 *
 *   - the FK from `profiles.id` → `auth.users(id)` and the signup trigger
 *   - RLS enablement, policies, and the SECURITY DEFINER policy helpers
 *   - table- and column-level GRANTs
 *   - `book_slot()` / `set_instructor_published()`
 *   - the pg_trgm extension and the directory's partial / expression indexes
 *
 * Those indexes are deliberately absent from this file: declaring half of an
 * expression index here and hand-writing the rest would put drizzle-kit and the
 * database into permanent drift.
 */

export const userRole = pgEnum("user_role", ["client", "instructor", "admin"]);
export const slotStatus = pgEnum("slot_status", ["open", "booked"]);

export const profiles = pgTable("profiles", {
  // Mirrors auth.users.id. Populated by the handle_new_user() trigger, so no
  // default here — the value always comes from Supabase Auth.
  id: uuid("id").primaryKey(),
  fullName: text("full_name"),
  // Whatever the identity provider gave us at signup (Google's `picture`).
  // Distinct from instructors.avatar_url, which is a user-uploaded listing
  // image living in the `avatars` storage bucket.
  avatarUrl: text("avatar_url"),
  role: userRole("role").notNull().default("client"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Directory categories. A table rather than a pgEnum so the filter UI can read
 * its options from the database instead of a hardcoded TypeScript list, and so
 * adding a category is an INSERT rather than a migration + deploy.
 */
export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Stable, URL-safe identifier — this is what appears in ?category=.
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
});

export const instructors = pgTable(
  "instructors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    // Empty defaults so the instructor dashboard can create the row on first
    // visit and fill it in afterwards.
    headline: text("headline").notNull().default(""),
    bio: text("bio").notNull().default(""),

    // --- Phase 1: the fields the directory filters and sorts on ---------
    // Nullable because a listing is built up over time; the publishable CHECK
    // below is what stops a half-filled listing from going live.
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    // Integer cents, never a float — money in a float is a rounding bug that
    // shows up as a wrong price on someone's invoice.
    hourlyRateCents: integer("hourly_rate_cents"),
    languages: text("languages").array().notNull().default([]),
    location: text("location"),
    // The instructor's uploaded listing image (the `avatars` bucket), as
    // opposed to profiles.avatar_url which is whatever Google handed us.
    avatarUrl: text("avatar_url"),
    // Admin-controlled. `authenticated` has no column privilege to write it;
    // publishing goes through set_instructor_published().
    isPublished: boolean("is_published").notNull().default(false),

    // The directory's free-text haystack, maintained by Postgres.
    //
    // It exists because PostgREST can only filter on COLUMNS, never on an
    // expression — so `(headline || ' ' || bio) ILIKE $1` is unreachable from
    // the Data API. Materialising the concatenation as a column makes the same
    // search a plain `search_text=ilike.*term*`, and the trigram index in
    // migration 0010 sits on this column so that filter is index-backed.
    //
    // Generated, not a plain column: it can never drift from headline/bio, and
    // it is unwritable by anyone, which is why it needs no column grant.
    searchText: text("search_text").generatedAlwaysAs(
      sql`headline || ' ' || bio`,
    ),
  },
  (t) => [
    // One listing per person. Without this a user could create unlimited
    // instructor rows, each of which they would "own".
    unique("instructors_profile_id_unique").on(t.profileId),
    check(
      "instructors_hourly_rate_check",
      sql`${t.hourlyRateCents} IS NULL OR ${t.hourlyRateCents} >= 0`,
    ),
    // A published listing must be filterable. Without this an instructor could
    // appear in the directory but match no category or price filter.
    check(
      "instructors_publishable_check",
      sql`NOT ${t.isPublished} OR (${t.categoryId} IS NOT NULL AND ${t.hourlyRateCents} IS NOT NULL)`,
    ),
  ],
);

export const availabilitySlots = pgTable(
  "availability_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    instructorId: uuid("instructor_id")
      .notNull()
      .references(() => instructors.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: slotStatus("status").notNull().default("open"),
  },
  (t) => [index("availability_slots_instructor_starts_idx").on(t.instructorId, t.startsAt)],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // UNIQUE is the whole point: the DB — not app code — rejects the 2nd booker.
    slotId: uuid("slot_id")
      .notNull()
      .references(() => availabilitySlots.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique("bookings_slot_id_unique").on(t.slotId)],
);

import {
  pgEnum,
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  unique,
} from "drizzle-orm/pg-core";

/**
 * Cadence — Phase 0 schema.
 *
 * Note: the FK from `profiles.id` → `auth.users(id)`, the auth signup trigger,
 * RLS enablement + policies, and the `book_slot()` function are added in a
 * hand-written SQL migration (Drizzle can't express the auth schema / policies).
 */

export const userRole = pgEnum("user_role", ["client", "instructor", "admin"]);
export const slotStatus = pgEnum("slot_status", ["open", "booked"]);

export const profiles = pgTable("profiles", {
  // Mirrors auth.users.id. Populated by the handle_new_user() trigger, so no
  // default here — the value always comes from Supabase Auth.
  id: uuid("id").primaryKey(),
  fullName: text("full_name"),
  role: userRole("role").notNull().default("client"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const instructors = pgTable("instructors", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  headline: text("headline").notNull(),
  bio: text("bio").notNull(),
});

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

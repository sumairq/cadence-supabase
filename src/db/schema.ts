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
  uniqueIndex,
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

/**
 * Phase 2 inserts 'held' between the two Phase 0 values: a slot is reserved the
 * moment book_slot() runs, and only becomes 'booked' when Stripe confirms the
 * payment. The gap between them is what held_until bounds.
 */
export const slotStatus = pgEnum("slot_status", ["open", "held", "booked"]);

/** Mirrors the payment lifecycle Stripe reports back over webhooks. */
export const paymentStatus = pgEnum("payment_status", [
  "pending",
  "paid",
  "failed",
  "refunded",
]);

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

    // --- Phase 2: Stripe Connect ----------------------------------------
    // The instructor's Express account (`acct_...`). Written once, through
    // set_instructor_stripe_account(), which refuses to re-point an existing
    // link — otherwise an instructor could redirect payouts to another account.
    stripeAccountId: text("stripe_account_id").unique(),
    // Both are Stripe's answer, not ours: they are set only by the
    // account.updated webhook via apply_account_updated(). No role holds a
    // column privilege to write them, so they cannot be forged from the client.
    chargesEnabled: boolean("charges_enabled").notNull().default(false),
    payoutsEnabled: boolean("payouts_enabled").notNull().default(false),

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
    // A published listing must be filterable AND chargeable. The category/rate
    // half is Phase 1: without it an instructor could appear in the directory
    // but match no category or price filter. The charges_enabled half is Phase
    // 2's "cannot be published until charges_enabled is true", stated as a
    // database invariant rather than a query filter.
    //
    // Note the coupling this creates: when Stripe turns charges off,
    // apply_account_updated() MUST also clear is_published, or its own UPDATE
    // would violate this constraint. That is the intended behaviour — a listing
    // that cannot take money does not belong in the directory.
    check(
      "instructors_publishable_check",
      sql`NOT ${t.isPublished} OR (${t.categoryId} IS NOT NULL AND ${t.hourlyRateCents} IS NOT NULL AND ${t.chargesEnabled})`,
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
    // When the reservation lapses. Set by book_slot(), cleared when the slot
    // is either promoted to 'booked' or swept back to 'open'.
    heldUntil: timestamp("held_until", { withTimezone: true }),
  },
  (t) => [
    index("availability_slots_instructor_starts_idx").on(t.instructorId, t.startsAt),

    // held_until exists if and only if the slot is held. This is what makes the
    // sweeper's index predicate (below) exactly equivalent to status = 'held',
    // and it is why a promotion to 'booked' cannot silently leave a stale
    // expiry behind.
    //
    // Written as status::text rather than status = 'held' deliberately.
    // 'held' is added to slot_status in this same migration, and Postgres
    // refuses to resolve a new enum label in the transaction that created it
    // ("unsafe use of new value"). Comparing the text representation never
    // touches the enum's element list, so it is legal immediately.
    check(
      "availability_slots_held_until_check",
      sql`(${t.status}::text = 'held') = (${t.heldUntil} IS NOT NULL)`,
    ),

    // The sweeper's index. Predicated on held_until IS NOT NULL rather than
    // status = 'held' — identical row set given the CHECK above, and legal in
    // the enum's own transaction for the same reason.
    index("availability_slots_held_until_idx")
      .on(t.heldUntil)
      .where(sql`${t.heldUntil} IS NOT NULL`),
  ],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Uniqueness on slot_id is the whole point: the DB — not app code —
    // rejects the 2nd booker. See the index below for how Phase 2 narrows it.
    slotId: uuid("slot_id")
      .notNull()
      .references(() => availabilitySlots.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    // --- Phase 2: payment ------------------------------------------------
    // Driven entirely by verified webhooks. `authenticated` has no column
    // privilege to write any of these, so a client cannot declare itself paid.
    paymentStatus: paymentStatus("payment_status").notNull().default("pending"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    // Both NULL on bookings made before payments existed — that is the honest
    // record, since no money was ever involved. Set by book_slot() (amount,
    // computed in the database from the instructor's rate) and by the checkout
    // action (fee) from that point on.
    amountCents: integer("amount_cents"),
    applicationFeeCents: integer("application_fee_cents"),
  },
  (t) => [
    // ---------------------------------------------------------------------
    // The one deliberate deviation from the Phase 2 brief, and the reason.
    //
    // The brief asks for three things that cannot all hold at once:
    //   (a) UNIQUE(slot_id) remains the arbiter of the race,
    //   (b) an abandoned checkout releases the slot back to 'open',
    //   (c) the abandoned booking is KEPT, marked 'failed'.
    //
    // With a total UNIQUE(slot_id), (b) and (c) together make the slot
    // permanently unbookable: it looks open, but the failed row still occupies
    // the only slot_id allowed to exist, so the next booker's INSERT dies on
    // the constraint forever.
    //
    // Narrowing the index to live bookings is the smallest change that keeps
    // all three intentions. The guarantee that actually matters is untouched:
    // at most one NON-FAILED booking per slot, enforced by Postgres, raising
    // 23505 for the loser of a concurrent race exactly as before. What is now
    // permitted is only the retry a released slot is supposed to allow.
    //
    // A partial index, not a constraint — Postgres has no partial UNIQUE
    // constraint, only a partial unique index. Both raise unique_violation.
    // ---------------------------------------------------------------------
    uniqueIndex("bookings_slot_id_live_unique")
      .on(t.slotId)
      .where(sql`${t.paymentStatus} <> 'failed'`),

    check(
      "bookings_amount_check",
      sql`(${t.amountCents} IS NULL OR ${t.amountCents} >= 0)
          AND (${t.applicationFeeCents} IS NULL OR ${t.applicationFeeCents} >= 0)
          AND (${t.applicationFeeCents} IS NULL OR ${t.amountCents} IS NULL
               OR ${t.applicationFeeCents} <= ${t.amountCents})`,
    ),
  ],
);

/**
 * Stripe's delivery log, and the whole of our idempotency story.
 *
 * The webhook inserts here FIRST; a duplicate delivery collides on the primary
 * key and the handler returns 200 without touching anything else. Stripe
 * retries aggressively and does not promise at-most-once delivery, so this is
 * load-bearing rather than defensive.
 *
 * No role has any privilege on this table — not even service_role. It is
 * reached only through SECURITY DEFINER functions.
 */
export const stripeEvents = pgTable("stripe_events", {
  stripeEventId: text("stripe_event_id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // NULL while in flight; stamped once the handler has applied the event.
  processedAt: timestamp("processed_at", { withTimezone: true }),
});

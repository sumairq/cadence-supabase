/**
 * Types for the PostgREST (Data API) surface, mirroring `src/db/schema.ts` and
 * the `book_slot` function from migration 0001. Supplying this to the Supabase
 * clients is what makes `.from(...)` and `.rpc(...)` type-safe instead of `any`.
 *
 * Keep in sync with the Drizzle schema — that remains the source of truth.
 *
 * Two rules this file follows deliberately:
 *
 *   1. Insert/Update shapes mirror the COLUMN GRANTS, not the columns. A field
 *      the database would reject with 42501 must not typecheck here either,
 *      so the compiler catches it before a round trip does.
 *   2. `stripe_events` is absent on purpose. No API role holds any privilege
 *      on it — it is reached only through SECURITY DEFINER functions — so
 *      giving it a type would advertise a table that PostgREST cannot serve.
 */

export type UserRole = "client" | "instructor" | "admin";

/**
 * 'held' is Phase 2's reservation window: book_slot() sets it, and only the
 * verified checkout.session.completed webhook promotes it to 'booked'.
 */
export type SlotStatus = "open" | "held" | "booked";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

/** Every value book_slot() can report back. */
export type BookSlotStatus =
  | "ok"
  | "already_taken"
  | "not_authenticated"
  | "slot_not_found"
  | "instructor_unavailable"
  | "amount_below_minimum";

/**
 * book_slot() returns jsonb, so this shape is ours to assert rather than
 * something PostgREST derives. booking_id and amount_cents are present only
 * when status is 'ok'.
 */
export type BookSlotResult = {
  status: BookSlotStatus;
  booking_id?: string;
  amount_cents?: number;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          avatar_url: string | null;
          role: UserRole;
          created_at: string;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          avatar_url?: string | null;
          role?: UserRole;
          created_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          avatar_url?: string | null;
          role?: UserRole;
          created_at?: string;
        };
        Relationships: [];
      };
      categories: {
        Row: { id: string; slug: string; name: string };
        Insert: { id?: string; slug: string; name: string };
        Update: { id?: string; slug?: string; name?: string };
        Relationships: [];
      };
      instructors: {
        Row: {
          id: string;
          profile_id: string;
          headline: string;
          bio: string;
          category_id: string | null;
          hourly_rate_cents: number | null;
          languages: string[];
          location: string | null;
          avatar_url: string | null;
          is_published: boolean;
          // Phase 2 / Stripe Connect. All three are Row-only for the same
          // reason as is_published: no column privilege exists to write them.
          // stripe_account_id is set once via set_instructor_stripe_account();
          // the two booleans are Stripe's answer, applied by the
          // account.updated webhook through apply_account_updated().
          stripe_account_id: string | null;
          charges_enabled: boolean;
          payouts_enabled: boolean;
          // GENERATED ALWAYS AS (headline || ' ' || bio). Readable, never
          // writable — hence Row only. This is the column the directory's
          // free-text filter targets, backed by a trigram index.
          search_text: string | null;
        };
        // `is_published` and the three stripe_* columns are intentionally
        // absent from Insert and Update: `authenticated` holds no column
        // privilege for any of them. Publishing goes through the
        // set_instructor_published RPC.
        Insert: {
          id?: string;
          profile_id: string;
          headline?: string;
          bio?: string;
          category_id?: string | null;
          hourly_rate_cents?: number | null;
          languages?: string[];
          location?: string | null;
          avatar_url?: string | null;
        };
        Update: {
          headline?: string;
          bio?: string;
          category_id?: string | null;
          hourly_rate_cents?: number | null;
          languages?: string[];
          location?: string | null;
          avatar_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "instructors_profile_id_profiles_id_fk";
            columns: ["profile_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "instructors_category_id_categories_id_fk";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
        ];
      };
      availability_slots: {
        Row: {
          id: string;
          instructor_id: string;
          starts_at: string;
          ends_at: string;
          status: SlotStatus;
          // Non-null exactly when status is 'held' — a CHECK constraint
          // enforces the biconditional.
          held_until: string | null;
        };
        // `status` and `held_until` are absent from Insert and Update by
        // design: `authenticated` has no column privilege for either, and
        // book_slot() / release_expired_holds() are the only writers.
        Insert: {
          id?: string;
          instructor_id: string;
          starts_at: string;
          ends_at: string;
        };
        Update: {
          starts_at?: string;
          ends_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "availability_slots_instructor_id_instructors_id_fk";
            columns: ["instructor_id"];
            isOneToOne: false;
            referencedRelation: "instructors";
            referencedColumns: ["id"];
          },
        ];
      };
      bookings: {
        Row: {
          id: string;
          slot_id: string;
          client_id: string;
          created_at: string;
          // Payment state is webhook-driven. Readable so the dashboards can
          // show it; not writable by anyone over the Data API.
          payment_status: PaymentStatus;
          stripe_checkout_session_id: string | null;
          stripe_payment_intent_id: string | null;
          // NULL on bookings made before payments existed.
          amount_cents: number | null;
          application_fee_cents: number | null;
        };
        // Mirrors the column grant exactly — GRANT INSERT (slot_id, client_id).
        // Anything else is rejected by Postgres with 42501 before RLS is even
        // consulted, so it must not typecheck here either. In practice nothing
        // in the app inserts directly; book_slot() is the path.
        Insert: {
          slot_id: string;
          client_id: string;
        };
        // No UPDATE or DELETE grant exists for any API role: a booking's
        // payment state moves only through SECURITY DEFINER functions called
        // by the verified webhook. An empty type makes `.update()` a
        // compile-time error rather than a runtime 42501.
        Update: Record<never, never>;
        Relationships: [
          {
            foreignKeyName: "bookings_slot_id_availability_slots_id_fk";
            columns: ["slot_id"];
            isOneToOne: true;
            referencedRelation: "availability_slots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_client_id_profiles_id_fk";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<never, never>;
    Functions: {
      /**
       * Atomic HOLD, as of Phase 2. Inserts the booking as 'pending' and
       * reserves the slot for 15 minutes; only the verified webhook promotes
       * it to 'booked'. The amount comes back computed in the database from
       * the instructor's rate, so no price ever originates on the client.
       */
      book_slot: {
        Args: { p_slot_id: string };
        Returns: BookSlotResult;
      };
      /**
       * Links an Express account to the caller's own listing, once. Refuses to
       * re-point an existing link, so payouts cannot be redirected.
       * Returns 'ok' | 'forbidden' | 'invalid_account' | 'already_linked' | 'account_in_use'.
       */
      set_instructor_stripe_account: {
        Args: { p_instructor_id: string; p_stripe_account_id: string };
        Returns: string;
      };
      /**
       * Applies an account.updated webhook. EXECUTE is granted to service_role
       * only — charges_enabled is Stripe's answer about an account, not
       * something an instructor may assert about themselves.
       * Returns 'ok' | 'unknown_account'.
       */
      apply_account_updated: {
        Args: {
          p_stripe_account_id: string;
          p_charges_enabled: boolean;
          p_payouts_enabled: boolean;
        };
        Returns: string;
      };
      /**
       * Admin publish/unpublish. The only path that writes is_published —
       * `authenticated` holds no column privilege for it.
       * Returns 'ok' | 'forbidden' | 'not_found' | 'incomplete_listing'
       * | 'stripe_not_ready'.
       */
      set_instructor_published: {
        Args: { p_instructor_id: string; p_published: boolean };
        Returns: string;
      };
      /** True when the caller's profile has role = 'admin'. */
      is_admin: {
        Args: Record<never, never>;
        Returns: boolean;
      };
      /** Distinct languages across published listings, for the filter dropdown. */
      directory_languages: {
        Args: Record<never, never>;
        Returns: { language: string }[];
      };
      /**
       * Per-category live instructor counts, price range and open availability,
       * for the marketing page. SECURITY INVOKER, so RLS still decides what can
       * be counted; callable by `anon` and `authenticated` alike, and the
       * predicates inside it make both answers identical.
       *
       * The bigints arrive from PostgREST as numbers, and a category with no
       * live instructors comes back with nulls for the rate range.
       */
      public_category_counts: {
        Args: Record<never, never>;
        Returns: {
          slug: string;
          name: string;
          instructor_count: number;
          min_rate_cents: number | null;
          max_rate_cents: number | null;
          open_slot_count: number;
        }[];
      };
      /**
       * Claims a Stripe event. 'new' means this caller owns it; 'duplicate'
       * means it has already been seen and the handler must do nothing.
       * service_role only — stripe_events is unreachable any other way.
       */
      record_stripe_event: {
        Args: { p_event_id: string; p_type: string };
        Returns: "new" | "duplicate" | "invalid";
      };
      /** Stamps an event as fully applied. Returns 'ok' | 'not_claimed'. */
      mark_stripe_event_processed: {
        Args: { p_event_id: string };
        Returns: "ok" | "not_claimed";
      };
      /**
       * checkout.session.completed. Marks the booking paid and promotes the
       * slot to 'booked' in ONE transaction. service_role only.
       *
       * 'recovered' means the hold had lapsed but the slot was still free, so
       * the payment reclaimed it. 'slot_taken' means it was not — money was
       * captured for a slot that now belongs to someone else, and the caller
       * must refund.
       */
      confirm_booking_payment: {
        Args: {
          p_booking_id: string;
          p_session_id: string;
          p_payment_intent_id: string;
          p_amount_cents: number | null;
          p_application_fee_cents: number | null;
        };
        Returns:
          | "ok"
          | "recovered"
          | "slot_taken"
          | "already_paid"
          | "already_refunded"
          | "not_found";
      };
      /**
       * checkout.session.expired / payment_intent.payment_failed. Releases the
       * slot and fails the booking — but only while it is still pending, so a
       * late failure cannot walk back a completed payment.
       */
      fail_booking_payment: {
        Args: {
          p_booking_id: string;
          p_session_id: string | null;
          p_payment_intent_id: string | null;
        };
        Returns: "ok" | "not_pending";
      };
      /** Records that money went back. The slot stays booked. */
      mark_booking_refunded: {
        Args: { p_booking_id: string };
        Returns: "ok" | "not_paid";
      };
      /**
       * charge.refunded. Keyed on the payment intent because a Charge does not
       * inherit the PaymentIntent's metadata, so the intent id is the reliable
       * join back to a booking.
       */
      mark_booking_refunded_by_intent: {
        Args: { p_payment_intent_id: string };
        Returns: "ok" | "not_paid" | "invalid";
      };
    };
    Enums: {
      user_role: UserRole;
      slot_status: SlotStatus;
      payment_status: PaymentStatus;
    };
    CompositeTypes: Record<never, never>;
  };
};

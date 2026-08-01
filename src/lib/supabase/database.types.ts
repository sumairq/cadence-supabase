/**
 * Types for the PostgREST (Data API) surface, mirroring `src/db/schema.ts` and
 * the `book_slot` function from migration 0001. Supplying this to the Supabase
 * clients is what makes `.from(...)` and `.rpc(...)` type-safe instead of `any`.
 *
 * Keep in sync with the Drizzle schema — that remains the source of truth.
 */

export type UserRole = "client" | "instructor" | "admin";
export type SlotStatus = "open" | "booked";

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
          // GENERATED ALWAYS AS (headline || ' ' || bio). Readable, never
          // writable — hence Row only. This is the column the directory's
          // free-text filter targets, backed by a trigram index.
          search_text: string | null;
        };
        // `is_published` is intentionally absent from Insert and Update:
        // `authenticated` holds no column privilege for it. Publishing goes
        // through the set_instructor_published RPC.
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
        };
        // `status` is absent from Insert and Update by design: `authenticated`
        // has no column privilege for it, and book_slot() is the only writer.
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
        };
        // No Update type in practice: Phase 0 grants INSERT and SELECT only.
        Insert: {
          id?: string;
          slot_id: string;
          client_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          slot_id?: string;
          client_id?: string;
          created_at?: string;
        };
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
      /** Atomic booking. Returns 'ok' | 'already_taken' | 'slot_not_found' | 'not_authenticated'. */
      book_slot: {
        Args: { p_slot_id: string };
        Returns: string;
      };
      /**
       * Admin publish/unpublish. The only path that writes is_published —
       * `authenticated` holds no column privilege for it.
       * Returns 'ok' | 'forbidden' | 'not_found' | 'incomplete_listing'.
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
    };
    Enums: {
      user_role: UserRole;
      slot_status: SlotStatus;
    };
    CompositeTypes: Record<never, never>;
  };
};

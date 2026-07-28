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
          role: UserRole;
          created_at: string;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          role?: UserRole;
          created_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          role?: UserRole;
          created_at?: string;
        };
        Relationships: [];
      };
      instructors: {
        Row: {
          id: string;
          profile_id: string;
          headline: string;
          bio: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          headline: string;
          bio: string;
        };
        Update: {
          id?: string;
          profile_id?: string;
          headline?: string;
          bio?: string;
        };
        Relationships: [
          {
            foreignKeyName: "instructors_profile_id_profiles_id_fk";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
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
        Insert: {
          id?: string;
          instructor_id: string;
          starts_at: string;
          ends_at: string;
          status?: SlotStatus;
        };
        Update: {
          id?: string;
          instructor_id?: string;
          starts_at?: string;
          ends_at?: string;
          status?: SlotStatus;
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
    };
    Enums: {
      user_role: UserRole;
      slot_status: SlotStatus;
    };
    CompositeTypes: Record<never, never>;
  };
};

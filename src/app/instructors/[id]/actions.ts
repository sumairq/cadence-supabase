"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

/**
 * Outcomes of a booking attempt. These mirror the return values of the
 * `book_slot(uuid)` Postgres function, plus a client-side transport failure.
 */
export type BookingOutcome =
  | "booked"
  | "already_taken"
  | "not_authenticated"
  | "slot_not_found"
  | "error";

export type BookingResult = {
  outcome: BookingOutcome;
  message: string;
};

/** Values `book_slot()` can return. */
const RPC_RESULTS = [
  "ok",
  "already_taken",
  "not_authenticated",
  "slot_not_found",
] as const;

type RpcResult = (typeof RPC_RESULTS)[number];

function isRpcResult(value: unknown): value is RpcResult {
  return (
    typeof value === "string" &&
    (RPC_RESULTS as readonly string[]).includes(value)
  );
}

/**
 * Books a slot for the signed-in user.
 *
 * The entire mutation happens inside the `book_slot` Postgres function, which
 * runs as ONE transaction: INSERT into bookings, then UPDATE the slot status.
 * Double-booking is rejected by the UNIQUE(slot_id) constraint — there is no
 * check-then-insert here or in SQL, and no client-side availability guard is
 * treated as authoritative.
 *
 * The call goes through the user's own Supabase session, so `auth.uid()` inside
 * the function is the real caller and RLS applies. The service role is never
 * used on this path.
 */
export async function bookSlot(slotId: string): Promise<BookingResult> {
  if (typeof slotId !== "string" || slotId.length === 0) {
    return { outcome: "error", message: "No slot was specified." };
  }

  const supabase = await createClient();

  // Server Actions are reachable by direct POST, so re-check auth here rather
  // than trusting the UI. book_slot() checks again in SQL regardless.
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      outcome: "not_authenticated",
      message: "Please sign in to book a session.",
    };
  }

  const { data, error } = await supabase.rpc("book_slot", {
    p_slot_id: slotId,
  });

  if (error) {
    console.error("book_slot RPC failed", {
      code: error.code,
      message: error.message,
    });
    return {
      outcome: "error",
      message: "Something went wrong booking that slot. Please try again.",
    };
  }

  if (!isRpcResult(data)) {
    console.error("book_slot returned an unexpected value", { data });
    return {
      outcome: "error",
      message: "Something went wrong booking that slot. Please try again.",
    };
  }

  // The slot list is scoped to open slots, so refresh it either way: on success
  // the slot is now booked, and on a lost race it was already gone. Revalidate
  // the instructor segment as a layout so every /instructors/[id] page is hit.
  revalidatePath("/instructors/[id]", "page");

  switch (data) {
    case "ok":
      return {
        outcome: "booked",
        message: "Booked. This session is yours.",
      };
    case "already_taken":
      return {
        outcome: "already_taken",
        message: "That slot was just taken by someone else.",
      };
    case "slot_not_found":
      return {
        outcome: "slot_not_found",
        message: "That slot no longer exists.",
      };
    case "not_authenticated":
      return {
        outcome: "not_authenticated",
        message: "Please sign in to book a session.",
      };
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveOrigin } from "@/lib/site-url";
import { formatSlot } from "@/lib/format";
import { stripeConfigured } from "@/lib/stripe/server";
import { createCheckoutSession } from "@/lib/stripe/checkout";
import type {
  BookSlotResult,
  BookSlotStatus,
} from "@/lib/supabase/database.types";

/**
 * Outcomes of a booking attempt. These mirror the statuses `book_slot(uuid)`
 * reports, plus a client-side transport failure.
 *
 * Note `held` rather than `booked`: as of Phase 2 this action reserves the
 * slot, it does not complete the sale. The slot becomes 'booked' only when the
 * verified Stripe webhook says the money arrived.
 */
export type BookingOutcome =
  | "held"
  | "already_taken"
  | "not_authenticated"
  | "slot_not_found"
  | "instructor_unavailable"
  | "error";

export type BookingResult = {
  outcome: BookingOutcome;
  message: string;
  /**
   * Present only when the hold succeeded. Checkout (CP4) needs it for the
   * session metadata and the Stripe idempotency key.
   */
  bookingId?: string;
  amountCents?: number;
};

const RPC_STATUSES: readonly BookSlotStatus[] = [
  "ok",
  "already_taken",
  "not_authenticated",
  "slot_not_found",
  "instructor_unavailable",
  "amount_below_minimum",
];

/**
 * book_slot() returns jsonb, which arrives as a plain value rather than
 * something PostgREST has validated for us — so narrow it rather than trusting
 * the declared type.
 */
function parseRpcResult(value: unknown): BookSlotResult | null {
  if (typeof value !== "object" || value === null) return null;
  const status = (value as { status?: unknown }).status;
  if (!RPC_STATUSES.includes(status as BookSlotStatus)) return null;
  return value as BookSlotResult;
}

/**
 * Places a 15-minute HOLD on a slot for the signed-in user.
 *
 * The entire mutation happens inside the `book_slot` Postgres function, which
 * runs as ONE transaction: INSERT into bookings as 'pending', then UPDATE the
 * slot to 'held'. Double-booking is rejected by the unique index on
 * bookings(slot_id) WHERE payment_status <> 'failed' — there is no
 * check-then-insert here or in SQL, and no client-side availability guard is
 * treated as authoritative.
 *
 * The price comes back from the database, computed there from the instructor's
 * rate and the slot's duration. Nothing the client sends participates in it,
 * and this action never accepts an amount as input.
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

  const result = parseRpcResult(data);
  if (!result) {
    console.error("book_slot returned an unexpected value", { data });
    return {
      outcome: "error",
      message: "Something went wrong booking that slot. Please try again.",
    };
  }

  // The slot list is scoped to open slots, so refresh it either way: on success
  // the slot is now held, and on a lost race it was already gone.
  //
  // The `(app)` route group belongs in this string even though it never appears
  // in a URL. With type "page" the argument is matched against the page's own
  // implicit cache tag, and app-paths keys keep their route groups — the build
  // manifest lists this route as "/(app)/instructors/[id]/page". Dropping the
  // group here fails silently: no error, just a slot list that stays stale
  // after a booking.
  revalidatePath("/(app)/instructors/[id]", "page");

  // Assigned only on the success path, then acted on after the switch —
  // redirect() signals by throwing, and throwing out of a switch arm that the
  // compiler believes returns a BookingResult is needlessly hard to read.
  let checkoutUrl: string | null = null;

  switch (result.status) {
    case "ok": {
      const held: BookingResult = {
        outcome: "held",
        message: "Slot reserved for 15 minutes. Complete payment to confirm.",
        bookingId: result.booking_id,
        amountCents: result.amount_cents,
      };

      if (!result.booking_id || result.amount_cents === undefined) {
        // book_slot() always returns both alongside 'ok'; if it somehow did
        // not, holding the slot without a way to pay for it is the wrong
        // outcome to report as success.
        console.error("book_slot returned ok without a booking", { result });
        return {
          outcome: "error",
          message: "Something went wrong reserving that slot. Please try again.",
        };
      }

      const checkout = await startCheckout({
        supabase,
        slotId,
        bookingId: result.booking_id,
        amountCents: result.amount_cents,
        clientEmail: user.email ?? undefined,
      });

      // Failure to reach Stripe does not undo the hold — it lapses on its own
      // in 15 minutes, and the sweeper marks the booking failed. Reporting the
      // hold honestly is better than pretending nothing happened.
      if ("error" in checkout) {
        return { ...held, message: checkout.error };
      }

      checkoutUrl = checkout.url;
      break;
    }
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
    case "instructor_unavailable":
      return {
        outcome: "instructor_unavailable",
        message: "This instructor is not accepting bookings right now.",
      };
    case "amount_below_minimum":
      // Stripe will not take a charge under 50 cents. Caught in SQL before a
      // hold is placed, so there is nothing to unwind here.
      return {
        outcome: "error",
        message: "This session is priced too low to be booked online.",
      };
  }

  // Hand the browser to Stripe. Outside the switch and outside any try/catch,
  // because redirect() works by throwing a NEXT_REDIRECT signal.
  redirect(checkoutUrl);
}

type StartCheckoutArgs = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  slotId: string;
  bookingId: string;
  amountCents: number;
  clientEmail: string | undefined;
};

/**
 * Turns a held slot into a Stripe payment page.
 *
 * Everything it needs about the instructor is read through the CALLER's
 * session, so RLS decides what is visible. That is not merely tidy: the embed
 * below resolves through slots_select_booked_by_me, which only admits a slot
 * the caller actually holds — so this cannot be used to enumerate other
 * people's slots or instructors' Stripe account ids.
 */
async function startCheckout(
  args: StartCheckoutArgs,
): Promise<{ url: string } | { error: string }> {
  if (!stripeConfigured()) {
    return {
      error:
        "Slot reserved for 15 minutes, but online payment is unavailable on this deployment.",
    };
  }

  // Single string literal — postgrest-js parses it at the type level, and
  // concatenation widens it to `string`, degrading every field.
  const { data: slot, error } = await args.supabase
    .from("availability_slots")
    .select(
      "id, starts_at, ends_at, held_until, instructors(id, stripe_account_id, charges_enabled, profiles(full_name))",
    )
    .eq("id", args.slotId)
    .maybeSingle();

  if (error || !slot) {
    console.error("checkout: could not read the held slot", {
      slotId: args.slotId,
      message: error?.message,
    });
    return { error: "Slot reserved, but checkout could not be prepared." };
  }

  const instructor = slot.instructors;
  if (!instructor?.stripe_account_id || !instructor.charges_enabled) {
    // book_slot() already refuses this, so reaching here means the account was
    // disabled between the hold and now.
    return { error: "Slot reserved, but this instructor cannot take payment." };
  }

  if (!slot.held_until) {
    return { error: "Slot reserved, but the reservation could not be read." };
  }

  try {
    const session = await createCheckoutSession({
      bookingId: args.bookingId,
      slotId: args.slotId,
      instructorId: instructor.id,
      stripeAccountId: instructor.stripe_account_id,
      amountCents: args.amountCents,
      heldUntil: new Date(slot.held_until),
      instructorName: instructor.profiles?.full_name ?? "your instructor",
      sessionLabel: formatSlot(slot.starts_at, slot.ends_at),
      clientEmail: args.clientEmail,
      origin: await resolveOrigin(),
    });
    return { url: session.url };
  } catch (caught) {
    console.error("checkout: Stripe session creation failed", {
      bookingId: args.bookingId,
      message: caught instanceof Error ? caught.message : String(caught),
    });
    return { error: "Slot reserved, but Stripe could not open checkout." };
  }
}

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { bookSlot, type BookingOutcome } from "./actions";

/**
 * The bookable hours, grouped by day.
 *
 * Laid out as columns that line up with the ribbon above it, so the two read as
 * one instrument: the ribbon shows the shape of the week, this gives you the
 * hours themselves. Time order within a column rather than clock position,
 * because a mark positioned on a 06:00-22:00 axis is three pixels tall and a
 * three-pixel button is not a button. The ribbon keeps the clock; this keeps
 * the targets.
 *
 * Everything here is pre-formatted on the server (see toSlotView) so the server
 * and client render byte-identical strings and no hydration mismatch is
 * possible. Formatting a date in the browser's zone would guarantee one.
 */

/** Pre-formatted on the server so server and client render identically. */
export type SlotView = {
  id: string;
  day: string;
  time: string;
};

type Confirmation = {
  outcome: BookingOutcome;
  message: string;
  slotLabel: string;
};

export function SlotList({ slots }: { slots: SlotView[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pendingSlotId, setPendingSlotId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  // Grouped by the day label the server already produced, preserving the
  // query's time ordering — Map keeps insertion order.
  const byDay = new Map<string, SlotView[]>();
  for (const slot of slots) {
    const bucket = byDay.get(slot.day);
    if (bucket) bucket.push(slot);
    else byDay.set(slot.day, [slot]);
  }

  function handleBook(slot: SlotView) {
    setPendingSlotId(slot.id);
    setConfirmation(null);

    startTransition(async () => {
      const result = await bookSlot(slot.id);
      const slotLabel = `${slot.day}, ${slot.time}`;

      setConfirmation({
        outcome: result.outcome,
        message: result.message,
        slotLabel,
      });
      setPendingSlotId(null);

      // The success path never reaches here: a completed hold redirects the
      // browser to Stripe. Anything that comes back is either a rejection or a
      // hold that could not be turned into a payment page.
      if (result.outcome === "held") {
        toast.warning(result.message, { description: slotLabel });
      } else {
        toast.error(result.message, { description: slotLabel });
      }

      // Re-fetch the open slots so a taken slot drops out of the list.
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {confirmation?.outcome === "already_taken" ? (
        <TakenPanel
          confirmation={confirmation}
          // The list has already been refreshed by the time this renders, so
          // the taken hour is gone from it and these are genuinely free.
          alternatives={slots.slice(0, 3)}
          onPick={handleBook}
          pendingSlotId={pendingSlotId}
        />
      ) : (
        // "held" deliberately renders nothing here. router.refresh() has just
        // put the hold panel at the top of the page, which says the same thing
        // and counts down; printing a second static copy of it below the
        // ribbon was saying it twice and disagreeing about the detail.
        confirmation &&
        confirmation.outcome !== "held" && (
          <ConfirmationBanner confirmation={confirmation} />
        )
      )}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[...byDay.entries()].map(([day, daySlots]) => (
          <li
            key={day}
            className="rounded-a border border-a-rule bg-a-surface p-3"
          >
            <h3 className="text-a-caption tracking-label text-a-ink-faint uppercase">
              {day}
            </h3>

            <ul className="mt-2 space-y-1.5">
              {daySlots.map((slot) => {
                const isThisPending = pendingSlotId === slot.id;
                // Only the clicked row is disabled. Disabling every button
                // while one is in flight — which this did — reads as the whole
                // page breaking, and makes a second choice impossible when the
                // first turns out to be taken.
                return (
                  <li key={slot.id}>
                    <button
                      type="button"
                      onClick={() => handleBook(slot)}
                      disabled={isThisPending}
                      aria-label={`Book and pay for ${slot.day} at ${slot.time}`}
                      className="flex w-full items-center justify-between gap-2 rounded-a border border-a-rule px-2.5 py-2 text-left transition-colors hover:border-a-brand hover:bg-a-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus disabled:cursor-progress disabled:opacity-60"
                    >
                      <span className="tnum text-a-ui text-a-ink">
                        {slot.time}
                      </span>
                      <span className="shrink-0 text-a-caption text-a-ink-muted">
                        {isThisPending ? "Reserving…" : "Book"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Someone else got there first.
 *
 * This is the one moment where the architecture is visible from the outside, so
 * it gets said plainly rather than dressed up as an error. Two people pressed
 * Book on the same hour; a partial unique index on bookings(slot_id) let
 * exactly one INSERT through and rejected the other with a 23505. No application
 * code arbitrated it, which is precisely why the outcome can be trusted.
 *
 * It is not styled as a failure, because nothing failed — the system did the one
 * thing it exists to do. The recovery is the point: the next free hours are
 * offered right here, so losing a race costs one click rather than a scroll back
 * up the page to work out what is still available.
 */
function TakenPanel({
  confirmation,
  alternatives,
  onPick,
  pendingSlotId,
}: {
  confirmation: Confirmation;
  alternatives: SlotView[];
  onPick: (slot: SlotView) => void;
  pendingSlotId: string | null;
}) {
  return (
    <div
      role="status"
      data-testid="booking-rejected"
      className="rounded-a border border-a-rule-strong bg-a-surface p-4"
    >
      <p className="text-a-ui font-medium text-a-ink">
        {confirmation.slotLabel} was taken while you were deciding
      </p>
      <p className="mt-1 max-w-prose text-a-caption text-a-ink-muted">
        Two people can press Book on the same hour at the same instant. The
        database accepts exactly one and refuses the second — that is what keeps
        an hour from being sold twice. Nothing was charged.
      </p>

      {alternatives.length > 0 && (
        <>
          <p className="mt-3 text-a-caption tracking-label text-a-ink-faint uppercase">
            Still free
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {alternatives.map((slot) => (
              <li key={slot.id}>
                <button
                  type="button"
                  onClick={() => onPick(slot)}
                  disabled={pendingSlotId === slot.id}
                  className="rounded-a border border-a-rule px-2.5 py-1.5 text-a-caption text-a-ink transition-colors hover:border-a-brand hover:bg-a-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus disabled:cursor-progress disabled:opacity-60"
                >
                  <span className="tnum">{slot.time}</span>
                  <span className="text-a-ink-muted"> · {slot.day}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ConfirmationBanner({ confirmation }: { confirmation: Confirmation }) {
  // A returned "held" is only partial success — the slot is reserved but no
  // payment page opened — so it is styled as a warning, not a confirmation.
  const held = confirmation.outcome === "held";

  return (
    <div
      role="status"
      data-testid={held ? "booking-held" : "booking-rejected"}
      className={
        held
          ? "rounded-a border border-a-honey/50 bg-a-honey/10 px-4 py-3"
          : "rounded-a border border-destructive/40 bg-destructive/10 px-4 py-3"
      }
    >
      <p
        className={`text-a-ui font-medium ${held ? "text-a-ink" : "text-destructive"}`}
      >
        {confirmation.message}
      </p>
      <p className="text-a-caption text-a-ink-muted">{confirmation.slotLabel}</p>
    </div>
  );
}

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { bookSlot, type BookingOutcome } from "./actions";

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
  const [isPending, startTransition] = useTransition();
  const [pendingSlotId, setPendingSlotId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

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

      if (result.outcome === "booked") {
        toast.success(result.message, { description: slotLabel });
      } else {
        toast.error(result.message, { description: slotLabel });
      }

      // Re-fetch the open slots so a taken slot drops out of the list.
      router.refresh();
    });
  }

  if (slots.length === 0) {
    return (
      <div className="space-y-4">
        {confirmation && <ConfirmationBanner confirmation={confirmation} />}
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No open slots right now.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {confirmation && <ConfirmationBanner confirmation={confirmation} />}

      <ul className="space-y-3">
        {slots.map((slot) => {
          const isThisPending = pendingSlotId === slot.id;
          return (
            <li key={slot.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div>
                    <p className="font-medium">{slot.day}</p>
                    <p className="text-sm text-muted-foreground">{slot.time}</p>
                  </div>
                  <Button
                    onClick={() => handleBook(slot)}
                    disabled={isPending}
                    aria-label={`Book ${slot.day} at ${slot.time}`}
                  >
                    {isThisPending ? "Booking…" : "Book"}
                  </Button>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ConfirmationBanner({ confirmation }: { confirmation: Confirmation }) {
  const booked = confirmation.outcome === "booked";

  return (
    <div
      role="status"
      data-testid={booked ? "booking-success" : "booking-rejected"}
      className={
        booked
          ? "rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3"
          : "rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3"
      }
    >
      <p
        className={
          booked
            ? "font-medium text-emerald-700 dark:text-emerald-400"
            : "font-medium text-destructive"
        }
      >
        {confirmation.message}
      </p>
      <p className="text-sm text-muted-foreground">{confirmation.slotLabel}</p>
    </div>
  );
}

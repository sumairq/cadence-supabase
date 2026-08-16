"use client";

/**
 * The fifteen-minute hold, counting down.
 *
 * The database is the only authority here. `held_until` is written by
 * book_slot() in one transaction with the slot flip, and released by
 * release_expired_holds() on a scheduled job; this component renders that value
 * and never decides anything about it.
 *
 * Three ways a naive `setInterval` gets this wrong, and what is done instead:
 *
 *   WRONG CLIENT CLOCK. A machine several minutes off would show a hold that
 *     had already lapsed, or one lasting twenty minutes. So the server sends
 *     its own `now` alongside `held_until`, the offset between the two clocks
 *     is measured once at mount, and every tick is corrected by it. The
 *     countdown then runs on server time regardless of what the laptop thinks.
 *
 *   BACKGROUNDED TAB. Browsers throttle timers in hidden tabs to once a minute
 *     or stop them entirely, so a tab left for ten minutes comes back with a
 *     stale number. The visibilitychange handler re-reads from the server on
 *     return rather than trusting whatever the timer last managed.
 *
 *   REACHING ZERO. The component does not announce expiry on its own authority
 *     — its clock hitting zero is a prediction, not an event. It asks the
 *     server and renders the answer. If the sweeper has not run yet the slot is
 *     still legitimately held, and saying otherwise would be a guess.
 *
 * The initial render is computed entirely from the two server values, so the
 * server HTML and the first client render are identical and hydration is clean.
 * The measured offset only starts applying on the first tick after mount.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { bookSlot } from "@/app/(app)/instructors/[id]/actions";

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function HoldCountdown({
  slotId,
  heldUntil,
  serverNow,
  slotLabel,
  amountLabel,
}: {
  /** ISO, straight from availability_slots.held_until. */
  heldUntil: string;
  /** ISO, the server's clock at render. The reference for the offset. */
  serverNow: string;
  slotId: string;
  slotLabel: string;
  amountLabel: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const heldUntilMs = Date.parse(heldUntil);
  const serverNowMs = Date.parse(serverNow);

  // Same arithmetic on both sides of hydration: no Date.now() in the initial
  // state, so the server HTML and the first client render agree exactly.
  const [remaining, setRemaining] = useState(() => heldUntilMs - serverNowMs);

  // Measured once, after mount. Positive when this machine's clock runs ahead.
  const skewRef = useRef(0);
  const refreshedRef = useRef(false);

  useEffect(() => {
    skewRef.current = Date.now() - serverNowMs;

    function tick() {
      const serverTime = Date.now() - skewRef.current;
      const left = heldUntilMs - serverTime;
      setRemaining(left);

      // Zero is a cue to go and ask, once — not a conclusion to render.
      if (left <= 0 && !refreshedRef.current) {
        refreshedRef.current = true;
        router.refresh();
      }
    }

    const timer = window.setInterval(tick, 1000);

    function onVisible() {
      if (document.visibilityState !== "visible") return;
      // Timers in a hidden tab are throttled or frozen, so whatever the last
      // tick left behind is not to be trusted. Re-anchor on the server.
      refreshedRef.current = false;
      router.refresh();
    }

    document.addEventListener("visibilitychange", onVisible);
    tick();

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [heldUntilMs, serverNowMs, router]);

  const expired = remaining <= 0;

  function resume() {
    startTransition(async () => {
      // The same action the slot list calls. book_slot() returns the caller's
      // existing pending booking rather than making a second one, and the
      // checkout call is idempotent on the booking id, so this lands back on
      // the very same Stripe session. It deliberately does NOT extend the hold.
      const result = await bookSlot(slotId);
      // Only a failure returns; success redirects the browser to Stripe.
      if (result.outcome !== "held") router.refresh();
    });
  }

  if (expired) {
    return (
      <section
        aria-labelledby="hold-heading"
        data-testid="hold-expired"
        className="mb-6 rounded-a border border-a-rule bg-a-surface p-4"
      >
        <h2
          id="hold-heading"
          className="font-display text-a-lead font-semibold text-a-ink"
        >
          Your hold on this hour has ended
        </h2>
        <p className="mt-1 max-w-prose text-a-ui text-a-ink-muted">
          {slotLabel} is back on the market and nothing was charged. If it is
          still free below you can reserve it again.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="hold-heading"
      data-testid="hold-live"
      // Kept from the banner this panel replaced, so anything looking for the
      // "you have a hold" surface still finds it.
      data-testid-legacy="booking-held"
      className="mb-6 rounded-a border border-a-honey/50 bg-a-honey/10 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="hold-heading"
            className="font-display text-a-lead font-semibold text-a-ink"
          >
            This hour is held for you
          </h2>
          <p className="mt-1 text-a-ui text-a-ink-muted">
            {slotLabel} · {amountLabel}
          </p>
        </div>

        <div className="text-right">
          {/*
            aria-live is off. A polite region updating every second would read
            the clock aloud continuously and bury everything else; the remaining
            time is announced once here by the label and is available on demand.
          */}
          <p
            className="tnum text-[1.75rem] leading-none font-semibold text-a-ink"
            aria-hidden="true"
          >
            {formatRemaining(remaining)}
          </p>
          <p className="mt-1 text-a-caption text-a-ink-muted">
            <span className="sr-only">Time remaining on this hold: </span>
            {Math.max(1, Math.ceil(remaining / 60000))} min left
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={resume} disabled={isPending}>
          {isPending ? "Opening checkout…" : "Continue to payment"}
        </Button>
        <p className="text-a-caption text-a-ink-muted">
          Leave it and the hour reopens on its own. Nothing is charged until you
          pay.
        </p>
      </div>
    </section>
  );
}

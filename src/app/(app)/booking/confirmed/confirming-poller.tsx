"use client";

/**
 * Waits for the webhook, by asking the server again.
 *
 * Mounted only while a booking is `pending`. It calls router.refresh(), which
 * re-runs the page's server component and re-reads the row — so what resolves
 * the page is the database's answer, not anything this component believes. It
 * writes nothing and knows nothing about payments.
 *
 * The interval backs off (2s, then 3s, 4s… capped at 10s) and gives up after
 * two minutes. Both bounds matter: a webhook normally lands in a second or two,
 * so the early polls are the ones that pay off, and a tab left open on this
 * page must not sit there re-rendering forever. When it gives up the page still
 * shows the honest pending state with a link out — it simply stops asking.
 *
 * When the status changes the server renders a different branch, this component
 * unmounts, and the timer is cleared. There is no success path in here to get
 * wrong.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const FIRST_DELAY_MS = 2000;
const MAX_DELAY_MS = 10_000;
const GIVE_UP_AFTER_MS = 120_000;

export function ConfirmingPoller({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  // Stamped in the effect, not in a useRef initializer: an initializer runs
  // during render, and Date.now() during render is impure.
  const startedAt = useRef(0);

  useEffect(() => {
    startedAt.current = Date.now();
    let delay = FIRST_DELAY_MS;
    let timer: number;

    function poll() {
      if (Date.now() - startedAt.current > GIVE_UP_AFTER_MS) {
        setGaveUp(true);
        return;
      }
      router.refresh();
      delay = Math.min(Math.round(delay * 1.4), MAX_DELAY_MS);
      timer = window.setTimeout(poll, delay);
    }

    timer = window.setTimeout(poll, delay);
    return () => window.clearTimeout(timer);
    // bookingId is in the deps so a different booking restarts the clock rather
    // than inheriting the previous one's deadline.
  }, [router, bookingId]);

  if (!gaveUp) return null;

  return (
    <p className="mb-4 rounded-a border border-a-rule bg-a-surface px-3 py-2 text-a-caption text-a-ink-muted">
      Still not confirmed. Payment is not lost — Stripe retries delivery for
      days, and your bookings page will show it once it arrives. Reload to check
      again.
    </p>
  );
}

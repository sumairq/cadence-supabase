"use client";

/**
 * The "next opening" card — a live countdown to the soonest bookable hour.
 *
 * Glass on the dark band: a translucent cream fill with a blurred backdrop, so
 * the photograph behind it stays present rather than being boxed out.
 *
 * The clock is handled the same way the hold countdown is, and for the same
 * reason: the server sends its own `now` alongside the slot time, the offset
 * between the two clocks is measured once after mount, and every tick is
 * corrected by it. A machine several minutes out otherwise advertises an
 * opening that has already passed.
 *
 * It ticks once a minute, not once a second — the handoff asks for minutes,
 * and a per-second timer would redraw sixty times for one visible change.
 */

import { useEffect, useState } from "react";
import Link from "next/link";

/** "27 min", then "4 hr", then "3 days". Terse: it is set at 32px. */
function formatGap(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

export function NextOpening({
  startsAt,
  serverNow,
  instructorId,
  instructorName,
  subject,
}: {
  /** ISO start of the soonest open slot. */
  startsAt: string;
  /** ISO, the server's clock at render — the reference for the offset. */
  serverNow: string;
  instructorId: string;
  instructorName: string;
  subject: string | null;
}) {
  const startsMs = Date.parse(startsAt);
  const serverNowMs = Date.parse(serverNow);

  // No Date.now() in the initial state: the server HTML and the first client
  // render must produce the same string or hydration complains.
  const [remaining, setRemaining] = useState(() => startsMs - serverNowMs);

  useEffect(() => {
    const skew = Date.now() - serverNowMs;
    const tick = () => setRemaining(startsMs - (Date.now() - skew));
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, [startsMs, serverNowMs]);

  return (
    <Link
      href={`/instructors/${instructorId}`}
      className="pointer-events-auto flex shrink-0 flex-col gap-2 rounded-[4px] border border-m-glass-border bg-m-glass px-6 py-[22px] backdrop-blur-[6px] transition-colors hover:bg-m-on-dark/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-on-dark"
    >
      <span className="font-label text-[11px] tracking-[0.14em] text-m-on-dark-faint uppercase">
        Next opening
      </span>
      <span className="tnum font-display text-[32px] leading-none font-bold tracking-[-0.02em] text-m-on-dark">
        {formatGap(remaining)}
      </span>
      <span className="font-body text-[17px] text-m-on-dark-muted">
        {instructorName}
        {subject && <> · {subject.toLowerCase()}</>}
      </span>
    </Link>
  );
}

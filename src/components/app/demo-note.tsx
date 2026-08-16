"use client";

/**
 * The way in.
 *
 * A demo whose front door is locked demonstrates nothing, so this hands over
 * working credentials. See src/lib/demo.ts for why that is a considered
 * position rather than an oversight — briefly: test-mode Stripe, invented
 * people, admin writes refused, and a scheduled restore.
 *
 * Dismissal round-trips through a cookie rather than localStorage, and the
 * server decides whether to render at all. localStorage would mean rendering
 * the note, hydrating, then removing it — a flash and a layout shift on every
 * load after the first. The cookie is read before anything is sent.
 *
 * "Use this account" writes straight into the form fields below. Those inputs
 * are uncontrolled — no value, no onChange, read out of FormData on submit — so
 * assigning .value is how you fill them, not a workaround for React state.
 */

import { useState } from "react";
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  DEMO_TEST_CARD,
  type DemoAccount,
} from "@/lib/demo";

export const DEMO_NOTE_COOKIE = "cadence-demo-note";

export function DemoNote({ dismissed }: { dismissed: boolean }) {
  const [hidden, setHidden] = useState(dismissed);

  if (hidden) return null;

  function dismiss() {
    // A year, path-wide, lax. No expiry would make it a session cookie and the
    // note would come back in every new tab.
    document.cookie = `${DEMO_NOTE_COOKIE}=dismissed; path=/; max-age=31536000; samesite=lax`;
    setHidden(true);
  }

  function use(account: DemoAccount) {
    const email = document.getElementById("email");
    const password = document.getElementById("password");
    if (email instanceof HTMLInputElement) email.value = account.email;
    if (password instanceof HTMLInputElement) {
      password.value = DEMO_PASSWORD;
      password.focus();
    }
  }

  return (
    <aside
      aria-label="Demo access"
      className="w-full max-w-sm rounded-a border border-a-honey/45 bg-a-honey/8 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-a-ui font-semibold text-a-ink">Demo access</h2>
        <button
          type="button"
          onClick={dismiss}
          className="-mr-1 rounded-a px-1.5 py-0.5 text-a-caption text-a-ink-muted transition-colors hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
        >
          Hide
        </button>
      </div>

      <p className="mt-1 text-a-caption text-a-ink-muted">
        Every account shares the password{" "}
        <span className="tnum text-a-ink">{DEMO_PASSWORD}</span>.
      </p>

      <ul className="mt-3 space-y-1.5">
        {DEMO_ACCOUNTS.map((account) => (
          <li
            key={account.email}
            className="flex items-center justify-between gap-3 rounded-a bg-a-surface/70 px-2.5 py-2"
          >
            <div className="min-w-0">
              <p className="truncate text-a-caption font-medium text-a-ink">
                {account.email}
              </p>
              {/* Wraps rather than truncates: the admin line ends on the part
                  that matters ("changes nothing"), so clipping it would cut
                  exactly the reassurance it exists to give. */}
              <p className="text-a-caption text-a-ink-faint">{account.sees}</p>
            </div>
            <button
              type="button"
              onClick={() => use(account)}
              className="shrink-0 rounded-a border border-a-rule-strong px-2 py-1 text-a-caption text-a-ink transition-colors hover:bg-a-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
            >
              Use
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-3 text-a-caption text-a-ink-muted">
        Pay with <span className="tnum text-a-ink">{DEMO_TEST_CARD}</span>, any
        future expiry, any CVC. Stripe is in test mode — no card is ever charged.
      </p>
    </aside>
  );
}

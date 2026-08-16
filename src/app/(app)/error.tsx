"use client";

/**
 * The app's error boundary, covering every route in the group.
 *
 * Written in the interface's voice: what happened, and what to do about it. No
 * apology, because an apology is not information, and no "something went
 * wrong", because that sentence is true of every error ever thrown and
 * therefore says nothing.
 *
 * What it deliberately does not show is `error.message`. Next redacts server
 * error messages in production anyway — what reaches here is a generic string
 * and a digest — so rendering it would either leak internals in development or
 * print a hash at the user in production. The digest is shown separately, small
 * and labelled, because it is the one thing worth quoting in a bug report.
 */

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The server logs its own errors; this catches the client-side ones that
    // would otherwise vanish into a re-render.
    console.error("app route error", error);
  }, [error]);

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-prose flex-1 flex-col justify-center px-gutter py-16"
    >
      <h1 className="font-display text-a-title font-semibold text-a-ink">
        This page didn&apos;t load
      </h1>
      <p className="mt-2 text-a-body text-a-ink-muted">
        The request reached us and failed on the way back. Nothing you did
        caused it, and nothing was charged or booked.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button onClick={reset}>Try again</Button>
        <Button variant="outline" render={<Link href="/instructors" />}>
          Back to instructors
        </Button>
      </div>

      {error.digest && (
        <p className="mt-8 text-a-caption text-a-ink-faint">
          Reference <span className="tnum">{error.digest}</span>
        </p>
      )}
    </main>
  );
}

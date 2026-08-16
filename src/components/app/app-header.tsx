/**
 * App header.
 *
 * The marketing header's close relative — same wordmark, same skip link, same
 * two-sided nav — pulled tighter. Marketing gives the header room because it is
 * the first thing on a long page; here it is furniture above a working surface,
 * so it loses a third of its height and drops to the utility face.
 *
 * Replaces the three hand-rolled headers that used to live inside the directory,
 * the instructor page and the dashboard layout.
 */
import Link from "next/link";
import { signOutAction } from "@/app/(app)/(auth)/actions";
import type { Viewer } from "@/lib/viewer";

export function AppHeader({ viewer }: { viewer: Viewer | null }) {
  return (
    <header className="sticky top-0 z-40 border-b border-a-rule bg-a-canvas/85 backdrop-blur-sm">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-3 focus:z-50 focus:rounded-a focus:bg-a-brand focus:px-3 focus:py-2 focus:text-a-ui focus:text-a-brand-ink"
      >
        Skip to content
      </a>

      <div className="mx-auto flex w-full max-w-page items-center gap-4 px-gutter py-3">
        <Link
          href="/"
          className="font-display text-[1.125rem] font-semibold tracking-tight text-a-ink focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-a-focus"
        >
          Cadence
        </Link>

        {/* These labels are shared with the dashboard tab strip in
            src/app/(app)/dashboard/layout.tsx. One destination, one name —
            keep the two in step. */}
        <nav aria-label="Main" className="flex items-center gap-0.5">
          <HeaderLink href="/instructors">Browse</HeaderLink>
          <HeaderLink href="/dashboard/instructor">Teaching</HeaderLink>
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {viewer ? (
            <>
              <HeaderLink href="/dashboard">Your bookings</HeaderLink>
              {/* A plain form, so signing out needs no client JavaScript. */}
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="rounded-a border border-a-rule px-2.5 py-1.5 text-a-caption text-a-ink-muted transition-colors hover:border-a-rule-strong hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
                >
                  Sign out
                </button>
              </form>
            </>
          ) : (
            <HeaderLink href="/login">Log in</HeaderLink>
          )}
        </div>
      </div>
    </header>
  );
}

function HeaderLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="rounded-a px-2.5 py-1.5 text-a-ui text-a-ink-muted transition-colors hover:bg-a-muted hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
    >
      {children}
    </Link>
  );
}

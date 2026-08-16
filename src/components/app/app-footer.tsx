/**
 * App footer.
 *
 * Deliberately smaller than the marketing footer. That one is a closing
 * argument at the end of a sales page; this one is a rule and two facts under a
 * working surface. It repeats the UTC note because every time on every app
 * screen is UTC, and that is worth saying where the times are.
 */
import Link from "next/link";

export function AppFooter() {
  return (
    <footer className="mt-auto border-t border-a-rule">
      <div className="mx-auto flex w-full max-w-page flex-wrap items-center justify-between gap-x-6 gap-y-3 px-gutter py-6">
        <p className="text-a-caption text-a-ink-faint">
          Payments processed by Stripe. All times shown in UTC.
        </p>

        <nav aria-label="Footer" className="flex items-center gap-4">
          <FooterLink href="/">Home</FooterLink>
          <FooterLink href="/instructors">Browse instructors</FooterLink>
          {/* "Teaching", matching the header and the dashboard tab strip. The
              marketing header still says "Teach" and stays that way: there it
              is an invitation to act, here it names a section you are in. */}
          <FooterLink href="/dashboard/instructor">Teaching</FooterLink>
        </nav>
      </div>
    </footer>
  );
}

function FooterLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="text-a-caption text-a-ink-muted transition-colors hover:text-a-ink focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
    >
      {children}
    </Link>
  );
}

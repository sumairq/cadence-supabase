import Link from "next/link";

/**
 * Marketing header, to the handoff's nav spec.
 *
 * Two-sided by construction: "Browse" and "Teach" carry equal weight, because
 * a marketplace that presents supply as an afterthought gets an afterthought's
 * worth of supply.
 *
 * The handoff draws a static "Log in". This keeps the session-aware third link
 * — a signed-in visitor is shown their dashboard rather than a login form they
 * do not need — which is a behaviour the prototype had no session to express.
 */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-m focus:bg-m-brand focus:px-4 focus:py-2 focus:font-ui focus:text-m-ui focus:text-m-brand-ink"
      >
        Skip to content
      </a>

      {/* 26px 52px, space-between — handoff nav bar. */}
      <div className="mx-auto flex w-full max-w-page items-center justify-between gap-6 px-gutter py-[26px]">
        <Link
          href="/"
          className="font-display text-[23px] font-bold tracking-[-0.02em] text-m-ink focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m-focus"
        >
          Cadence
        </Link>

        <nav aria-label="Main" className="flex items-center gap-6 sm:gap-8">
          <HeaderLink href="/instructors">Browse</HeaderLink>
          <HeaderLink href="/dashboard/instructor">Teach</HeaderLink>
          {signedIn ? (
            <HeaderLink href="/dashboard">Dashboard</HeaderLink>
          ) : (
            <HeaderLink href="/login">Log in</HeaderLink>
          )}
        </nav>
      </div>
    </header>
  );
}

function HeaderLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="font-ui text-[15px] text-m-nav-link transition-colors hover:text-m-honey-ink-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m-focus"
    >
      {children}
    </Link>
  );
}

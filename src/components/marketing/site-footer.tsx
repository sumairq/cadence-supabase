/**
 * Footer, split the same way the product is: learn on one side, teach on the
 * other.
 *
 * Every link points at a route that exists. No about page, no press kit, no
 * terms link to a document nobody has written — an empty link is a worse
 * promise than an absent one.
 */
import Link from "next/link";

const LEARN = [
  { href: "/instructors", label: "Browse instructors" },
  { href: "/signup", label: "Create an account" },
  { href: "/dashboard", label: "Your bookings" },
] as const;

// Payout setup lives on the instructor dashboard itself — /dashboard/instructor
// /connect holds only the Stripe return and refresh handlers, with no page of
// its own, so linking there would 404.
const TEACH = [
  { href: "/signup", label: "Start teaching" },
  { href: "/dashboard/instructor", label: "Instructor dashboard" },
  { href: "/login", label: "Log in" },
] as const;

export function SiteFooter({ instructorCount }: { instructorCount: number }) {
  return (
    <footer className="border-t border-m-rule">
      <div className="mx-auto grid w-full max-w-page gap-10 px-gutter py-14 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-16">
        <div className="max-w-sm">
          <p className="font-display text-[1.375rem] font-semibold tracking-tight text-m-ink">
            Cadence
          </p>
          <p className="mt-2 text-m-ui text-m-ink-muted">
            1:1 sessions with{" "}
            <span className="tnum">{instructorCount}</span> instructors who
            teach for a living. Book an hour that is genuinely free.
          </p>
        </div>

        <FooterColumn heading="Learn" links={LEARN} />
        <FooterColumn heading="Teach" links={TEACH} />
      </div>

      <div className="mx-auto w-full max-w-page px-gutter pb-10">
        <p className="font-ui text-m-caption text-m-ink-faint">
          Payments processed by Stripe. All times shown in UTC.
        </p>
      </div>
    </footer>
  );
}

function FooterColumn({
  heading,
  links,
}: {
  heading: string;
  links: readonly { href: string; label: string }[];
}) {
  return (
    <nav aria-label={heading}>
      <h2 className="font-ui text-m-caption tracking-label text-m-ink-faint uppercase">
        {heading}
      </h2>
      <ul className="mt-3 space-y-2">
        {links.map((link) => (
          <li key={link.label}>
            <Link
              href={link.href}
              className="font-ui text-m-ui text-m-ink-muted transition-colors hover:text-m-ink focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-focus"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

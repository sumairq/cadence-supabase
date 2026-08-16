import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { requireViewer } from "@/lib/viewer";

// Every dashboard is session-dependent and RLS-scoped: never statically cached.
export const dynamic = "force-dynamic";

/**
 * Dashboard chrome.
 *
 * Two navs on this screen, deliberately, and they answer different questions.
 * AppHeader is global — where else can I go in this product. The strip below is
 * sectional — where am I within my account. What was wrong before was not the
 * duplication but the naming: the same destination was "Your bookings" in the
 * header and "My bookings" here, "Teach" there and "Instructor" here. One
 * destination now has one name, and these labels must stay in step with
 * src/components/app/app-header.tsx.
 *
 * The wordmark, the browse link and the sign-out button used to live here too.
 * They are AppHeader's job now that this route group supplies one.
 *
 * The nav hides links a viewer has no use for. That is presentation, not
 * protection — someone who types /dashboard/admin still reaches the route. What
 * stops them seeing anything is RLS: the admin queries return zero rows for a
 * non-admin session. See scripts/verify-dashboards.ts, which asserts exactly
 * that with no Next server in the picture at all.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const viewer = await requireViewer("/dashboard");

  const links: { href: string; label: string }[] = [
    { href: "/dashboard", label: "Your bookings" },
    { href: "/dashboard/instructor", label: "Teaching" },
  ];
  if (viewer.isAdmin) {
    links.push({ href: "/dashboard/admin", label: "Admin" });
  }

  return (
    <main id="main" className="mx-auto w-full max-w-page px-gutter py-10">
      <header className="mb-6">
        <h1 className="font-display text-a-display font-semibold tracking-tight text-a-ink">
          {viewer.fullName ?? "Your account"}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-a-ui text-a-ink-muted">
          {viewer.email}
          {/* Clients are the default, so saying "client" here would be noise.
              An instructor or admin badge is information. */}
          {viewer.role !== "client" && <Badge>{viewer.role}</Badge>}
        </p>
      </header>

      <nav
        className="mb-7 flex gap-1 border-b border-a-rule"
        aria-label="Dashboard sections"
      >
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="-mb-px rounded-t-a border-b-2 border-transparent px-3 py-2 text-a-ui text-a-ink-muted transition-colors hover:border-a-rule-strong hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
          >
            {link.label}
          </Link>
        ))}
      </nav>

      {children}
    </main>
  );
}

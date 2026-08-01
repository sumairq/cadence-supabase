import Link from "next/link";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/app/(auth)/actions";
import { requireViewer } from "@/lib/viewer";

// Every dashboard is session-dependent and RLS-scoped: never statically cached.
export const dynamic = "force-dynamic";

/**
 * Dashboard chrome.
 *
 * The nav below hides links a viewer has no use for. That is presentation, not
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
    { href: "/dashboard", label: "My bookings" },
    { href: "/dashboard/instructor", label: "Instructor" },
  ];
  if (viewer.isAdmin) {
    links.push({ href: "/dashboard/admin", label: "Admin" });
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/instructors"
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            ← Browse instructors
          </Link>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            {viewer.fullName ?? "Your account"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {viewer.email}
            {viewer.role !== "client" && (
              <span className="ml-2 rounded-full bg-foreground/5 px-2 py-0.5 text-xs">
                {viewer.role}
              </span>
            )}
          </p>
        </div>
        <form action={signOutAction}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </header>

      <nav className="mb-8 flex gap-1 border-b" aria-label="Dashboard sections">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:border-foreground/30 hover:text-foreground"
          >
            {link.label}
          </Link>
        ))}
      </nav>

      {children}
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireViewer } from "@/lib/viewer";
import { formatSlot, formatDayWithYear } from "@/lib/format";
import { formatRate } from "@/lib/directory";
import { ActionForm } from "../instructor/action-form";
import { setPublishedAction } from "./actions";

export const metadata: Metadata = { title: "Admin · Cadence" };
export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const viewer = await requireViewer("/dashboard/admin");

  // A redirect, not a security boundary. Every query below is scoped by
  // policies keyed on is_admin(), so a non-admin who bypasses this — by
  // disabling the proxy, or by calling the Data API directly — gets empty
  // result sets rather than someone else's data.
  if (!viewer.isAdmin) {
    redirect("/dashboard");
  }

  const supabase = await createClient();

  const [usersResult, listingsResult, bookingsResult] = await Promise.all([
    // profiles_select_admin
    supabase
      .from("profiles")
      .select("id, full_name, role, created_at")
      .order("created_at", { ascending: false }),
    // instructors_select_admin returns unpublished rows too, which is the
    // whole point of this table.
    supabase
      .from("instructors")
      .select(
        "id, headline, hourly_rate_cents, is_published, category_id, profiles(full_name), categories(name)",
      )
      .order("is_published"),
    // bookings_select_admin
    supabase
      .from("bookings")
      .select(
        "id, created_at, profiles(full_name), availability_slots(starts_at, ends_at, instructors(profiles(full_name)))",
      )
      .order("created_at", { ascending: false }),
  ]);

  const users = usersResult.data ?? [];
  const listings = listingsResult.data ?? [];
  const bookings = bookingsResult.data ?? [];

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="listings">
        <h2 id="listings" className="mb-1 text-lg font-medium">
          Listings
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {listings.filter((l) => l.is_published).length} published ·{" "}
            {listings.filter((l) => !l.is_published).length} draft
          </span>
        </h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Publishing writes a column no role may write directly — it runs
          through the <code className="font-mono">set_instructor_published</code>{" "}
          function, which re-checks admin rights in SQL.
        </p>

        <ul className="flex flex-col gap-2">
          {listings.map((listing) => (
            <li
              key={listing.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10"
            >
              <div className="min-w-0">
                <p className="font-medium">
                  <Link
                    href={`/instructors/${listing.id}`}
                    className="underline underline-offset-4"
                  >
                    {listing.profiles?.full_name ?? "Instructor"}
                  </Link>
                </p>
                <p className="truncate text-sm text-muted-foreground">
                  {listing.headline}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {listing.categories?.name ?? "No category"} ·{" "}
                  {formatRate(listing.hourly_rate_cents)}
                </p>
              </div>

              <div className="flex items-center gap-4">
                <span
                  className={
                    listing.is_published
                      ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400"
                      : "rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400"
                  }
                >
                  {listing.is_published ? "published" : "draft"}
                </span>
                <ActionForm
                  action={setPublishedAction}
                  submitLabel={listing.is_published ? "Unpublish" : "Publish"}
                  pendingLabel="Working…"
                  variant="outline"
                  size="sm"
                  compact
                  hidden={{
                    instructorId: listing.id,
                    published: listing.is_published ? "false" : "true",
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="users">
        <h2 id="users" className="mb-4 text-lg font-medium">
          Users
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {users.length}
          </span>
        </h2>
        <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Joined</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b last:border-0">
                  <td className="px-4 py-3">{user.full_name ?? "—"}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-xs">
                      {user.role}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {formatDayWithYear(user.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Roles are read-only here. <code className="font-mono">profiles.role</code>{" "}
          is writable only by the table owner, so promoting a user is a seed /
          RPC operation rather than a dashboard toggle.
        </p>
      </section>

      <section aria-labelledby="bookings">
        <h2 id="bookings" className="mb-4 text-lg font-medium">
          All bookings
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {bookings.length}
          </span>
        </h2>

        {bookings.length === 0 ? (
          <p className="rounded-lg border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
            No bookings yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {bookings.map((booking) => (
              <li
                key={booking.id}
                className="flex flex-wrap items-baseline justify-between gap-3 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10"
              >
                <span className="text-sm">
                  <span className="font-medium">
                    {booking.profiles?.full_name ?? "Client"}
                  </span>
                  <span className="text-muted-foreground"> booked </span>
                  <span className="font-medium">
                    {booking.availability_slots?.instructors?.profiles
                      ?.full_name ?? "Instructor"}
                  </span>
                </span>
                <span className="text-sm text-muted-foreground">
                  {booking.availability_slots
                    ? formatSlot(
                        booking.availability_slots.starts_at,
                        booking.availability_slots.ends_at,
                      )
                    : "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

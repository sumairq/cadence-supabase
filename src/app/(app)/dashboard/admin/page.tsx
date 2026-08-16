import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireViewer } from "@/lib/viewer";
import { formatSlot, formatDayWithYear } from "@/lib/format";
import { formatRate } from "@/lib/directory";
import { formatMoney, netToInstructorCents, PAYMENT_LABELS } from "@/lib/money";
import { PLATFORM_FEE_BPS } from "@/lib/stripe/server";
import type { PaymentStatus } from "@/lib/supabase/database.types";
import { ActionForm } from "../instructor/action-form";
import { setPublishedAction, refundBookingAction } from "./actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { DEMO_REFUSAL, demoMode } from "@/lib/demo";

export const metadata: Metadata = {
  title: "Admin · Cadence",
  robots: { index: false, follow: true },
};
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

  /**
   * Why the destructive controls below are inert on the demo deployment.
   *
   * Read on the SERVER, where process.env is the deployment's own. This only
   * disables buttons; setPublishedAction and refundBookingAction each refuse
   * again on their own, so a hand-crafted POST gets the same answer. The flag
   * subtracts capability and can never add it — everything here is still
   * gated by is_admin() and the policies underneath.
   *
   * null when the demo is off, which is what makes it an ordinary admin page.
   */
  const demoDisabled = demoMode() ? DEMO_REFUSAL : null;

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
      // Single string literal — postgrest-js parses this at the type level.
      .select(
        "id, created_at, payment_status, amount_cents, application_fee_cents, stripe_payment_intent_id, profiles(full_name), availability_slots(starts_at, ends_at, instructors(profiles(full_name)))",
      )
      .order("created_at", { ascending: false }),
  ]);

  const users = usersResult.data ?? [];
  const listings = listingsResult.data ?? [];
  const bookings = bookingsResult.data ?? [];

  // Settled money only. A 'pending' booking is a hold that may never pay, and
  // a refunded one has gone back out — counting either as revenue would make
  // this table disagree with Stripe.
  const settled = bookings.filter((b) => b.payment_status === "paid");
  const grossCents = settled.reduce((sum, b) => sum + (b.amount_cents ?? 0), 0);
  const feeCents = settled.reduce(
    (sum, b) => sum + (b.application_fee_cents ?? 0),
    0,
  );
  const refundedCents = bookings
    .filter((b) => b.payment_status === "refunded")
    .reduce((sum, b) => sum + (b.amount_cents ?? 0), 0);

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="listings">
        <h2 id="listings" className="mb-1 font-display text-a-title font-semibold text-a-ink">
          Listings
          <span className="tnum ml-2 text-a-ui font-normal text-a-ink-faint">
            {listings.filter((l) => l.is_published).length} published ·{" "}
            {listings.filter((l) => !l.is_published).length} draft
          </span>
        </h2>
        <p className="mb-4 max-w-prose text-a-ui text-a-ink-muted">
          Publishing writes a column no role may write directly — it runs
          through the <code className="font-mono text-a-caption text-a-ink">set_instructor_published</code>{" "}
          function, which re-checks admin rights in SQL.
        </p>

        <ul className="flex flex-col gap-2">
          {listings.map((listing) => (
            <li
              key={listing.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-a border border-a-rule bg-a-surface px-4 py-3"
            >
              <div className="min-w-0">
                <p className="text-a-lead font-medium text-a-ink">
                  <Link
                    href={`/instructors/${listing.id}`}
                    className="rounded-a underline underline-offset-4 transition-colors hover:text-a-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
                  >
                    {listing.profiles?.full_name ?? "Instructor"}
                  </Link>
                </p>
                <p className="truncate text-a-ui text-a-ink-muted">
                  {listing.headline}
                </p>
                <p className="mt-1 text-a-caption text-a-ink-faint">
                  {listing.categories?.name ?? "No category"} ·{" "}
                  {formatRate(listing.hourly_rate_cents)}
                </p>
              </div>

              <div className="flex items-center gap-4">
                <Badge tone={listing.is_published ? "pine" : "honey"}>
                  {listing.is_published ? "published" : "draft"}
                </Badge>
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
                  unavailableReason={demoDisabled}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="users">
        <h2 id="users" className="mb-4 font-display text-a-title font-semibold text-a-ink">
          Users
          <span className="tnum ml-2 text-a-ui font-normal text-a-ink-faint">
            {users.length}
          </span>
        </h2>
        <div className="overflow-x-auto rounded-a border border-a-rule bg-a-surface">
          <table className="w-full text-a-ui">
            <thead className="border-b border-a-rule text-left text-a-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Joined</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b border-a-rule last:border-0">
                  <td className="px-4 py-3">{user.full_name ?? "—"}</td>
                  <td className="px-4 py-3">
                    <Badge>{user.role}</Badge>
                  </td>
                  <td className="px-4 py-3 text-a-ink-muted">
                    {formatDayWithYear(user.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 max-w-prose text-a-caption text-a-ink-faint">
          Roles are read-only here. <code className="font-mono text-a-caption text-a-ink">profiles.role</code>{" "}
          is writable only by the table owner, so promoting a user is a seed /
          RPC operation rather than a dashboard toggle.
        </p>
      </section>

      <section aria-labelledby="bookings">
        <h2 id="bookings" className="mb-1 font-display text-a-title font-semibold text-a-ink">
          Transactions
          <span className="tnum ml-2 text-a-ui font-normal text-a-ink-faint">
            {bookings.length}
          </span>
        </h2>
        <p className="mb-4 max-w-prose text-a-ui text-a-ink-muted">
          Refunding calls Stripe and stops there. The row moves to{" "}
          <em>refunded</em> only when Stripe&apos;s{" "}
          <code className="font-mono text-a-caption text-a-ink">charge.refunded</code> webhook confirms
          it — so this table records what happened, not what was asked for.
        </p>

        <dl className="mb-4 grid gap-x-8 gap-y-2 rounded-a border border-a-rule bg-a-surface p-5 text-a-ui sm:grid-cols-[max-content_1fr]">
          <dt className="text-a-ink-muted">Gross (settled)</dt>
          <dd className="tnum text-a-ink">{formatMoney(grossCents)}</dd>
          <dt className="text-a-ink-muted">
            Platform fee ({PLATFORM_FEE_BPS / 100}%)
          </dt>
          <dd className="tnum text-a-ink">{formatMoney(feeCents)}</dd>
          <dt className="text-a-ink-muted">Net to instructors</dt>
          <dd className="tnum text-a-ink">{formatMoney(grossCents - feeCents)}</dd>
          {refundedCents > 0 && (
            <>
              <dt className="text-a-ink-muted">Refunded</dt>
              <dd className="tnum text-a-ink-muted">−{formatMoney(refundedCents)}</dd>
            </>
          )}
        </dl>

        {bookings.length === 0 ? (
          <EmptyState
            title="No bookings yet"
            body="Every paid session across the marketplace lands here, with its fee split and a refund control."
            action={
              <Button variant="outline" render={<Link href="/instructors" />}>
                View the directory
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-a border border-a-rule bg-a-surface">
            <table className="w-full text-a-ui">
              <thead className="border-b border-a-rule text-left text-a-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Client</th>
                  <th className="px-4 py-3 font-medium">Instructor</th>
                  <th className="px-4 py-3 font-medium">Session</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Gross</th>
                  <th className="px-4 py-3 text-right font-medium">Fee</th>
                  <th className="px-4 py-3 text-right font-medium">Net</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {bookings.map((booking) => (
                  <tr key={booking.id} className="border-b border-a-rule last:border-0">
                    <td className="px-4 py-3">
                      {booking.profiles?.full_name ?? "Client"}
                    </td>
                    <td className="px-4 py-3">
                      {booking.availability_slots?.instructors?.profiles
                        ?.full_name ?? "Instructor"}
                    </td>
                    <td className="px-4 py-3 text-a-ink-muted">
                      {booking.availability_slots
                        ? formatSlot(
                            booking.availability_slots.starts_at,
                            booking.availability_slots.ends_at,
                          )
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={booking.payment_status} />
                    </td>
                    <td className="tnum px-4 py-3 text-right">
                      {formatMoney(booking.amount_cents)}
                    </td>
                    <td className="tnum px-4 py-3 text-right text-a-ink-muted">
                      {formatMoney(booking.application_fee_cents)}
                    </td>
                    <td className="tnum px-4 py-3 text-right">
                      {formatMoney(
                        netToInstructorCents(
                          booking.amount_cents,
                          booking.application_fee_cents,
                        ),
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {booking.payment_status === "paid" &&
                      booking.stripe_payment_intent_id !== null ? (
                        <ActionForm
                          action={refundBookingAction}
                          submitLabel="Refund"
                          pendingLabel="Refunding…"
                          variant="outline"
                          size="sm"
                          compact
                          hidden={{ bookingId: booking.id }}
                          unavailableReason={demoDisabled}
                        />
                      ) : (
                        <span className="text-a-caption text-a-ink-faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/** Payment state, in the palette's vocabulary. See the client dashboard. */
function StatusPill({ status }: { status: PaymentStatus }) {
  const tone =
    status === "paid"
      ? "pine"
      : status === "pending"
        ? "honey"
        : status === "refunded"
          ? "neutral"
          : "spent";

  return <Badge tone={tone}>{PAYMENT_LABELS[status]}</Badge>;
}

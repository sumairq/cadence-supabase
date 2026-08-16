import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireViewer } from "@/lib/viewer";
import { formatSlot } from "@/lib/format";
import { formatMoney, PAYMENT_LABELS } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import type { PaymentStatus } from "@/lib/supabase/database.types";

// "Your bookings", matching the header link and the tab strip.
export const metadata: Metadata = {
  title: "Your bookings · Cadence",
  robots: { index: false, follow: true },
};
export const dynamic = "force-dynamic";

type ClientDashboardProps = {
  // Next.js 16: searchParams is a Promise.
  searchParams: Promise<{ checkout?: string; receipt?: string }>;
};

export default async function ClientDashboardPage({
  searchParams,
}: ClientDashboardProps) {
  await requireViewer("/dashboard");
  const query = await searchParams;
  const supabase = await createClient();

  // No .eq("client_id", …): bookings_select_own already restricts this to the
  // caller's rows. Adding it would be harmless but would imply the filter is
  // what protects the data, which it is not.
  //
  // The embedded slot resolves through slots_select_booked_by_me — without that
  // policy a client could list a booking but not see when it is, because
  // slots_select_open hides a slot the moment it flips to 'booked'. `!inner`
  // makes it a join rather than an optional embed, so a booking whose slot is
  // invisible drops out instead of rendering as a blank row.
  //
  // "now" is sent as a literal for Postgres to resolve, so the split is made
  // against the DATABASE's clock. Reading the clock here instead would be an
  // impure call during render, and would drift from the times the rows hold.
  const selectShape =
    "id, created_at, payment_status, amount_cents, stripe_payment_intent_id, availability_slots!inner(id, starts_at, ends_at, instructors(id, headline, profiles(full_name)))";

  const [upcomingResult, pastResult] = await Promise.all([
    supabase.from("bookings").select(selectShape).gte("availability_slots.starts_at", "now"),
    supabase.from("bookings").select(selectShape).lt("availability_slots.starts_at", "now"),
  ]);

  const error = upcomingResult.error ?? pastResult.error;
  if (error) {
    throw new Error(`Failed to load bookings: ${error.message}`);
  }

  // Sorting is pure, so it stays here: soonest first for upcoming, most recent
  // first for past.
  const byStart = (a: BookingRow, b: BookingRow) =>
    new Date(a.availability_slots.starts_at).getTime() -
    new Date(b.availability_slots.starts_at).getTime();

  const upcoming = [...(upcomingResult.data ?? [])].sort(byStart);
  const past = [...(pastResult.data ?? [])].sort((a, b) => byStart(b, a));

  return (
    <div className="flex flex-col gap-10">
      {/* Checkout now returns to /booking/confirmed, so this branch is
          unreachable from a session created today. It stays because a Session
          minted before a future redeploy still carries the old success_url,
          and a stale banner costs less than a dead end. */}
      {query.checkout === "success" && (
        <p
          role="status"
          className="rounded-a border border-a-pine/40 bg-a-pine-wash px-3 py-2 text-a-ui text-a-pine"
        >
          Payment received. Your session is confirmed once Stripe&apos;s webhook
          lands — refresh in a moment if it still shows as awaiting payment.
        </p>
      )}
      {query.receipt === "unavailable" && (
        <p
          role="status"
          className="rounded-a border border-a-honey/50 bg-a-honey/10 px-3 py-2 text-a-ui text-a-ink"
        >
          No receipt is available for that booking yet.
        </p>
      )}

      <BookingSection
        title="Upcoming"
        bookings={upcoming}
        emptyMessage="No sessions booked yet"
        showBrowseLink
      />
      <BookingSection
        title="Past"
        bookings={past}
        emptyMessage="No past sessions"
      />
    </div>
  );
}

/** `!inner` makes availability_slots non-nullable — it is a join, not an embed. */
type BookingRow = {
  id: string;
  created_at: string;
  payment_status: PaymentStatus;
  amount_cents: number | null;
  stripe_payment_intent_id: string | null;
  availability_slots: {
    id: string;
    starts_at: string;
    ends_at: string;
    instructors: {
      id: string;
      headline: string;
      profiles: { full_name: string | null } | null;
    } | null;
  };
};

function BookingSection({
  title,
  bookings,
  emptyMessage,
  showBrowseLink = false,
}: {
  title: string;
  bookings: BookingRow[];
  emptyMessage: string;
  showBrowseLink?: boolean;
}) {
  return (
    <section aria-labelledby={`section-${title}`}>
      <h2
        id={`section-${title}`}
        className="mb-3 font-display text-a-title font-semibold text-a-ink"
      >
        {title}
        <span className="tnum ml-2 text-a-ui font-normal text-a-ink-faint">
          {bookings.length}
        </span>
      </h2>

      {bookings.length === 0 ? (
        <EmptyState
          title={emptyMessage}
          body={
            showBrowseLink
              ? "Sessions you book will appear here, with the receipt once payment settles."
              : "Sessions move here once their hour has passed."
          }
          action={
            showBrowseLink ? (
              <Button render={<Link href="/instructors" />}>
                Browse instructors
              </Button>
            ) : (
              <Button variant="outline" render={<Link href="/instructors" />}>
                Browse instructors
              </Button>
            )
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {bookings.map((booking) => {
            const slot = booking.availability_slots;
            const instructor = slot.instructors;
            return (
              <li
                key={booking.id}
                className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 rounded-a border border-a-rule bg-a-surface p-4"
              >
                <div className="min-w-0">
                  <p className="text-a-lead font-medium text-a-ink">
                    {instructor ? (
                      <Link
                        href={`/instructors/${instructor.id}`}
                        className="rounded-a underline underline-offset-4 transition-colors hover:text-a-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
                      >
                        {instructor.profiles?.full_name ?? "Instructor"}
                      </Link>
                    ) : (
                      "Instructor"
                    )}
                  </p>
                  {instructor && (
                    <p className="text-a-ui text-a-ink-muted">
                      {instructor.headline}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <p className="tnum text-a-ui text-a-ink">
                    {formatSlot(slot.starts_at, slot.ends_at)}
                  </p>
                  <p className="flex items-center gap-2">
                    <PaymentPill status={booking.payment_status} />
                    <span className="tnum text-a-ui text-a-ink-muted">
                      {formatMoney(booking.amount_cents)}
                    </span>
                  </p>
                  {/* A receipt exists only once money actually moved. */}
                  {booking.stripe_payment_intent_id !== null &&
                    booking.payment_status !== "pending" && (
                      <Link
                        href={`/dashboard/receipt/${booking.id}`}
                        className="rounded-a text-a-caption text-a-ink-muted underline underline-offset-4 transition-colors hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
                      >
                        View receipt
                      </Link>
                    )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Payment state, in the palette's own vocabulary.
 *
 * Was four ad-hoc Tailwind hues (emerald / amber / sky / grey). Badge's tones
 * were named for exactly these states: pine is settled, honey is time-bound and
 * unresolved, spent is over. The words carry the meaning either way — each
 * label reads correctly with no colour at all.
 */
function PaymentPill({ status }: { status: PaymentStatus }) {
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

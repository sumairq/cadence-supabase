/**
 * Where Stripe sends you after paying.
 *
 * READ-ONLY, and that is the whole design. This page never marks a booking
 * paid, never promotes a slot to 'booked', never writes anything at all. The
 * webhook is the only writer of payment state, because it is the only thing
 * that has verified a signature from Stripe. Landing here proves a browser
 * followed a redirect — nothing more. Anyone can type this URL.
 *
 * Which means `pending` is not an edge case, it is the NORMAL first render:
 * Stripe redirects the browser and delivers the webhook independently, and the
 * browser usually wins. So pending gets a real state — "confirming your
 * payment", with a client component that re-reads the server until the webhook
 * lands — rather than a failure or an optimistic lie.
 *
 * The booking is read through the caller's own session, so bookings_select_own
 * scopes it to auth.uid(). Passing somebody else's booking id returns no row
 * and renders the not-found state; there is no ownership check in this file
 * because there does not need to be one.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { ConfirmingPoller } from "./confirming-poller";
import { formatMoney } from "@/lib/money";

// One person's booking. Never indexable.
export const metadata: Metadata = {
  title: "Booking · Cadence",
  robots: { index: false, follow: true },
};

export const dynamic = "force-dynamic";

type ConfirmedPageProps = {
  searchParams: Promise<{ b?: string }>;
};

const stampFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

export default async function BookingConfirmedPage({
  searchParams,
}: ConfirmedPageProps) {
  const bookingId = (await searchParams).b?.trim() ?? "";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/login?next=${encodeURIComponent(`/booking/confirmed?b=${bookingId}`)}`,
    );
  }

  // An absent or malformed id is the same answer as somebody else's id: no row.
  const { data: booking } = bookingId
    ? await supabase
        .from("bookings")
        // Single string literal — postgrest-js derives the row type from it.
        .select(
          "id, payment_status, amount_cents, stripe_payment_intent_id, availability_slots!inner(id, starts_at, ends_at, instructors(id, profiles(full_name)))",
        )
        .eq("id", bookingId)
        .maybeSingle()
    : { data: null };

  if (!booking) {
    return (
      <main
        id="main"
        className="mx-auto w-full max-w-prose flex-1 px-gutter py-16"
      >
        <EmptyState
          title="No booking to show"
          body="That link does not point at a booking on this account. If you have just paid, it will be listed with your other sessions."
          action={
            <Button render={<Link href="/dashboard" />}>
              Go to your bookings
            </Button>
          }
        />
      </main>
    );
  }

  const slot = booking.availability_slots;
  const instructorName =
    slot.instructors?.profiles?.full_name ?? "your instructor";
  const when = `${stampFormat.format(new Date(slot.starts_at))}, ${timeFormat.format(
    new Date(slot.starts_at),
  )}–${timeFormat.format(new Date(slot.ends_at))} UTC`;

  return (
    <main
      id="main"
      className="mx-auto w-full max-w-prose flex-1 px-gutter py-16"
    >
      {booking.payment_status === "pending" && (
        <ConfirmingPoller bookingId={booking.id} />
      )}

      <Panel status={booking.payment_status}>
        <dl className="mt-5 divide-y divide-a-rule border-t border-a-rule">
          <Row label="Session">
            <span className="text-a-ink">{when}</span>
          </Row>
          <Row label="Instructor">
            <span className="text-a-ink">{instructorName}</span>
          </Row>
          <Row label="Amount">
            <span className="tnum text-a-ink">
              {formatMoney(booking.amount_cents)}
            </span>
          </Row>
        </dl>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button render={<Link href="/dashboard" />}>Your bookings</Button>
          {booking.payment_status === "paid" && (
            <Button
              variant="outline"
              render={<Link href={`/dashboard/receipt/${booking.id}`} />}
            >
              View receipt
            </Button>
          )}
          {(booking.payment_status === "failed" ||
            booking.payment_status === "refunded") &&
            slot.instructors && (
              <Button
                variant="outline"
                render={<Link href={`/instructors/${slot.instructors.id}`} />}
              >
                Back to availability
              </Button>
            )}
        </div>
      </Panel>
    </main>
  );
}

/**
 * One panel, four states. Each says what is true right now and what happens
 * next — no state is allowed to be a dead end or a guess.
 */
function Panel({
  status,
  children,
}: {
  status: "pending" | "paid" | "failed" | "refunded";
  children: React.ReactNode;
}) {
  const copy = {
    pending: {
      heading: "Confirming your payment",
      body: "Stripe has your payment and is telling us about it. This page updates itself the moment it lands — usually a few seconds. Your hour is reserved in the meantime.",
      tone: "border-a-honey/50 bg-a-honey/10",
    },
    paid: {
      heading: "Booked",
      body: "Payment received and the hour is yours. It is on your bookings page with the receipt.",
      tone: "border-a-pine/40 bg-a-pine-wash",
    },
    failed: {
      heading: "Payment didn't complete",
      body: "Nothing was charged, and the hour has gone back on the market. You can pick another time.",
      tone: "border-a-rule-strong bg-a-surface",
    },
    refunded: {
      heading: "Refunded",
      body: "This booking was refunded in full. The money returns to your card the way it left it, usually within a few days.",
      tone: "border-a-rule-strong bg-a-surface",
    },
  }[status];

  return (
    <section
      aria-live="polite"
      data-testid={`booking-${status}`}
      className={`rounded-a border p-6 ${copy.tone}`}
    >
      <h1 className="font-display text-a-display font-semibold tracking-tight text-a-ink">
        {copy.heading}
      </h1>
      <p className="mt-2 text-a-body leading-relaxed text-a-ink-muted">
        {copy.body}
      </p>
      {children}
    </section>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-a-ui text-a-ink-muted">{label}</dt>
      <dd className="text-right text-a-ui">{children}</dd>
    </div>
  );
}

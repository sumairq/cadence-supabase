import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { AvailabilityRibbon } from "@/components/availability-ribbon";
import { EmptyState } from "@/components/app/empty-state";
import { HoldCountdown } from "@/components/app/hold-countdown";
import { formatRate } from "@/lib/directory";
import { formatMoney } from "@/lib/money";
import { RIBBON_DAYS, buildRibbon, type OpenSlot } from "@/lib/ribbon";
import { SlotList, type SlotView } from "./slot-list";

// Bounces a signed-out visitor to /login, so a crawler only ever sees a redirect. The directory at /instructors is the indexable surface.
export const metadata: Metadata = {
  title: "Instructor · Cadence",
  robots: { index: false, follow: true },
};

// Session-dependent and RLS-scoped, so never statically cached.
export const dynamic = "force-dynamic";

type InstructorPageProps = {
  // Next.js 16: both are Promises.
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkout?: string }>;
};

const dayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/**
 * 24-hour, no zone suffix. Two deliberate departures from the marketing
 * ribbon's 12-hour labels:
 *
 * "11:00 AM UTC – 12:00 PM UTC" was the previous output. It says UTC twice,
 * wraps onto two lines in a column, and the AM/PM tokens make a stack of times
 * ragged where the whole point of the app scale is that numbers align. The zone
 * is stated once, above the list.
 */
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

function toSlotView(row: { id: string; starts_at: string; ends_at: string }): SlotView {
  const start = new Date(row.starts_at);
  const end = new Date(row.ends_at);
  return {
    id: row.id,
    day: dayFormat.format(start),
    time: `${timeFormat.format(start)}–${timeFormat.format(end)}`,
  };
}

export default async function InstructorPage({
  params,
  searchParams,
}: InstructorPageProps) {
  const { id } = await params;
  // Set by the Checkout Session's cancel_url when a client backs out.
  const checkoutCancelled = (await searchParams).checkout === "cancelled";

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Still behind a session: this page is where booking happens, and the
    // hold, the price and the Checkout Session all need a client id. `next`
    // carries the visitor back here afterwards, so arriving from a marketing
    // link and signing up lands on the instructor they clicked, not the
    // directory.
    redirect(`/login?next=${encodeURIComponent(`/instructors/${id}`)}`);
  }

  // Both queries run as the signed-in user, so RLS decides what comes back.
  //
  // No .eq("is_published", true) here, deliberately — unlike the directory.
  // The policies already say exactly the right thing: a client sees this page
  // only if the listing is published, while the owner and admins can preview
  // an unpublished draft at its real URL.
  //
  // profiles(full_name) resolves now because of profiles_select_published_
  // instructor. Before that policy, RLS correctly hid other users' profiles and
  // this page rendered the placeholder "Instructor" for everyone.
  const { data: instructor, error: instructorError } = await supabase
    .from("instructors")
    // Single string literal — postgrest-js derives the row type from it, and
    // concatenation would widen it to `string` and lose every field.
    .select(
      "id, headline, bio, hourly_rate_cents, languages, location, is_published, profiles(full_name), categories(slug, name)",
    )
    .eq("id", id)
    .maybeSingle();

  if (instructorError) {
    throw new Error(`Failed to load instructor: ${instructorError.message}`);
  }
  if (!instructor) {
    notFound();
  }

  // The slots policy only exposes status = 'open', so held and booked slots are
  // filtered out by the database, not by this query.
  //
  // `starts_at > now()` is NOT redundant with it. slots_select_open carries no
  // time bound for a signed-in user, so without this the page lists hours that
  // have already passed as bookable — and book_slot() would take them, since it
  // has no opinion about the clock either. The predicate belongs here because
  // this is the surface that offers the slot.
  //
  // The upper bound matches the ribbon's window. Without it the ribbon drew
  // seven days while the list underneath offered hours a fortnight out, so the
  // two disagreed about what "open sessions" meant on the same screen.
  const now = new Date();
  const horizon = new Date(now);
  horizon.setUTCDate(horizon.getUTCDate() + RIBBON_DAYS);

  const { data: slotRows, error: slotsError } = await supabase
    .from("availability_slots")
    .select("id, starts_at, ends_at")
    .eq("instructor_id", id)
    .eq("status", "open")
    .gt("starts_at", now.toISOString())
    .lt("starts_at", horizon.toISOString())
    .order("starts_at", { ascending: true });

  if (slotsError) {
    throw new Error(`Failed to load slots: ${slotsError.message}`);
  }

  // Does the viewer already hold an hour with this instructor?
  //
  // Readable without any new policy: bookings_select_own scopes the outer row
  // to auth.uid(), and the slot resolves through slots_select_booked_by_me,
  // which admits any slot the caller has a non-failed booking on — a pending
  // hold qualifies. held_until is in the authenticated column grant, which is
  // how startCheckout() already reads it.
  //
  // No filter on held_until. A lapsed hold whose sweep has not run yet is still
  // 'held' in the database, and the countdown renders that honestly rather than
  // the page pretending the row is not there.
  const { data: hold } = await supabase
    .from("bookings")
    // Single string literal — see the instructor query above.
    .select(
      "id, amount_cents, availability_slots!inner(id, starts_at, ends_at, status, held_until, instructor_id)",
    )
    .eq("payment_status", "pending")
    .eq("availability_slots.instructor_id", id)
    .eq("availability_slots.status", "held")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const instructorName = instructor.profiles?.full_name ?? "Instructor";

  const slots: SlotView[] = (slotRows ?? []).map(toSlotView);

  // The same rows, shaped for the ribbon. instructorName is carried on every
  // slot because the ribbon's accessible list names who each opening is with —
  // on this page that is always the same person, but the type is shared with
  // the directory-wide ribbon where it is not.
  const openSlots: OpenSlot[] = (slotRows ?? []).map((row) => ({
    id: row.id,
    instructorId: id,
    instructorName,
    categorySlug: null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));

  return (
    <main id="main" className="mx-auto w-full max-w-page px-gutter py-10">
      <Link
        href="/instructors"
        className="rounded-a text-a-ui text-a-ink-muted transition-colors hover:text-a-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
      >
        ← All instructors
      </Link>

      {/* Sign-out moved to the shell header shared by the whole (app) group. */}
      <header className="mt-5 mb-6">
        <h1 className="font-display text-a-display font-semibold tracking-tight text-a-ink">
          {instructorName}
        </h1>
        <p className="mt-1 text-a-lead text-a-ink-muted">
          {instructor.headline}
        </p>
      </header>

      {!instructor.is_published && (
        <p
          role="status"
          className="mb-6 rounded-a border border-a-honey/50 bg-a-honey/10 px-3 py-2 text-a-ui text-a-ink"
        >
          This listing is unpublished. Only you and admins can see this page.
        </p>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-12">
        <div className="lg:order-2">
          <dl className="rounded-a border border-a-rule bg-a-surface p-4">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-a-ui text-a-ink-muted">Rate</dt>
              <dd className="tnum text-a-title font-semibold text-a-ink">
                {formatRate(instructor.hourly_rate_cents)}
              </dd>
            </div>

            {instructor.categories && (
              <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-a-rule pt-3">
                <dt className="text-a-ui text-a-ink-muted">Category</dt>
                <dd className="text-a-ui text-a-ink">
                  {instructor.categories.name}
                </dd>
              </div>
            )}
            {instructor.location && (
              <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-a-rule pt-3">
                <dt className="text-a-ui text-a-ink-muted">Location</dt>
                <dd className="text-a-ui text-a-ink">{instructor.location}</dd>
              </div>
            )}
            {instructor.languages.length > 0 && (
              <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-a-rule pt-3">
                <dt className="text-a-ui text-a-ink-muted">Languages</dt>
                <dd className="text-right text-a-ui text-a-ink">
                  {instructor.languages.join(", ")}
                </dd>
              </div>
            )}
          </dl>

          <p className="mt-3 text-a-caption text-a-ink-faint">
            Signed in as {user.email}
          </p>
        </div>

        <div className="lg:order-1">
          <p className="max-w-prose text-a-body leading-relaxed text-a-ink-muted">
            {instructor.bio}
          </p>

          <section aria-labelledby="open-slots" className="mt-9">
            <h2
              id="open-slots"
              className="font-display text-a-title font-semibold text-a-ink"
            >
              Open sessions
            </h2>
            <p className="mt-1 mb-4 text-a-ui text-a-ink-muted">
              The next seven days, in UTC. Pick an hour to reserve it.
            </p>

            {/* The week's shape first, then the hours themselves. The ribbon is
                the same device as the directory card's and the landing page's,
                one scale up: it answers "when is this person generally free?"
                before you start reading individual times. */}
            {openSlots.length > 0 && (
              <div className="mb-6 rounded-a border border-a-rule bg-a-surface p-4">
                <AvailabilityRibbon
                  days={buildRibbon(openSlots, now)}
                  variant="detail"
                  openings={openSlots.slice(0, 6)}
                  label={`${instructorName}: ${openSlots.length} open sessions over the next seven days.`}
                />
              </div>
            )}

            {/* The hold panel replaces the old cancel banner outright: it says
                everything that one said, and says how long is actually left
                rather than "a few more minutes". The banner only survives for
                the case where the viewer came back from a cancelled checkout
                and the hold has already gone. */}
            {hold?.availability_slots?.held_until ? (
              <HoldCountdown
                slotId={hold.availability_slots.id}
                heldUntil={hold.availability_slots.held_until}
                serverNow={now.toISOString()}
                slotLabel={`${dayFormat.format(
                  new Date(hold.availability_slots.starts_at),
                )}, ${timeFormat.format(
                  new Date(hold.availability_slots.starts_at),
                )}–${timeFormat.format(
                  new Date(hold.availability_slots.ends_at),
                )} UTC`}
                amountLabel={formatMoney(hold.amount_cents)}
              />
            ) : (
              checkoutCancelled && (
                <p
                  role="status"
                  className="mb-4 rounded-a border border-a-rule bg-a-surface px-3 py-2 text-a-ui text-a-ink-muted"
                >
                  Payment cancelled, and the hold has since ended. Nothing was
                  charged. Pick another hour below.
                </p>
              )
            )}

            {slots.length === 0 ? (
              <EmptyState
                title="No open hours right now"
                body={`${instructorName} has nothing open in the next seven days. Other instructors${
                  instructor.categories
                    ? ` in ${instructor.categories.name}`
                    : ""
                } may have time this week.`}
                action={
                  <Button
                    variant="outline"
                    render={
                      <Link
                        href={
                          instructor.categories
                            ? `/instructors?category=${instructor.categories.slug}`
                            : "/instructors"
                        }
                      />
                    }
                  >
                    Browse instructors
                  </Button>
                }
              />
            ) : (
              <SlotList slots={slots} />
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

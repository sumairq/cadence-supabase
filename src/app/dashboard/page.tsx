import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireViewer } from "@/lib/viewer";
import { formatSlot } from "@/lib/format";

export const metadata: Metadata = { title: "My bookings · Cadence" };
export const dynamic = "force-dynamic";

export default async function ClientDashboardPage() {
  await requireViewer("/dashboard");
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
    "id, created_at, availability_slots!inner(id, starts_at, ends_at, instructors(id, headline, profiles(full_name)))";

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
      <BookingSection
        title="Upcoming"
        bookings={upcoming}
        emptyMessage="No upcoming sessions."
        showBrowseLink
      />
      <BookingSection
        title="Past"
        bookings={past}
        emptyMessage="Nothing here yet."
      />
    </div>
  );
}

/** `!inner` makes availability_slots non-nullable — it is a join, not an embed. */
type BookingRow = {
  id: string;
  created_at: string;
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
      <h2 id={`section-${title}`} className="mb-4 text-lg font-medium">
        {title}
        <span className="ml-2 text-sm font-normal text-muted-foreground">
          {bookings.length}
        </span>
      </h2>

      {bookings.length === 0 ? (
        <div className="rounded-lg border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
          {emptyMessage}
          {showBrowseLink && (
            <Link
              href="/instructors"
              className="ml-1 underline underline-offset-4"
            >
              Browse instructors
            </Link>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {bookings.map((booking) => {
            const slot = booking.availability_slots;
            const instructor = slot.instructors;
            return (
              <li
                key={booking.id}
                className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-lg bg-card p-4 ring-1 ring-foreground/10"
              >
                <div>
                  <p className="font-medium">
                    {instructor ? (
                      <Link
                        href={`/instructors/${instructor.id}`}
                        className="underline underline-offset-4"
                      >
                        {instructor.profiles?.full_name ?? "Instructor"}
                      </Link>
                    ) : (
                      "Instructor"
                    )}
                  </p>
                  {instructor && (
                    <p className="text-sm text-muted-foreground">
                      {instructor.headline}
                    </p>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {formatSlot(slot.starts_at, slot.ends_at)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

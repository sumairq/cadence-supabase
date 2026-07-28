import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/app/(auth)/actions";
import { SlotList, type SlotView } from "./slot-list";

export const metadata: Metadata = { title: "Instructor · Cadence" };

// Session-dependent and RLS-scoped, so never statically cached.
export const dynamic = "force-dynamic";

type InstructorPageProps = {
  params: Promise<{ id: string }>;
};

const dayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

function toSlotView(row: { id: string; starts_at: string; ends_at: string }): SlotView {
  const start = new Date(row.starts_at);
  const end = new Date(row.ends_at);
  return {
    id: row.id,
    day: dayFormat.format(start),
    time: `${timeFormat.format(start)} – ${timeFormat.format(end)}`,
  };
}

export default async function InstructorPage({ params }: InstructorPageProps) {
  // Next.js 16: params is a Promise.
  const { id } = await params;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // Both queries run as the signed-in user, so RLS decides what comes back.
  const { data: instructor, error: instructorError } = await supabase
    .from("instructors")
    .select("id, headline, bio, profiles(full_name)")
    .eq("id", id)
    .maybeSingle();

  if (instructorError) {
    throw new Error(`Failed to load instructor: ${instructorError.message}`);
  }
  if (!instructor) {
    notFound();
  }

  // The slots policy only exposes status = 'open', so booked slots are
  // filtered out by the database, not by this query.
  const { data: slotRows, error: slotsError } = await supabase
    .from("availability_slots")
    .select("id, starts_at, ends_at")
    .eq("instructor_id", id)
    .order("starts_at", { ascending: true });

  if (slotsError) {
    throw new Error(`Failed to load slots: ${slotsError.message}`);
  }

  const slots: SlotView[] = (slotRows ?? []).map(toSlotView);

  const instructorName = instructor.profiles?.full_name ?? "Instructor";

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <header className="mb-8 flex items-start justify-between gap-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            {instructorName}
          </h1>
          <p className="mt-1 text-muted-foreground">{instructor.headline}</p>
        </div>
        <form action={signOutAction}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </header>

      <p className="mb-10 leading-relaxed text-muted-foreground">
        {instructor.bio}
      </p>

      <section aria-labelledby="open-slots">
        <h2 id="open-slots" className="mb-4 text-lg font-medium">
          Open sessions
        </h2>
        <SlotList slots={slots} />
      </section>

      <p className="mt-8 text-xs text-muted-foreground">
        Signed in as {user.email}
      </p>
    </main>
  );
}

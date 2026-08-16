import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import {
  buildRibbon,
  describeGap,
  fetchCategoryCounts,
  fetchFeaturedInstructors,
  fetchOpenSlots,
} from "@/lib/landing";
import { AvailabilityRibbon } from "@/components/availability-ribbon";
import { CategoryRows } from "@/components/marketing/category-rows";
import { Faq } from "@/components/marketing/faq";
import { HeroSearch } from "@/components/marketing/hero-search";
import { HeroBand } from "@/components/marketing/hero-band";
import { NextOpening } from "@/components/marketing/next-opening";
import { StatsStrip } from "@/components/marketing/stats-strip";
import { HowItWorks } from "@/components/marketing/how-it-works";
import { InstructorCard } from "@/components/marketing/instructor-card";
import { HeroStage, HeroStep } from "@/components/marketing/motion";
import { Section } from "@/components/marketing/section";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { TeachBand } from "@/components/marketing/teach-band";
import { Trust } from "@/components/marketing/trust";

export const metadata: Metadata = {
  title: "Cadence — book an hour with someone who has already done it",
  description:
    "1:1 sessions with instructors who teach for a living. Pick a time that is genuinely open, pay for that session, and it is yours.",
};

// Availability is the subject of the page, so it is read on every request.
// Rendering a cached ribbon would mean advertising slots that are already gone.
export const dynamic = "force-dynamic";

/** Searches worth trying, each one a term the seeded directory really matches. */
const SUGGESTIONS = ["piano", "Spanish", "systems design", "strength"] as const;

/** How many openings the hero ribbon announces to a screen reader. */
const ANNOUNCED_OPENINGS = 6;

/** Cards in the featured grid — two full rows of three at desktop. */
const FEATURED_LIMIT = 6;

export default async function LandingPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // The slot rows are fetched once and reused by every ribbon on the page:
  // the hero's aggregate, each category row, and each instructor card. One
  // query, three readings of it.
  const [slots, categories] = await Promise.all([
    fetchOpenSlots(supabase),
    fetchCategoryCounts(supabase),
  ]);
  const featured = await fetchFeaturedInstructors(
    supabase,
    slots,
    FEATURED_LIMIT,
  );

  const now = new Date();
  const days = buildRibbon(slots, now);
  const nextOpening = slots[0] ?? null;

  const instructorTotal = categories.reduce(
    (total, category) => total + category.instructorCount,
    0,
  );
  const categoryTotal = categories.filter((c) => c.instructorCount > 0).length;

  return (
    <div className="theme-marketing flex min-h-full flex-col">
      <SiteHeader signedIn={user !== null} />

      <main id="main" className="flex-1">
        {/* ---------------------------------------------------------------
            Headline block — handoff: 52px 52px 44px, row, flex-end, gap 56.
            The support paragraph sits on the headline's baseline rather than
            under it, which is what keeps the band directly beneath the type.
            --------------------------------------------------------------- */}
        <div className="mx-auto w-full max-w-page px-gutter pt-[52px] pb-11">
          <HeroStage>
            <div className="flex flex-col items-start gap-8 lg:flex-row lg:items-end lg:gap-14">
              <HeroStep>
                <h1 className="max-w-[820px] font-display text-[clamp(2.5rem,1.2rem+4.2vw,66px)] leading-none font-bold tracking-[-0.032em] text-balance text-m-ink">
                  Book an hour with someone who has{" "}
                  {/* The one italic on the page. Newsreader against Archivo,
                      amber against ink — the sentence turns at exactly the
                      phrase the offer rests on. */}
                  <em className="font-body font-normal text-m-honey-ink italic">
                    already done it.
                  </em>
                </h1>
              </HeroStep>

              <HeroStep>
                <p className="max-w-[290px] font-body text-[19px] leading-[1.5] text-m-ink-muted">
                  1:1 sessions with instructors who teach for a living. Real
                  open times, one payment. No packages, no subscription.
                </p>
              </HeroStep>
            </div>
          </HeroStage>
        </div>

        {/* ---------------------------------------------------------------
            The photo band, full-bleed, with the search and the next opening
            laid over it.

            Deliberately OUTSIDE the hero stage and with no entrance of its
            own. The handoff lists exactly three moving things — the countdown,
            the calendar bar hover, and the loading skeletons — and says of
            this element: "Photo band: static, no parallax." The orchestrated
            arrival stays where it belongs, on the headline.
            --------------------------------------------------------------- */}
        <HeroBand>
          <HeroSearch suggestions={SUGGESTIONS} />

          {nextOpening && (
            <div className="hidden lg:block">
              <NextOpening
                startsAt={nextOpening.startsAt}
                serverNow={now.toISOString()}
                instructorId={nextOpening.instructorId}
                instructorName={nextOpening.instructorName}
                subject={
                  categories.find(
                    (category) => category.slug === nextOpening.categorySlug,
                  )?.name ?? null
                }
              />
            </div>
          )}
        </HeroBand>

        {/* ---------------------------------------------------------------
            Stats strip
            --------------------------------------------------------------- */}
        <StatsStrip
          instructorCount={instructorTotal}
          categoryCount={categoryTotal}
          openSessionCount={slots.length}
        />

        {/* ---------------------------------------------------------------
            Week calendar. The marks still arrive in chronological order —
            that is the CSS keyframe in tokens.css, independent of framer.
            --------------------------------------------------------------- */}
        <section className="mx-auto w-full max-w-page px-gutter pt-12 pb-20">
          <div className="mb-[22px] flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <h2 className="font-label text-[12px] tracking-[0.14em] text-m-ink-faint uppercase">
              This week · open hours
            </h2>
            <p className="font-ui text-[14px] text-m-ink-faint">
              Amber marks a bookable hour
            </p>
          </div>

          <AvailabilityRibbon
            days={days}
            variant="hero"
            openings={slots.slice(0, ANNOUNCED_OPENINGS)}
            label={`Open sessions over the next seven days, ${slots.length} in total.`}
          />

          {/* Below the band's breakpoint the next opening loses its card,
                  so it is restated here rather than dropped — the handoff's
                  own responsive note asks for exactly this. */}
          {nextOpening && (
            <p className="mt-5 font-ui text-[14px] text-m-ink-faint lg:hidden">
              Next opening{" "}
              <span className="tnum">
                {describeGap(now, new Date(nextOpening.startsAt))}
              </span>{" "}
              with{" "}
              <Link
                href={`/instructors/${nextOpening.instructorId}`}
                className="font-medium text-m-ink underline decoration-m-rule-strong underline-offset-4 transition-colors hover:text-m-honey-ink-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-focus"
              >
                {nextOpening.instructorName}
              </Link>
            </p>
          )}
        </section>

        {/* ---------------------------------------------------------------
            Categories
            --------------------------------------------------------------- */}
        <Section
          id="categories"
          label="Browse"
          heading="Every category, and what is actually open in it"
          standfirst="Counts, prices and availability are read from the directory as this page loads."
        >
          <CategoryRows categories={categories} slots={slots} now={now} />
        </Section>

        {/* ---------------------------------------------------------------
            How it works
            --------------------------------------------------------------- */}
        <Section
          id="how"
          label="How it works"
          heading="The same four moments, from both chairs"
          standfirst="Booking a session and teaching one are the same events seen from different sides. Here they are on one timeline."
        >
          <HowItWorks />
        </Section>

        {/* ---------------------------------------------------------------
            Featured instructors
            --------------------------------------------------------------- */}
        <Section
          id="instructors"
          label="Instructors"
          heading="People with time this week"
          standfirst="Ordered by how much of their calendar is still open, so the names here are ones you can actually book."
        >
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map((instructor) => (
              <InstructorCard
                key={instructor.id}
                instructor={instructor}
                slots={slots}
                now={now}
              />
            ))}
          </ul>

          <p className="mt-8">
            <Link
              href="/instructors"
              className="font-ui text-m-ui font-medium text-m-pine underline decoration-m-pine/30 underline-offset-4 transition-colors hover:decoration-m-pine focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-focus"
            >
              See all <span className="tnum">{instructorTotal}</span>{" "}
              instructors
            </Link>
          </p>
        </Section>

        {/* ---------------------------------------------------------------
            Supply side
            --------------------------------------------------------------- */}
        <TeachBand />

        {/* ---------------------------------------------------------------
            Trust
            --------------------------------------------------------------- */}
        {/* The band supplies its own bottom padding, so this only needs the
            smaller gap that a change of ground colour calls for. */}
        <div className="pt-20">
          <Section
            id="trust"
            label="What you can check"
            heading="How your money and your time are handled"
          >
            <Trust />
          </Section>
        </div>

        {/* ---------------------------------------------------------------
            FAQ
            --------------------------------------------------------------- */}
        <Section id="faq" label="Questions" heading="Before you book">
          <Faq />
        </Section>
      </main>

      <SiteFooter instructorCount={instructorTotal} />
    </div>
  );
}

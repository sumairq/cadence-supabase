/**
 * The photo band — the core of the handoff.
 *
 * A full-bleed 340px strip directly under the headline, with the search and
 * the "next opening" card sitting on top of it. Depth on this page comes from
 * the band and its scrim; there are no shadows anywhere in the design.
 *
 * The scrim runs dark-to-light left-to-right precisely because the art
 * direction asks for a subject weighted right — the left stays quiet so the
 * search block on top of it stays legible.
 */
import Image from "next/image";
import type { ReactNode } from "react";

/**
 * The band photograph.
 *
 * Photo: Andrey K (@anamnesis33) on Unsplash, free under the Unsplash License
 * (commercial use, no permission or attribution required — credited here
 * because it costs nothing and is the decent thing to do).
 * https://unsplash.com/photos/aOLDCqOEFDo
 *
 * Chosen against the handoff's art direction — "a wide, low-contrast photo of
 * a lesson in progress, subject weighted to the right so the left side stays
 * quiet under the scrim" — with one extra constraint of our own: NO LEGIBLE
 * FACES. `monogram.tsx` refuses to put stock portraits on seeded instructors
 * because that would read as a claim about real people. A hero photograph is
 * decorative rather than evidential, but a pair of recognisable faces on the
 * landing page still implies "these are our users". Both people here are seen
 * from behind, so the picture shows the act of being taught without asserting
 * anything about who is doing it.
 *
 * Stored pre-cropped at 2400×900 (2.67:1) rather than at the source's native
 * ratio. The band is 340px tall at every width, so anything taller than this
 * is pixels `object-cover` would only throw away; 900px still leaves enough
 * vertical latitude that the hard horizontal crop at 375px lands on the hands
 * rather than on a shoulder.
 *
 * `alt` stays empty because the band is decorative. Every fact it carries —
 * who is free, when, for how much — is in the text on top of it and in the
 * calendar below.
 */
const BAND_IMAGE = { src: "/hero-band.jpg", alt: "" } as const;

export function HeroBand({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label="Search instructors"
      className="relative h-[340px] w-full overflow-hidden bg-m-band"
    >
      {/* `priority` because this is the largest thing above the fold: left to
          lazy-load it becomes the LCP element and arrives late. `sizes` is
          100vw because the band is full-bleed at every breakpoint — without
          it next/image would assume the layout width and serve a source too
          small for a wide display.

          No `placeholder="blur"`: the handoff already specifies what the band
          looks like before the image lands ("must load with a #16151A
          background behind it so the overlay text is legible before/without
          the image"), and `bg-m-band` on the section is exactly that. A blur
          placeholder would replace a designed state with a smeared one. */}
      <Image
        src={BAND_IMAGE.src}
        alt={BAND_IMAGE.alt}
        fill
        priority
        sizes="100vw"
        className="object-cover"
      />

      {/* The scrim. Click-through so it never intercepts the search field. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: "var(--m-scrim)" }}
      />

      {/* Same content column as the rest of the page, vertically centred.
          Click-through as a whole; the search and the card switch pointer
          events back on for themselves. */}
      <div className="pointer-events-none absolute inset-0">
        <div className="mx-auto flex size-full max-w-page items-center justify-between gap-9 px-gutter">
          {children}
        </div>
      </div>
    </section>
  );
}

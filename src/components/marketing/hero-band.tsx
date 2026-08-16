/**
 * The photo band — the core of the handoff.
 *
 * A full-bleed 340px strip directly under the headline, with the search and
 * the "next opening" card sitting on top of it. Depth on this page comes from
 * the band and its scrim; there are no shadows anywhere in the design.
 *
 * ---------------------------------------------------------------------------
 * There is no photograph yet
 * ---------------------------------------------------------------------------
 * The handoff ships no production image — "supply a licensed wide photo
 * (≥2400px wide, low contrast, subject right-weighted)" — and one cannot be
 * invented. So this renders the band exactly as the handoff specifies it should
 * behave before an image loads: the `--m-band` base with the scrim over it.
 * That is a designed state, not a placeholder, which is why nothing here draws
 * a grey box or the word "image".
 *
 * Dropping the real photo in is a one-line change: give BAND_IMAGE a src. The
 * scrim, the overlay and the base colour are already correct underneath it.
 *
 * The scrim runs dark-to-light left-to-right precisely because the art
 * direction asks for a subject weighted right — the left stays quiet so the
 * search block on top of it stays legible.
 */
import type { ReactNode } from "react";

/**
 * The band photograph. `null` until a licensed image exists.
 *
 * When one does: `{ src: "/hero-band.jpg", alt: "" }` — alt stays empty
 * because the band is decorative. Every fact it carries (who is free, when,
 * for how much) is in the text on top of it and in the calendar below.
 */
const BAND_IMAGE: { src: string; alt: string } | null = null;

export function HeroBand({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label="Search instructors"
      className="relative h-[340px] w-full overflow-hidden bg-m-band"
    >
      {BAND_IMAGE && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={BAND_IMAGE.src}
          alt={BAND_IMAGE.alt}
          className="absolute inset-0 size-full object-cover"
        />
      )}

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

/**
 * The shared section frame: label, heading, optional standfirst.
 *
 * One component so the vertical rhythm and the heading treatment cannot drift
 * between sections, and so every section below the hero renders an <h2> — the
 * heading order on the page is h1 once, then h2 per section, with h3 only
 * inside cards and questions.
 */
import type { ReactNode } from "react";
import { Reveal } from "./motion";

type SectionProps = {
  id: string;
  /** Short overline. Names the section for scanning, not for SEO. */
  label: string;
  heading: string;
  standfirst?: string;
  children: ReactNode;
  /** Full-bleed sections manage their own background and padding. */
  bleed?: boolean;
};

export function Section({
  id,
  label,
  heading,
  standfirst,
  children,
  bleed = false,
}: SectionProps) {
  const headingId = `${id}-heading`;

  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={bleed ? "" : "mx-auto w-full max-w-page px-gutter pb-section"}
    >
      {/* One reveal for the whole section, heading included — a section that
          animates its heading and its body separately reads as two events
          when it is one. */}
      <Reveal>
        <div className={bleed ? "" : "max-w-prose"}>
          <p className="font-ui text-m-caption tracking-label text-m-ink-faint uppercase">
            {label}
          </p>
          <h2
            id={headingId}
            className="mt-3 font-display text-m-title font-semibold text-balance text-m-ink"
          >
            {heading}
          </h2>
          {standfirst && (
            <p className="mt-3 text-m-body text-m-ink-muted">{standfirst}</p>
          )}
        </div>

        <div className="mt-10">{children}</div>
      </Reveal>
    </section>
  );
}

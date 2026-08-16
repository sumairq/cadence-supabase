import Link from "next/link";

/**
 * The hero search, as it sits on the photo band.
 *
 * A plain GET form pointed at the real directory. `name="q"` is the parameter
 * `parseDirectoryQuery` already reads, so submitting lands on
 * `/instructors?q=…` with the term applied as a Postgres predicate — the same
 * query the directory's own filter bar produces. Nothing about it is
 * decorative, and it works with JavaScript switched off, which is why it is
 * not a client component.
 *
 * It now renders on dark. The field itself keeps the page's cream so it reads
 * as a piece of paper laid on the photograph; only the label and the try-links
 * change to on-dark values. The wrapping overlay is click-through, so this
 * re-enables pointer events for itself.
 */
export function HeroSearch({
  suggestions,
}: {
  suggestions: readonly string[];
}) {
  return (
    <div className="pointer-events-auto w-full sm:w-[min(58%,640px)]">
      <form action="/instructors" method="get" role="search">
        <label
          htmlFor="hero-search"
          className="block font-label text-[11px] tracking-[0.16em] text-m-honey uppercase"
        >
          Search instructors
        </label>

        {/* One cream field holding the input and the button, per the handoff:
            8px of padding, 10px gap, 4px radius. */}
        <div className="mt-3.5 flex flex-col gap-2.5 rounded-[4px] bg-m-canvas p-2 sm:flex-row">
          <input
            id="hero-search"
            name="q"
            type="search"
            autoComplete="off"
            placeholder="guitar, German, squats…"
            className="w-full flex-1 rounded-[2px] bg-transparent p-3 font-ui text-[17px] text-m-ink placeholder:text-m-placeholder focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m-focus"
          />
          <button
            type="submit"
            className="shrink-0 rounded-[3px] bg-m-brand px-[26px] py-3.5 font-ui text-[16px] font-semibold text-m-brand-ink transition-colors hover:bg-m-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-on-dark"
          >
            Find someone
          </button>
        </div>
      </form>

      <p className="mt-3.5 font-ui text-[14px] text-m-on-dark-faint">
        Try{" "}
        {suggestions.map((term, index) => (
          <span key={term}>
            {index > 0 && <span aria-hidden="true"> · </span>}
            <Link
              href={`/instructors?q=${encodeURIComponent(term)}`}
              className="text-m-on-dark underline decoration-m-on-dark/40 underline-offset-4 transition-colors hover:decoration-m-on-dark focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m-on-dark"
            >
              {term}
            </Link>
          </span>
        ))}
      </p>
    </div>
  );
}

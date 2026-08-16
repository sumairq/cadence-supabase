/**
 * The stats strip: a single hairline-ruled line between the band and the week.
 *
 * Every number is live. That is the whole reason the strip is worth the
 * vertical space it takes — it is the page's only claim about scale, and a
 * fabricated one would be the sort of thing this project has refused
 * throughout.
 */
export function StatsStrip({
  instructorCount,
  categoryCount,
  openSessionCount,
}: {
  instructorCount: number;
  categoryCount: number;
  openSessionCount: number;
}) {
  return (
    <div className="mx-auto w-full max-w-page px-gutter">
      <div className="flex flex-wrap justify-between gap-x-6 gap-y-2 border-b border-m-rule py-[18px] font-label text-[12px] tracking-[0.1em] text-m-stat uppercase">
        <p>
          <span className="tnum">{instructorCount}</span> instructors
          <span aria-hidden="true"> · </span>
          <span className="tnum">{categoryCount}</span> categories
        </p>
        <p>
          <span className="tnum">{openSessionCount}</span> sessions open this
          week
        </p>
      </div>
    </div>
  );
}

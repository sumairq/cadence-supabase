/**
 * The directory, before the rows arrive.
 *
 * Shaped like the real thing — same header block, same filter bar height, same
 * three-column grid of six cards, same ribbon strip inside each. That is the
 * whole point: because the skeleton occupies the layout the data will occupy,
 * nothing moves when it lands, and the wait reads as "six instructors are
 * loading" rather than "something is happening".
 *
 * PAGE_SIZE drives the card count, so a change to page size cannot leave this
 * file quietly wrong.
 */
import { Skeleton } from "@/components/ui/skeleton";
import { PAGE_SIZE } from "@/lib/directory";

export default function DirectoryLoading() {
  return (
    <main id="main" className="mx-auto w-full max-w-page px-gutter py-10">
      <header className="mb-7">
        <h1 className="font-display text-a-display font-semibold tracking-tight text-a-ink">
          Find an instructor
        </h1>
        <p className="mt-1 text-a-lead text-a-ink-muted">
          Book a 1:1 session with someone who teaches for a living.
        </p>
      </header>

      {/* One live region for the whole page, rather than one per grey box. */}
      <p role="status" className="sr-only">
        Loading instructors.
      </p>

      <Skeleton className="mb-5 h-[132px] w-full sm:h-[112px]" />
      <Skeleton className="mb-5 h-5 w-48" />

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: PAGE_SIZE }, (_, i) => (
          <li key={i}>
            <div className="flex h-full flex-col rounded-a border border-a-rule bg-a-surface p-4">
              <div className="flex items-baseline justify-between gap-3">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-12" />
              </div>
              <Skeleton className="mt-2 h-4 w-44" />
              <Skeleton className="mt-3 h-3.5 w-full" />
              <Skeleton className="mt-1.5 h-3.5 w-4/5" />
              <div className="mt-3 flex gap-2">
                <Skeleton className="h-5 w-16 rounded-full" />
                <Skeleton className="h-5 w-20 rounded-full" />
              </div>
              <div className="mt-4 border-t border-a-rule pt-3">
                {/* 40px is the card ribbon's fixed height. */}
                <Skeleton className="h-10 w-full" />
                <Skeleton className="mt-2 h-3.5 w-28" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}

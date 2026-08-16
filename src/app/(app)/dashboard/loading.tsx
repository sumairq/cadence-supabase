/**
 * Your bookings, before they arrive.
 *
 * Two sections of rows, the shape the real page renders, so nothing jumps when
 * the data lands. The identity block and tab strip above come from the layout
 * and are already on screen — only the page body is replaced.
 */
import { Skeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <div className="flex flex-col gap-10">
      <p role="status" className="sr-only">
        Loading your bookings.
      </p>

      {[3, 2].map((rows, section) => (
        <section key={section}>
          <Skeleton className="mb-3 h-6 w-32" />
          <ul className="flex flex-col gap-3">
            {Array.from({ length: rows }, (_, i) => (
              <li
                key={i}
                className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 rounded-a border border-a-rule bg-a-surface p-4"
              >
                <div>
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="mt-1.5 h-4 w-56" />
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-5 w-28 rounded-full" />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

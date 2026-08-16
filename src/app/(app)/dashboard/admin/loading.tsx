/**
 * The admin view, before it arrives.
 *
 * Three sections: listings, users, bookings. The last two are tables, so the
 * skeleton draws table-shaped blocks rather than card rows — a placeholder that
 * lies about the shape is worse than no placeholder, because the page then
 * jumps when the truth lands.
 */
import { Skeleton } from "@/components/ui/skeleton";

export default function AdminDashboardLoading() {
  return (
    <div className="flex flex-col gap-10">
      <p role="status" className="sr-only">
        Loading the admin dashboard.
      </p>

      <section>
        <Skeleton className="mb-1 h-6 w-36" />
        <Skeleton className="mb-4 h-4 w-96 max-w-full" />
        <ul className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <li
              key={i}
              className="flex items-center justify-between gap-4 rounded-a border border-a-rule bg-a-surface px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <Skeleton className="h-5 w-44" />
                <Skeleton className="mt-1.5 h-4 w-72 max-w-full" />
              </div>
              <Skeleton className="h-5 w-20 rounded-full" />
            </li>
          ))}
        </ul>
      </section>

      {[0, 1].map((table) => (
        <section key={table}>
          <Skeleton className="mb-4 h-6 w-32" />
          <div className="overflow-hidden rounded-a border border-a-rule bg-a-surface">
            {Array.from({ length: 5 }, (_, row) => (
              <div
                key={row}
                className="flex items-center gap-4 border-b border-a-rule px-4 py-3 last:border-0"
              >
                <Skeleton className="h-4 flex-1" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

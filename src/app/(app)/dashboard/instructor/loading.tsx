/**
 * The teaching dashboard, before it arrives.
 *
 * This page waits on more than the others — a listing, its slots, its bookings,
 * a storage listing, and a live read of the Stripe account — so the skeleton
 * earns its keep here. It mirrors the real section rhythm rather than the exact
 * fields, which is the level of promise it can actually keep: an instructor
 * with no listing yet gets a create form where the second panel is drawn.
 */
import { Skeleton } from "@/components/ui/skeleton";

export default function InstructorDashboardLoading() {
  return (
    <div className="flex flex-col gap-10">
      <p role="status" className="sr-only">
        Loading your teaching dashboard.
      </p>

      {[0, 1, 2].map((section) => (
        <section key={section}>
          <Skeleton className="mb-4 h-6 w-40" />
          <div className="rounded-a border border-a-rule bg-a-surface p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-9 sm:col-span-2" />
              <Skeleton className="h-20 sm:col-span-2" />
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

import { cn } from "@/lib/utils"

/**
 * A placeholder the shape of the thing that is coming.
 *
 * Deliberately not a spinner. A spinner says "something is happening"; a
 * skeleton says "a row of six instructor cards is happening", which is the
 * difference between waiting and knowing what you are waiting for. It also
 * reserves the real layout, so nothing jumps when the data lands.
 *
 * `animate-pulse` is a Tailwind built-in and already sits inside the
 * prefers-reduced-motion guard the framework applies to its animation
 * utilities, so a reduced-motion visitor gets a static block.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      // aria-hidden: the loading state is announced once by the region that
      // owns it, not once per grey rectangle.
      aria-hidden="true"
      className={cn("animate-pulse rounded-a bg-a-muted", className)}
      {...props}
    />
  )
}

export { Skeleton }

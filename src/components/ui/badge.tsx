import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * A small piece of state, said in words.
 *
 * Every variant is a state the database actually holds, which is why there is
 * no "success" or "info": the app has payment statuses and slot statuses, and
 * the badge names those. Colour never carries the meaning alone — each variant
 * is legible in monochrome, because the text says the same thing the colour
 * does.
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-a-caption font-medium whitespace-nowrap [&_svg]:pointer-events-none [&_svg]:size-3",
  {
    variants: {
      tone: {
        /** Neutral facts: category, location, language. */
        neutral: "bg-a-muted text-a-ink-muted",
        /** Money settled, payouts verified, session confirmed. */
        pine: "bg-a-pine-wash text-a-pine",
        /** Time-bound and unresolved: a live hold, awaiting payment. */
        honey: "bg-a-honey/15 text-a-ink",
        /** Lost, refunded, released. */
        spent: "bg-a-muted text-a-ink-faint",
      },
    },
    defaultVariants: {
      tone: "neutral",
    },
  }
)

function Badge({
  className,
  tone,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ tone }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }

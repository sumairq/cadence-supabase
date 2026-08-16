/**
 * Nothing here — and what to do about it.
 *
 * The rule this enforces is that an empty state must offer an action. "No
 * results" is a dead end; "No results, clear the filters" is a route out. Every
 * caller has to supply one, which is why `action` is not optional.
 */
import type { ReactNode } from "react";

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    <div className="rounded-a border border-dashed border-a-rule-strong px-6 py-14 text-center">
      <p className="font-display text-a-lead font-semibold text-a-ink">
        {title}
      </p>
      <p className="mx-auto mt-1.5 max-w-prose text-a-ui text-a-ink-muted">
        {body}
      </p>
      <div className="mt-5 flex justify-center">{action}</div>
    </div>
  );
}

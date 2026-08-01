"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionState } from "./actions";

/**
 * Wraps a server action with its own pending + error/notice state.
 *
 * The instructor page has several independent forms — listing, avatar,
 * credential, slot — and each needs its own feedback. Sharing one state would
 * make an avatar error appear under the slot form.
 */

// Defined here rather than in actions.ts: a "use server" module may only
// export async functions.
const initialState: ActionState = { error: null, notice: null };

type ActionFormProps = {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  submitLabel: string;
  pendingLabel: string;
  children?: React.ReactNode;
  className?: string;
  variant?: "default" | "outline" | "destructive";
  size?: "default" | "sm";
  /** Hidden fields carried with the submission. */
  hidden?: Record<string, string>;
  /** Renders feedback above the button rather than below. */
  compact?: boolean;
};

export function ActionForm({
  action,
  submitLabel,
  pendingLabel,
  children,
  className,
  variant = "default",
  size = "default",
  hidden,
  compact = false,
}: ActionFormProps) {
  const [state, formAction, isPending] = useActionState(action, initialState);

  const feedback = (
    <>
      {state.error !== null && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {state.error}
        </p>
      )}
      {state.notice !== null && (
        <p
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400"
        >
          {state.notice}
        </p>
      )}
    </>
  );

  return (
    <form action={formAction} className={className}>
      {hidden &&
        Object.entries(hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}

      {children}

      {compact && feedback}

      <Button
        type="submit"
        disabled={isPending}
        variant={variant}
        size={size}
        className={compact ? "mt-2" : "mt-4"}
      >
        {isPending ? pendingLabel : submitLabel}
      </Button>

      {!compact && <div className="mt-3 flex flex-col gap-2">{feedback}</div>}
    </form>
  );
}

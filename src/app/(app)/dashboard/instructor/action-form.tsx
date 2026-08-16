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
  /**
   * Why this control is unavailable, if it is.
   *
   * Presentation only, and it must never be the sole guard: the server action
   * behind the button does its own refusing. This exists because a button that
   * looks live and then declines reads as breakage — saying so up front is the
   * difference between "disabled on purpose" and "broken".
   */
  unavailableReason?: string | null;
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
  unavailableReason = null,
}: ActionFormProps) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const unavailable = unavailableReason !== null;

  const feedback = (
    <>
      {state.error !== null && (
        <p
          role="alert"
          className="rounded-a border border-destructive/40 bg-destructive/10 px-3 py-2 text-a-ui text-destructive"
        >
          {state.error}
        </p>
      )}
      {state.notice !== null && (
        <p
          role="status"
          className="rounded-a border border-a-pine/40 bg-a-pine-wash px-3 py-2 text-a-ui text-a-pine"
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
        disabled={isPending || unavailable}
        variant={variant}
        size={size}
        className={compact ? "mt-2" : "mt-4"}
      >
        {isPending ? pendingLabel : submitLabel}
      </Button>

      {/* Sits next to the control it explains, so the reason is read at the
          moment the disabled button is noticed rather than after a click that
          goes nowhere. Same string the action itself returns. */}
      {unavailable && (
        <p className="mt-2 max-w-prose text-a-caption text-a-ink-faint">
          {unavailableReason}
        </p>
      )}

      {!compact && <div className="mt-3 flex flex-col gap-2">{feedback}</div>}
    </form>
  );
}

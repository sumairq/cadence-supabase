"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { signInWithGoogleAction, type AuthState } from "./actions";

// Defined here rather than in actions.ts: a "use server" module may only
// export async functions.
const initialAuthState: AuthState = { error: null, notice: null };

type AuthAction = (state: AuthState, formData: FormData) => Promise<AuthState>;

type AuthFormProps = {
  mode: "signup" | "login";
  action: AuthAction;
  /** Error handed back by /auth/callback via ?error=, if the OAuth round-trip failed. */
  initialError?: string | null;
  /** Same-origin path to return to after signing in. */
  next?: string;
};

/** Google's brand mark. lucide-react ships no third-party logos. */
function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

const copy = {
  signup: {
    title: "Create your account",
    description: "Book 1:1 sessions with Cadence instructors.",
    submit: "Create account",
    pending: "Creating account…",
    switchText: "Already have an account?",
    switchHref: "/login",
    switchCta: "Sign in",
  },
  login: {
    title: "Welcome back",
    description: "Sign in to view and book open sessions.",
    submit: "Sign in",
    pending: "Signing in…",
    switchText: "Need an account?",
    switchHref: "/signup",
    switchCta: "Sign up",
  },
} as const;

export function AuthForm({
  mode,
  action,
  initialError = null,
  next = "/",
}: AuthFormProps) {
  const [state, formAction, isPending] = useActionState(
    action,
    initialAuthState,
  );
  // A second, independent action: the Google button posts its own form, so its
  // pending and error states must not be tangled with the credentials form.
  const [oauthState, oauthAction, oauthPending] = useActionState(
    signInWithGoogleAction,
    initialAuthState,
  );
  const text = copy[mode];

  // Anything surfaced by the callback route outranks nothing at all, but a
  // fresh attempt's own error should replace it.
  const oauthError = oauthState.error ?? initialError;

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle className="font-display text-a-title font-semibold text-a-ink">
          {text.title}
        </CardTitle>
        <CardDescription className="text-a-ui text-a-ink-muted">
          {text.description}
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <form action={oauthAction}>
          <input type="hidden" name="next" value={next} />
          <Button
            type="submit"
            variant="outline"
            className="w-full"
            disabled={oauthPending}
          >
            <GoogleIcon />
            {oauthPending ? "Redirecting…" : "Continue with Google"}
          </Button>
        </form>

        {oauthError !== null && (
          <p
            role="alert"
            className="rounded-a border border-destructive/40 bg-destructive/10 px-3 py-2 text-a-caption text-destructive"
          >
            {oauthError}
          </p>
        )}

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-a-rule" />
          <span className="text-a-caption tracking-label text-a-ink-faint uppercase">
            or
          </span>
          <span className="h-px flex-1 bg-a-rule" />
        </div>
      </CardContent>

      <form action={formAction}>
        <CardContent className="flex flex-col gap-4">
          {mode === "signup" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName">Full name</Label>
              <Input
                id="fullName"
                name="fullName"
                type="text"
                autoComplete="name"
                placeholder="Ada Lovelace"
              />
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              required
              minLength={6}
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
            />
          </div>

          {state.error !== null && (
            <p
              role="alert"
              className="rounded-a border border-destructive/40 bg-destructive/10 px-3 py-2 text-a-caption text-destructive"
            >
              {state.error}
            </p>
          )}

          {state.notice !== null && (
            <p
              role="status"
              className="rounded-a border border-a-pine/35 bg-a-pine-wash px-3 py-2 text-a-caption text-a-pine"
            >
              {state.notice}
            </p>
          )}
        </CardContent>

        <CardFooter className="mt-6 flex flex-col gap-3">
          <Button type="submit" size="lg" className="w-full" disabled={isPending}>
            {isPending ? text.pending : text.submit}
          </Button>
          <p className="text-a-caption text-a-ink-muted">
            {text.switchText}{" "}
            <Link
              href={text.switchHref}
              className="text-a-ink underline underline-offset-4 focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
            >
              {text.switchCta}
            </Link>
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}

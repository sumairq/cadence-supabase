import type { Metadata } from "next";
import { AuthForm } from "../auth-form";
import { signInAction } from "../actions";
import { safeNextPath } from "@/lib/site-url";

export const metadata: Metadata = { title: "Sign in · Cadence" };

// Next 16: searchParams is a Promise.
type LoginPageProps = {
  searchParams: Promise<{ error?: string; next?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  // `error` is set by /auth/callback when the OAuth round-trip fails.
  const { error, next } = await searchParams;

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <AuthForm
        mode="login"
        action={signInAction}
        initialError={error ?? null}
        next={safeNextPath(next)}
      />
    </main>
  );
}

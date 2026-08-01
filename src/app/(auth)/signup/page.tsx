import type { Metadata } from "next";
import { AuthForm } from "../auth-form";
import { signUpAction } from "../actions";
import { safeNextPath } from "@/lib/site-url";

export const metadata: Metadata = { title: "Sign up · Cadence" };

// Next 16: searchParams is a Promise.
type SignupPageProps = {
  searchParams: Promise<{ error?: string; next?: string }>;
};

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const { error, next } = await searchParams;

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <AuthForm
        mode="signup"
        action={signUpAction}
        initialError={error ?? null}
        next={safeNextPath(next)}
      />
    </main>
  );
}

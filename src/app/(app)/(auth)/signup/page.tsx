import type { Metadata } from "next";
import { AuthForm } from "../auth-form";
import { signUpAction } from "../actions";
import { safeNextPath } from "@/lib/site-url";

// A sign-up form is not a search result.
export const metadata: Metadata = {
  title: "Sign up · Cadence",
  robots: { index: false, follow: true },
};

// Next 16: searchParams is a Promise.
type SignupPageProps = {
  searchParams: Promise<{ error?: string; next?: string }>;
};

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const { error, next } = await searchParams;

  return (
    <main
      id="main"
      className="flex flex-1 flex-col items-center justify-center gap-4 px-gutter py-12"
    >
      <AuthForm
        mode="signup"
        action={signUpAction}
        initialError={error ?? null}
        next={safeNextPath(next)}
      />
    </main>
  );
}

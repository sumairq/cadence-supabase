import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AuthForm } from "../auth-form";
import { signInAction } from "../actions";
import { safeNextPath } from "@/lib/site-url";
import { DemoNote, DEMO_NOTE_COOKIE } from "@/components/app/demo-note";
import { demoMode } from "@/lib/demo";

// A sign-in form is not a search result.
export const metadata: Metadata = {
  title: "Sign in · Cadence",
  robots: { index: false, follow: true },
};

// Next 16: searchParams is a Promise.
type LoginPageProps = {
  searchParams: Promise<{ error?: string; next?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  // `error` is set by /auth/callback when the OAuth round-trip fails.
  const { error, next } = await searchParams;

  // Decided on the server so the note never appears and then vanishes. Unset
  // NEXT_PUBLIC_DEMO_MODE means this whole branch is dead and the page is
  // exactly the login form.
  const showDemoNote = demoMode();
  const dismissed = showDemoNote
    ? (await cookies()).get(DEMO_NOTE_COOKIE)?.value === "dismissed"
    : false;

  return (
    <main
      id="main"
      className="flex flex-1 flex-col items-center justify-center gap-4 px-gutter py-12"
    >
      {showDemoNote && <DemoNote dismissed={dismissed} />}
      <AuthForm
        mode="login"
        action={signInAction}
        initialError={error ?? null}
        next={safeNextPath(next)}
      />
    </main>
  );
}

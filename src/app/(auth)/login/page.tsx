import type { Metadata } from "next";
import { AuthForm } from "../auth-form";
import { signInAction } from "../actions";

export const metadata: Metadata = { title: "Sign in · Cadence" };

export default function LoginPage() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <AuthForm mode="login" action={signInAction} />
    </main>
  );
}

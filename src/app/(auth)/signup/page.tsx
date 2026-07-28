import type { Metadata } from "next";
import { AuthForm } from "../auth-form";
import { signUpAction } from "../actions";

export const metadata: Metadata = { title: "Sign up · Cadence" };

export default function SignupPage() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <AuthForm mode="signup" action={signUpAction} />
    </main>
  );
}

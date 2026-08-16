"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { resolveOrigin, safeNextPath } from "@/lib/site-url";

/**
 * Result of a signup/login attempt. `notice` covers the case where Supabase
 * created the user but requires email confirmation before issuing a session.
 */
export type AuthState = {
  error: string | null;
  notice: string | null;
};

type Credentials = { email: string; password: string; fullName: string };

function readCredentials(formData: FormData): Credentials | null {
  const email = formData.get("email");
  const password = formData.get("password");
  const fullName = formData.get("fullName");

  if (typeof email !== "string" || typeof password !== "string") return null;
  if (email.trim() === "" || password === "") return null;

  return {
    email: email.trim(),
    password,
    fullName: typeof fullName === "string" ? fullName.trim() : "",
  };
}

export async function signUpAction(
  _prevState: AuthState,
  formData: FormData,
): Promise<AuthState> {
  const credentials = readCredentials(formData);
  if (!credentials) {
    return { error: "Email and password are required.", notice: null };
  }
  if (credentials.password.length < 6) {
    return { error: "Password must be at least 6 characters.", notice: null };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: credentials.email,
    password: credentials.password,
    // Read by the on_auth_user_created trigger to populate profiles.full_name.
    options: { data: { full_name: credentials.fullName } },
  });

  if (error) {
    return { error: error.message, notice: null };
  }

  // No session means the project requires email confirmation.
  if (!data.session) {
    return {
      error: null,
      notice: "Account created. Check your email to confirm, then sign in.",
    };
  }

  revalidatePath("/", "layout");
  redirect("/");
}

export async function signInAction(
  _prevState: AuthState,
  formData: FormData,
): Promise<AuthState> {
  const credentials = readCredentials(formData);
  if (!credentials) {
    return { error: "Email and password are required.", notice: null };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: credentials.email,
    password: credentials.password,
  });

  if (error) {
    return { error: error.message, notice: null };
  }

  revalidatePath("/", "layout");
  redirect("/");
}

/**
 * Starts the Google OAuth handshake.
 *
 * Deliberately a *server* action rather than a browser call. Creating the
 * server client here is what writes the PKCE `code_verifier` cookie; the
 * callback route reads that same cookie back to complete the exchange. Doing
 * this in the browser would leave the verifier where the server cannot see it.
 */
export async function signInWithGoogleAction(
  _prevState: AuthState,
  formData: FormData,
): Promise<AuthState> {
  const nextParam = formData.get("next");
  const next = safeNextPath(typeof nextParam === "string" ? nextParam : null);
  const origin = await resolveOrigin();

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      // Must be registered in Supabase → Authentication → URL Configuration.
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      // There is no browser to redirect from here — hand us the URL and we
      // will issue the redirect ourselves, below.
      skipBrowserRedirect: true,
    },
  });

  if (error) {
    return { error: error.message, notice: null };
  }
  if (!data.url) {
    return {
      error: "Google sign-in is not enabled for this project.",
      notice: null,
    };
  }

  // External redirect: Next hands this to the browser as a full navigation.
  redirect(data.url);
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}

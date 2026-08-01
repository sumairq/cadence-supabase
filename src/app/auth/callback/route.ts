import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveOrigin, safeNextPath } from "@/lib/site-url";

/**
 * OAuth (PKCE) callback.
 *
 * Google sends the browser back here with a one-time `code`. On its own that
 * code is useless — completing the exchange also requires the `code_verifier`
 * cookie that `signInWithGoogleAction` wrote before the redirect. That pairing
 * is the whole point of PKCE: an intercepted code cannot be redeemed.
 *
 * `exchangeCodeForSession` writes the session cookies through the cookie store,
 * and Next applies those writes to the redirect response below.
 *
 * A Route Handler rather than a page because this must *set cookies*, which a
 * Server Component render cannot do.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const origin = await resolveOrigin();
  const params = request.nextUrl.searchParams;
  const next = safeNextPath(params.get("next"));

  const failure = (reason: string): NextResponse =>
    NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(reason)}`);

  // The provider can return an error instead of a code — consent denied, or a
  // misconfigured client. There is nothing to exchange in that case.
  const providerError =
    params.get("error_description") ?? params.get("error");
  if (providerError !== null) {
    return failure(providerError);
  }

  const code = params.get("code");
  if (code === null) {
    return failure("Sign-in link was missing its authorization code.");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return failure(error.message);
  }

  return NextResponse.redirect(`${origin}${next}`);
}

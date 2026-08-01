import { headers } from "next/headers";

/**
 * Where we send users, and where providers send them back.
 *
 * OAuth needs an absolute URL: Google redirects the browser to a URL we hand it
 * up front, so we cannot use a relative path the way an in-app redirect would.
 */

/**
 * Absolute origin of this deployment, e.g. `https://cadence.vercel.app`.
 *
 * Prefers NEXT_PUBLIC_SITE_URL when set — that value is stable, which matters
 * because it has to match what is registered in Google Cloud and in Supabase's
 * redirect allow-list, and a Vercel preview URL changes on every deploy.
 * Falls back to the forwarded request headers so local dev needs no config.
 */
export async function resolveOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");

  const headerList = await headers();
  // Behind Vercel's proxy the real host is in x-forwarded-host; `host` is the
  // internal one.
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host");
  if (!host) {
    throw new Error(
      "Cannot resolve the site origin: no forwarded host header. Set NEXT_PUBLIC_SITE_URL.",
    );
  }

  const forwardedProto = headerList.get("x-forwarded-proto");
  const protocol =
    forwardedProto ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https");

  return `${protocol}://${host}`;
}

/**
 * Constrains a caller-supplied `next=` destination to a same-origin path.
 *
 * The value arrives in a query string, so anyone can craft a link. Without this
 * the callback route would be an open redirect: a phishing page could send a
 * user through our real, correct-looking sign-in and bounce them out to an
 * attacker's host afterwards.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value) return "/";
  // Must be a path. Rejects "https://evil.com" and the protocol-relative
  // "//evil.com"; the backslash form is what some browsers normalise to "//".
  if (!value.startsWith("/")) return "/";
  if (value.startsWith("//") || value.startsWith("/\\")) return "/";
  return value;
}

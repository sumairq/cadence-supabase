/**
 * The marketing page's three faces, self-hosted by next/font.
 *
 * The app's two live in fonts-app.ts, imported only by the (app) layout, so
 * they are not preloaded on a page that never renders them.
 *
 * All but IBM Plex Mono are variable, which is the reason there are so few: each
 * ships as one file covering its whole weight range, so the cost is three
 * requests rather than the eight or nine a static-weight equivalent would
 * need. Every one is subset to `latin` and preloaded.
 *
 * The families are bound to --font-display / --font-body / --font-ui in
 * tokens.css; nothing outside that file should name a font directly.
 */
import { Archivo, IBM_Plex_Mono, Newsreader } from "next/font/google";

/**
 * Display, marketing. The handoff's headline and UI face.
 *
 * Scoped to `.theme-marketing` in tokens.css rather than replacing Bricolage
 * outright: the handoff redesigns the landing page, not the app, and the app
 * surfaces keep the face they were designed against. Two scales, two display
 * faces — which is what the token system is for.
 */
export const archivo = Archivo({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-archivo",
});

/**
 * Labels, stats and dates on the marketing page.
 *
 * The handoff calls for a MONO face at 11-12px with wide tracking for its
 * eyebrows and the calendar rail — a different job from IBM Plex Sans, which
 * stays as the app's utility face. Not variable, so the two weights the
 * handoff actually uses are requested explicitly rather than pulling the
 * whole family.
 */
export const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-plex-mono",
});

/**
 * Body. Marketing prose at 18/29.
 *
 * `opsz` again: Newsreader's optical size axis covers the 13px caption case
 * without loading a second cut, which is what keeps a text serif viable at
 * caption sizes at all.
 */
export const newsreader = Newsreader({
  subsets: ["latin"],
  axes: ["opsz"],
  // Italic is load-bearing now, not decorative: the handoff sets the closing
  // phrase of the H1 in Newsreader italic. Without this next/font ships the
  // roman only and the browser fakes the slant by shearing it.
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-newsreader",
});

/** Everything the root layout needs to put on <html>. */
export const fontVariables = [
  archivo.variable,
  newsreader.variable,
  plexMono.variable,
].join(" ");

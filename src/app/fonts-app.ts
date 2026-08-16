/**
 * The app surfaces' two faces.
 *
 * A separate module from fonts.ts on purpose. next/font preloads a family on
 * every route whose import graph reaches its declaration — so while these
 * lived beside the marketing faces, the landing page preloaded five families
 * and downloaded roughly 494kB of woff2 to render three of them. Importing
 * this only from the (app) layout keeps Bricolage and Plex Sans off the
 * marketing critical path entirely.
 */
import {
  Bricolage_Grotesque,
  Geist,
  Geist_Mono,
  IBM_Plex_Sans,
} from "next/font/google";

/**
 * Phase 0-2 leftovers. Geist Mono still backs the `font-mono` utility the
 * dashboards use for Stripe account ids and column names; Geist Sans has no
 * consumer left, and is kept only so removing it is a separate, deliberate
 * decision rather than a side effect of a landing-page redesign.
 */
const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Display. Headings only — roughly eight strings on the marketing page.
 *
 * `opsz` is requested explicitly because it is the whole reason this face was
 * chosen: next/font ships only `wght` by default to keep the file small, and
 * without the optical-size axis the 56px hero and the 28px section heads would
 * be the same drawing at two sizes, which is exactly the flat look a display
 * face is supposed to avoid.
 */
export const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  axes: ["opsz"],
  display: "swap",
  variable: "--font-bricolage",
});

/**
 * Utility. Every number on either surface, plus buttons, badges and labels.
 *
 * Chosen for its tabular figures, which tokens.css switches on via
 * --font-feature-numeric. Times and prices then hold their width across a
 * re-render, so a ribbon label changing from 9:00 to 11:00 cannot nudge the
 * layout.
 */
export const plex = IBM_Plex_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-plex",
});

/** Applied on the (app) group's wrapper, not on <html>. */
export const appFontVariables = [
  bricolage.variable,
  plex.variable,
  geistSans.variable,
  geistMono.variable,
].join(" ");

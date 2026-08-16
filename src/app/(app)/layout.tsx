/**
 * The app shell.
 *
 * THE ONLY PLACE `.theme-app` IS EVER APPLIED. Not the root <body>, not a page,
 * not a component. A route joins the app scale by moving into this route group,
 * which keeps the answer to "what is themed?" readable from the file tree
 * alone. The dashboards move in here in a later pass.
 *
 * The class sits on a wrapper element rather than the body, so the body keeps
 * the stock shadcn background from globals.css — which is why the wrapper must
 * be min-h-full: without it the app canvas stops at the content and the stock
 * white shows through underneath.
 *
 * Route groups do not appear in URLs, so every path under here is unchanged.
 * They DO appear in app-paths keys, which is why revalidatePath calls naming
 * these pages carry the group; see the note in instructors/[id]/actions.ts.
 */
import { AppFooter } from "@/components/app/app-footer";
import { AppHeader } from "@/components/app/app-header";
import { optionalViewer } from "@/lib/viewer";
import { appFontVariables } from "@/app/fonts-app";

// NO group-wide `robots` directive, deliberately. An earlier version set
// noindex here on the reasoning that app surfaces sit behind a session — but
// /instructors does not. Phase 3 removed its auth guard precisely so the
// catalogue could be marketed and the landing page's search could submit into
// it, and a noindex on the shopfront defeats that. Lighthouse scored the page
// SEO 60 for exactly this reason.
//
// The routes that genuinely should stay out of the index declare it
// themselves: login, signup, /booking/confirmed and the instructor detail
// page, which bounces a signed-out visitor to login anyway.

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const viewer = await optionalViewer();

  return (
    // min-h-svh, not min-h-full. A percentage min-height resolves against the
    // PARENT'S HEIGHT, and <body> here is `min-h-full` with height auto — so
    // `min-h-full` on this wrapper collapses to the content height. The visible
    // symptom was a footer sitting halfway up a short page with the stock body
    // background showing beneath it, and a 0.003 CLS as the footer settled.
    // Viewport units depend on nothing above them.
    <div className={`theme-app ${appFontVariables} flex min-h-svh flex-col`}>
      <AppHeader viewer={viewer} />
      {children}
      <AppFooter />
    </div>
  );
}

import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import { fontVariables } from "./fonts";
import "./globals.css";

// Geist and Geist Mono moved to fonts-app.ts with the other app-only faces.
// `font-mono` is used solely by the dashboards, and --font-geist-sans has no
// consumer at all, so declaring them here made the landing page preload two
// families it never renders.

/**
 * metadataBase is what turns the generated `opengraph-image` into an absolute
 * URL, which is the only kind a crawler will fetch. It has to be a literal at
 * module scope — headers() is not available here — so it comes from the same
 * NEXT_PUBLIC_SITE_URL that OAuth and the Stripe return URLs already use, and
 * falls back to localhost for development.
 */
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  // No `template` here on purpose: the Phase 1 routes already write their own
  // suffixed titles ("Instructors · Cadence"), and a template would double it.
  title: "Cadence",
  description: "Book 1:1 sessions with expert instructors.",
  openGraph: {
    siteName: "Cadence",
    type: "website",
    locale: "en_US",
  },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${fontVariables} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Toaster richColors position="top-center" />
      </body>
    </html>
  );
}

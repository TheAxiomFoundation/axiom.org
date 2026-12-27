import type { Metadata } from "next";
import localFont from "next/font/local";
import { GeistSans } from "geist/font/sans";
import Link from "next/link";
import "./globals.css";
import "./fonts.css";
import { NavWrapper } from "@/components/nav-wrapper";
import { ChromeGate } from "@/components/chrome-gate";
import { CommandPaletteProvider } from "@/components/axiom/command-palette-provider";
import { Footer, GradientSync } from "@axiom-foundation/ui";
import { GoogleAnalytics } from "@/components/google-analytics";
import { PostHogProvider } from "@/components/posthog-provider";
import { SITE_URL, axiomAppHref } from "@/lib/urls";
import { UPDATES_URL } from "@/lib/launch";
import { DEFAULT_SHARE_IMAGE, SITE_NAME } from "@/lib/share";

// Latin only, preloaded. fonts.css adds the other characters and the fallbacks,
// and sets --font-mono and --font-serif. The range matters: without it a
// browser builds "Ć" from this file's C and accent instead of asking for the
// file that has the letter. next/font needs it written out in each call.
const mono = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "400 600",
  variable: "--font-mono-latin",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

// The previous Google request left optical size fixed at its default.
const serif = localFont({
  src: [
    {
      path: "../../node_modules/@fontsource/newsreader/files/newsreader-latin-400-normal.woff2",
      style: "normal",
    },
    {
      path: "../../node_modules/@fontsource/newsreader/files/newsreader-latin-400-italic.woff2",
      style: "italic",
    },
  ],
  weight: "400",
  variable: "--font-serif-latin",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: "./" },
  title: "Axiom Foundation — Computable law for all",
  description:
    "Open, machine-readable encodings of the world's rules, starting with tax and benefit policy. Cited, time-aware, and executable, so anyone can run, audit, or reform them.",
  // Pages that set their own openGraph replace this block wholesale
  // (Next merges metadata per top-level key), so each restates type,
  // url, siteName and an image, or leaves the image to a sibling
  // opengraph-image. share-cards.test.ts finds and checks every one.
  openGraph: {
    type: "website",
    url: "./",
    siteName: SITE_NAME,
    title: "Axiom Foundation",
    // Share text for every page without its own openGraph, and a short
    // form of the /overview lede (HERO.lede): edit the two together. Each
    // claim needs evidence in code. tagline-claims.test.tsx keeps
    // "verified" out and this under X's 200-character card limit.
    description:
      "The rules that decide who gets food assistance, health coverage, and tax credits live in closed code no one can check. The Axiom Foundation publishes them, cited and computable, for anyone to check.",
    images: [DEFAULT_SHARE_IMAGE],
  },
  // Pages don't set twitter: a page-level block would replace this one
  // and drop the site handle, and Next already fills twitter:title,
  // :description and :image from the resolved openGraph, falling back
  // to the page's own title and description.
  twitter: {
    site: "@AxiomFdn",
    // The brand share card is 1200×630; without this Next emits the
    // small summary card and shares render a thumbnail.
    card: "summary_large_image",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${mono.variable} ${GeistSans.variable} ${serif.variable}`}
    >
      <head>
        {/* Favicons from the axiom-brand kit (w350 tile). */}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="48x48" />
        <link rel="apple-touch-icon" href="/axiom-icon-180.png" />
      </head>
      <body>
        <GoogleAnalytics />
        <PostHogProvider />
        <GradientSync />
        <CommandPaletteProvider>
          <ChromeGate>
            <NavWrapper />
          </ChromeGate>
          {/* Above the footer's z-10: fixed overlays inside main (the
              run sheet, the law popup) are trapped in main's stacking
              context, and a later same-level footer would paint over
              them once the page scrolls to it. */}
          <main className="relative z-20">{children}</main>
        </CommandPaletteProvider>
        <ChromeGate>
          <Footer renderLink={Link} appUrl={axiomAppHref()} updatesUrl={UPDATES_URL} />
        </ChromeGate>
      </body>
    </html>
  );
}

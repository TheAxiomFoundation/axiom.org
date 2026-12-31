import type { Metadata } from "next";
import { Suspense } from "react";
import {
  DemoGallery,
  GalleryFrame,
  OffTheGalleryNote,
} from "@/components/demos/demo-gallery";
import { Reveal } from "@/components/landing/reveal";
import { pageMetadata } from "@/lib/share";

// The build fails if the page starts to read the request again. Not
// "force-static", which would build the gallery into the page before ?d= is
// read.
export const dynamic = "error";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Live demos — Axiom Foundation",
    description:
      "Applications running on the Axiom encodings: statutes computed in your browser, an AI chat demo with tool access to the rules engine, and policy tools built on the open layer.",
  }),
};

/**
 * The demos page embeds the axiom-demo-shell gallery — "every demo,
 * one screen" — instead of maintaining its own card list. The shell
 * is the single source of truth for what's live, its tiles open each
 * demo in an in-page modal with prev/next navigation, and ?d=<id>
 * deep-links straight into a demo (the header dropdown uses this).
 *
 * The page is built once, with the site: it reads nothing from the
 * request. DemoGallery reads ?d= in the browser.
 */
export default function DemosPage() {
  return (
    <div className="relative z-1 pt-32 pb-24 px-8">
      <div className="max-w-[1240px] mx-auto">
        <Reveal className="mb-12 max-w-[760px]">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            What&apos;s possible &middot; The application layer
          </span>
          <h1 className="heading-page mb-6 mt-2">Built on the open layer</h1>
          <p className="font-body text-[1.2rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty">
            The demos run on Axiom&apos;s published encodings &mdash; the
            statute text, the RuleSpec rules, and the citations connecting
            them. What one encoding powers, anyone can build.
          </p>
          <Suspense>
            <OffTheGalleryNote />
          </Suspense>
        </Reveal>

        <Reveal as="section" amount={0.1}>
          <h2 className="m-0 mb-5 font-display text-[1.35rem] font-light tracking-[0.02em] text-[var(--color-ink)]">
            The gallery
          </h2>
          <Suspense fallback={<GalleryFrame />}>
            <DemoGallery />
          </Suspense>
          {/* Axiom local lives on its own surface, outside the shell. */}
          <p className="m-0 mt-5 text-center font-body text-[0.95rem] text-[var(--color-ink-muted)] leading-relaxed">
            Also running:{" "}
            <a
              href="https://axiom.org/local"
              className="text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] no-underline"
            >
              Axiom local
            </a>{" "}
            &mdash; statutes compiled to WebAssembly, determinations rendered
            in your browser.
          </p>
        </Reveal>

        <Reveal className="mt-20 pt-10 border-t border-[var(--color-rule-subtle)] text-center">
          <p className="m-0 font-body text-[0.95rem] text-[var(--color-ink-muted)] leading-relaxed max-w-[640px] mx-auto">
            These are previews of what open, computable law makes possible.{" "}
            <span className="serif-italic text-[var(--color-ink-secondary)]">
              The layer underneath is the product
            </span>{" "}
            &mdash; explore it in{" "}
            <a
              href="https://axiom.org/app"
              className="text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] no-underline"
            >
              the Axiom app
            </a>
            .
          </p>
        </Reveal>
      </div>
    </div>
  );
}

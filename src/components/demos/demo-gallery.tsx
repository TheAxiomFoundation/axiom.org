"use client";

import { useSearchParams } from "next/navigation";
import { ArrowRightIcon } from "@/components/icons";

// The /demos path, NOT the shell's root — the root 308s to
// axiom.org/demos, which would recurse this very page inside its
// own iframe.
const DEMO_SHELL_URL = "https://axiom-demo-shell.vercel.app/demos";
// The link that opens the gallery full screen names axiom.org, which serves
// the shell's /demos files through a vercel.json rewrite. /demos itself is
// this page, so the link asks for the shell's index.html.
const DEMO_GALLERY_URL = "https://axiom.org/demos/index.html";

/** Modal ids the shell accepts via ?d= — mirrors its data.js. */
const SHELL_DEMO_IDS = new Set([
  "chatbot",
  "workflow",
  "snap",
  "microsim",
  "architecture",
]);

/** Demos that are off the gallery for now, as a sentence names them. */
const OFF_THE_GALLERY = new Map([
  ["builder", "the form builder"],
  ["guidance", "the guidance impact demo"],
]);

/** Renamed ids — old links keep landing on the right demo. */
const LEGACY_DEMO_IDS: Record<string, string> = { finbot: "chatbot" };

/** The id an address asks for with ?d=, whether the shell knows it or not. */
function useRequestedId(): string {
  const values = useSearchParams().getAll("d");
  const raw = values.length === 1 ? values[0] : "";
  return LEGACY_DEMO_IDS[raw] ?? raw;
}

/** The gallery with the demo named by ?d= open. */
export function DemoGallery() {
  const requested = useRequestedId();
  return (
    <GalleryFrame demo={SHELL_DEMO_IDS.has(requested) ? requested : null} />
  );
}

/** The old addresses of these demos redirect to /demos?d=<id>. */
export function OffTheGalleryNote() {
  const demo = OFF_THE_GALLERY.get(useRequestedId());
  if (!demo) return null;
  return (
    <p className="m-0 mt-5 font-body text-[1rem] text-[var(--color-ink-secondary)] leading-relaxed">
      We&apos;ve taken {demo} off the gallery for now.
    </p>
  );
}

/**
 * `demo` is the demo to open, or null for the gallery itself. Without it the
 * address has not been read yet: the frame keeps its place and stays empty,
 * so a browser never loads the gallery first and the demo after it.
 */
export function GalleryFrame({ demo }: { demo?: string | null }) {
  const query = demo ? `?d=${demo}` : "";
  return (
    <>
      {/* The shell doesn't fit an embedded frame on small screens
          (and some demos error inside it) — below md we link out
          instead. lazy + display:none makes the hidden iframe
          unlikely to load below md, but that's best-effort, and
          from md up this still embeds the gallery's five live
          demos — tap-to-load facades are axiom-demo-shell#7. */}
      <div className="hidden md:block border border-[var(--color-rule)] rounded-md overflow-hidden bg-[var(--color-paper-elevated)] shadow-[0_16px_48px_rgba(0,0,0,0.08)]">
        {demo === undefined ? (
          <div className="w-full h-[80vh] min-h-[640px]" />
        ) : (
          <iframe
            src={`${DEMO_SHELL_URL}/${query}`}
            title="Axiom demo gallery"
            loading="lazy"
            className="block w-full h-[80vh] min-h-[640px] border-0"
          />
        )}
      </div>
      <div className="md:hidden border border-[var(--color-rule)] rounded-md bg-[var(--color-paper-elevated)] p-8 text-center">
        <p className="m-0 mb-5 font-body text-[0.95rem] text-[var(--color-ink-secondary)] leading-relaxed">
          The gallery works best full-screen on mobile.
        </p>
        <a
          href={`${DEMO_GALLERY_URL}${query}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-md border border-[var(--color-rule)] px-6 py-3 font-mono text-[0.8rem] tracking-[0.12em] uppercase text-[var(--color-accent)] no-underline transition-colors hover:border-[var(--color-accent)]"
        >
          Open the gallery
          <ArrowRightIcon className="w-4 h-4" />
        </a>
      </div>
    </>
  );
}

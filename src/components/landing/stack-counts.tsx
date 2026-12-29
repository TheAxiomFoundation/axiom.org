import { cache } from "react";
import Link from "@/components/link";
import { getCoverageData } from "@/lib/axiom/coverage-page";
import { CtaArrow } from "./cta-link";

/**
 * The corpus census for the homepage's "What we publish" section: the same
 * totals /coverage counts up to, read from the same cached query. Each
 * piece renders nothing when the corpus is unreachable, so the homepage
 * never shows a stale or invented number.
 */

// LOCAL PREVIEW ONLY: `next dev` without corpus credentials has no totals,
// so the section would preview without its figures. These are the totals
// axiom.org/coverage served on December 28, 2026. Only `next dev` reads
// them; a build or a test never does. Delete before this ships if the team
// would sooner preview without figures.
const PREVIEW_TOTALS =
  process.env.NODE_ENV === "development"
    ? { jurisdictions: 225, documents: 37983, provisions: 446936, encodingFiles: 5533 }
    : null;

/** The totals, or null when the corpus is unreachable. Also read by the
 *  encoder story's last frame. */
export const loadTotals = cache(async () => {
  const data = await getCoverageData();
  if (data) return { ...data.totals, preview: false };
  return PREVIEW_TOTALS ? { ...PREVIEW_TOTALS, preview: true } : null;
});

const count = (n: number) => n.toLocaleString("en-US");

function Figures({ items }: { items: { n: number; label: string }[] }) {
  return (
    <dl className="layer-figures mt-4 mb-0 flex flex-wrap gap-x-10 gap-y-4">
      {items.map((item) => (
        <div key={item.label}>
          <dd className="layer-figure m-0 font-display text-[clamp(2rem,3.4vw,2.6rem)] font-light leading-none text-[var(--color-ink)]">
            {count(item.n)}
          </dd>
          <dt className="mt-2 font-mono text-[0.78rem] tracking-[0.14em] uppercase text-[var(--color-ink-muted)]">
            {item.label}
          </dt>
        </div>
      ))}
    </dl>
  );
}

/** Layer 01: provisions and the source documents that hold them. */
export async function SourceCounts() {
  const totals = await loadTotals();
  if (!totals) return null;
  return (
    <Figures
      items={[
        { n: totals.provisions, label: "provisions" },
        { n: totals.documents, label: "source documents" },
      ]}
    />
  );
}

/** Layer 02: RuleSpec encoding files. */
export async function EncodingCounts() {
  const totals = await loadTotals();
  if (!totals) return null;
  return (
    <Figures items={[{ n: totals.encodingFiles, label: "RuleSpec encoding files" }]} />
  );
}

/** The encoder story's last frame: the provisions the corpus holds. */
export async function ProvisionsFigure() {
  const totals = await loadTotals();
  if (!totals) return null;
  return (
    <span className="jv-fig" data-testid="journey-provisions">
      <b>{count(totals.provisions)}</b>
      <span>provisions in the source corpus</span>
    </span>
  );
}

/** The encoder story's last frame: the RuleSpec encoding files. */
export async function EncodingFilesFigure() {
  const totals = await loadTotals();
  if (!totals) return null;
  return (
    <span className="jv-fig" data-testid="journey-encodings">
      <b>{count(totals.encodingFiles)}</b>
      <span>encoding files</span>
    </span>
  );
}

/** The encoder story's last frame: where its two counts were taken. */
export async function JourneyCountsNote() {
  const totals = await loadTotals();
  if (!totals) return null;
  return (
    <small className="jv-stamp" data-testid="journey-counts-note">
      {totals.preview
        ? "Local preview: totals from axiom.org/coverage on December 28, 2026."
        : `Counted from the live corpus across ${count(totals.jurisdictions)} jurisdictions.`}
    </small>
  );
}

/** Where the figures come from, with the link to the breakdown. */
export async function CountsNote() {
  const totals = await loadTotals();
  if (!totals) return null;
  return (
    <p
      className="mt-10 mb-0 font-body text-[1rem] text-[var(--color-ink-muted)] text-pretty"
      data-testid="stack-counts-note"
    >
      {totals.preview
        ? `Local preview: totals from axiom.org/coverage on December 28, 2026, across ${count(totals.jurisdictions)} jurisdictions.`
        : `Counted from the live corpus across ${count(totals.jurisdictions)} jurisdictions.`}{" "}
      <Link
        href="/coverage"
        className="cta-link"
      >
        See the breakdown
        <CtaArrow />
      </Link>
    </p>
  );
}

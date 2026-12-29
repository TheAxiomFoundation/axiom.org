"use client";

import Link from "@/components/link";
import { topLevelLabel } from "@/lib/axiom/top-level-label";
import type { RuleReference } from "@/lib/supabase";
import type { InlineReference } from "@/lib/axiom/inline-references";

/**
 * Format a canonical Axiom citation_path into a human-readable label.
 *
 * Examples:
 *   us/statute/7/2014         -> "7 USC § 2014"
 *   us/statute/26/32/a/1      -> "26 USC § 32 (a)(1)"
 *   us/regulation/7/273       -> "7 CFR Part 273"
 *   us/regulation/7/273/9     -> "7 CFR § 273.9"
 *   us/regulation/7/273/subpart-d -> "7 CFR 273 Subpart D"
 *   us-ny/statute/tax/606     -> "NY Tax § 606"
 *   us-dc/statute/47/47-1801  -> "DC § 47-1801"
 */
export function formatCitationLabel(path: string): string {
  const parts = path.split("/");
  if (parts.length >= 4 && parts[1] === "statute") {
    const [jurisdiction, , title, section, ...rest] = parts;
    const restSuffix = rest.length ? ` (${rest.join(")(")})` : "";
    if (jurisdiction === "us") return `${title} USC § ${section}${restSuffix}`;
    if (jurisdiction === "us-co" && title === "crs") {
      return `CO CRS § ${section}${restSuffix}`;
    }
    if (jurisdiction.startsWith("us-")) {
      const state = jurisdiction.slice(3).toUpperCase();
      return `${state} ${title} § ${section}${restSuffix}`;
    }
  }
  if (parts.length >= 4 && parts[1] === "regulation") {
    const [jurisdiction, , title, part, ...rest] = parts;
    if (jurisdiction === "us") {
      if (!rest.length) return `${title} CFR Part ${part}`;
      const first = rest[0];
      if (first.startsWith("subpart-")) {
        return `${title} CFR ${part} Subpart ${first.slice("subpart-".length).toUpperCase()}`;
      }
      const restSuffix = rest.length > 1 ? ` (${rest.slice(1).join(")(")})` : "";
      return `${title} CFR § ${part}.${first}${restSuffix}`;
    }
    if (jurisdiction.startsWith("us-")) {
      // State regulations are not CFR — label them with the state and
      // the section identifier, which is self-contained ("He-W 734.01").
      const state = jurisdiction.slice(3).toUpperCase();
      const restSuffix = rest.length ? ` (${rest.join(")(")})` : "";
      return `${state} reg. ${part}${restSuffix}`;
    }
  }
  return path;
}


/** Where the referenced provision lives in the corpus tree, as a
 *  compact crumb trail: "US Federal › Statutes › Title 26 › § 63".
 *  Previews the destination before the reader commits to the jump. */
export function citationTreeCrumb(path: string): string {
  const parts = path.split("/").filter(Boolean);
  if (parts.length < 2) return path;
  const [jurisdiction, docType, ...rest] = parts;
  const jurisdictionLabel =
    jurisdiction === "us"
      ? "US Federal"
      : jurisdiction.startsWith("us-")
        ? jurisdiction.slice(3).toUpperCase()
        : jurisdiction.toUpperCase();
  const docLabel =
    docType.charAt(0).toUpperCase() +
    docType.slice(1) +
    (docType.endsWith("s") || docType === "guidance" ? "" : "s");
  const crumbs = [jurisdictionLabel, docLabel];
  if (rest.length > 0) {
    crumbs.push(
      docType === "statute" || docType === "regulation"
        ? topLevelLabel(jurisdiction, docType, rest[0])
        : rest[0].toUpperCase()
    );
  }
  if (rest.length > 1) {
    const section = rest[1].startsWith("subpart-")
      ? `Subpart ${rest[1].slice("subpart-".length).toUpperCase()}`
      : `§ ${rest[1]}`;
    crumbs.push(section);
  }
  if (rest.length > 2) crumbs.push(`(${rest.slice(2).join(")(")})`);
  return crumbs.join(" › ");
}

function RefItem({
  ref,
  hrefPrefix = "",
}: {
  ref: InlineReference;
  hrefPrefix?: string;
}) {
  // Incoming refs carry offsets into the citing rule's body; pass
  // them through as ``?mark=start-end`` so the target page scrolls
  // to and highlights the exact citing passage. ``mt`` carries the
  // cited text so the target page can verify the offsets against its
  // own body and re-anchor when they are stale.
  const markQuery =
    ref.direction === "incoming"
      ? `?mark=${ref.start_offset}-${ref.end_offset}&mt=${encodeURIComponent(
          ref.citation_text
        )}`
      : "";
  // Inferred refs are regex-derived and unverified below section
  // level — a hallucinated subsection chain 404s. Link them to the
  // section root (always real); the label still names the claimed
  // subsection.
  const targetPath = ref.inferred
    ? ref.other_citation_path.split("/").slice(0, 4).join("/")
    : ref.other_citation_path;
  const href = `${hrefPrefix}/${targetPath}${markQuery}`;
  const label = formatCitationLabel(ref.other_citation_path);
  const resolved = ref.direction === "incoming" ? true : ref.target_resolved;

  const linkClasses = resolved
    ? "text-[var(--color-accent)] hover:underline"
    : "text-[var(--color-ink-secondary)] cursor-help";
  const title = resolved
    ? ref.inferred
      ? `Inferred link to ${ref.other_citation_path}`
      : ref.other_heading || ref.other_citation_path
    : `${ref.other_citation_path} — not yet ingested`;

  return (
    <li className="py-2">
      <span className="flex items-baseline gap-3">
        <Link
          href={href}
          className={`font-mono text-xs ${linkClasses}`}
          title={title}
          {...(resolved && { "data-cite": ref.other_citation_path })}
        >
          {label}
        </Link>
        {ref.other_heading && (
          <span className="text-sm text-[var(--color-ink-secondary)] leading-snug">
            {ref.other_heading}
          </span>
        )}
        {!resolved && (
          <span className="font-mono text-[10px] uppercase text-[var(--color-ink-muted)]">
            pending
          </span>
        )}
        {ref.inferred && (
          <span className="font-mono text-[10px] uppercase text-[var(--color-ink-muted)]">
            inferred
          </span>
        )}
      </span>
      <span className="mt-0.5 block font-mono text-[10px] tracking-wide text-[var(--color-ink-muted)]">
        {citationTreeCrumb(ref.other_citation_path)}
      </span>
    </li>
  );
}

function RefGroup({
  title,
  subtitle,
  refs,
  isFirst,
  hrefPrefix = "",
}: {
  title: string;
  subtitle: string;
  refs: InlineReference[];
  isFirst: boolean;
  hrefPrefix?: string;
}) {
  if (refs.length === 0) return null;
  return (
    <section className={isFirst ? "" : "mt-6 pt-6 border-t border-[var(--color-rule)]"}>
      <div className="eyebrow mb-2">{title}</div>
      <p className="text-xs text-[var(--color-ink-muted)] mb-3 leading-relaxed">
        {subtitle}
      </p>
      <ul className="divide-y divide-[var(--color-rule-subtle)] m-0 p-0 list-none">
        {refs.map((ref, i) => (
          <RefItem
            key={`${ref.direction}-${i}-${ref.other_citation_path}`}
            ref={ref}
            hrefPrefix={hrefPrefix}
          />
        ))}
      </ul>
    </section>
  );
}

export function ReferencesPanel({
  outgoing,
  incoming,
  hrefPrefix = "",
}: {
  outgoing: InlineReference[];
  incoming: RuleReference[];
  /** Route prefix for citation links — the v2 reader passes
   *  "/axiom/v2" so navigation stays inside the new surface. */
  hrefPrefix?: string;
}) {
  if (outgoing.length === 0 && incoming.length === 0) return null;

  return (
    <div data-testid="references-panel">
      <RefGroup
        isFirst
        title="References"
        subtitle={`This rule cites ${outgoing.length} other ${outgoing.length === 1 ? "rule" : "rules"}.`}
        refs={outgoing}
        hrefPrefix={hrefPrefix}
      />
      <RefGroup
        isFirst={outgoing.length === 0}
        title="Referenced by"
        subtitle={`${incoming.length} other ${incoming.length === 1 ? "rule cites" : "rules cite"} this one.`}
        refs={incoming}
        hrefPrefix={hrefPrefix}
      />
    </div>
  );
}

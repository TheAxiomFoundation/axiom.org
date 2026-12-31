import {
  DataUnavailableError,
  isNotOneRow,
  sentRows,
} from "@/lib/data-unavailable";
import {
  supabaseCorpus,
  supabaseEncodings,
  getRuleReferences,
  type Rule,
  type RuleReference,
  type RuleEncodingData,
} from "@/lib/supabase";
import {
  resolveAxiomPath,
  buildBreadcrumbs,
  type BreadcrumbItem,
} from "@/lib/tree-data";
import { enDashCitationSegments } from "@/lib/axiom/citation-path";
import { getProvisionByCitationPath } from "@/lib/axiom/navigation-index/read";
import { NAVIGATION_NODES_VIEW } from "@/lib/axiom/navigation-index/table";
import type { NavigationNodeRow } from "@/lib/axiom/navigation-index/types";
import { parseRuleSpec } from "@/lib/axiom/rulespec/doc";
import { moduleSourcePaths } from "@/lib/axiom/rulespec/source-citations";
import { isGatedJurisdiction } from "@/lib/axiom/rulespec/index-visibility";
import {
  getProvisionCoverage,
  type ProvisionProgramCoverage,
} from "@/lib/axiom/runtime/coverage";
import {
  listParityCases,
  type ParityCaseSummary,
} from "@/lib/axiom/runtime/api";
import {
  getSectionEncoding,
  indexHoldsNothing,
  SYNTHETIC_ROOT_PREFIX,
  type SectionEncoding,
} from "@/lib/axiom/section-encoding";

/**
 * Data assembly for the v2 server-rendered section page: one reading
 * column holding a provision and its full descendant subtree, plus
 * the navigation context around it (breadcrumbs, table of contents,
 * prev/next siblings).
 *
 * Everything here is fetched server-side in a handful of parallel
 * queries so the page can be cached/ISR'd later without a client
 * data-fetch waterfall. References are fetched via RPC only for the
 * section root; descendant bodies still get inline links through the
 * inferred-reference pass in RuleBody (no per-descendant RPC fan-out
 * — a subtree-references RPC is the planned follow-up).
 */

const SUBTREE_LIMIT = 600;
const SECTION_QUERY_TIMEOUT_MS = 4000;

export interface SectionProvision {
  rule: Rule;
  /** In-page anchor id, e.g. "a-1-B" for …/32/a/1/B under …/32. */
  anchor: string;
  /** Subsection designator chain relative to the root, e.g. "(a)(1)(B)". */
  designator: string;
  /** Depth below the section root (1 = direct child). */
  relativeDepth: number;
}

export interface SectionTocEntry {
  anchor: string;
  label: string;
  children: SectionTocEntry[];
}

export interface SectionNeighbor {
  citationPath: string;
  label: string;
}

/**
 * A top-level subsection sliced out of a section-granular body. The
 * corpus currently stores most sections as one provision row whose
 * body holds the whole section text, so the reading column derives
 * subsection structure by parsing "(a) …" markers instead of
 * fetching descendant rows.
 */
export interface BodyChunk {
  anchor: string;
  designator: string;
  /** Short preview of the subsection's opening text, for the TOC. */
  label: string;
  text: string;
  /** Offset of ``text`` within the full body. */
  start: number;
}

export interface SectionPageData {
  citationPath: string;
  root: Rule;
  breadcrumbs: BreadcrumbItem[];
  provisions: SectionProvision[];
  /**
   * Body-derived subsection chunks; used when the corpus has no
   * descendant rows (the common case today). ``intro`` is any text
   * before the first subsection marker.
   */
  intro: string | null;
  bodyChunks: BodyChunk[];
  toc: SectionTocEntry[];
  rootRefs: RuleReference[];
  /**
   * The root body as ingested, before descendant-duplication
   * trimming — the inferred-reference pass reads this so citations
   * survive the dedupe.
   */
  refBody?: string | null;
  /** RuleSpec encoding for the section (encoding_runs or GitHub). */
  encoding: RuleEncodingData | null;
  /** The rules did not load: none are shown, and the page says so. */
  rulesUnavailable?: true;
  /** Rules from ``encoding`` mapped to their subsection anchors. */
  encodedRules: EncodedRuleLink[];
  /**
   * Executable runtime packages containing rules derived from this
   * provision (the provision↔program join). Empty when the runtime
   * API is unconfigured.
   */
  programs: ProvisionProgramCoverage[];
  /** Rule name → repo file path (the file half of its legal ID). */
  ruleFiles: Record<string, string>;
  /** Modules with materialized rules that cite this provision. */
  citedByFiles: SectionEncoding["citedByFiles"];
  /** Citing rules (or, from the fallback, modules) not shown because the
   *  reverse lookup is bounded. */
  citedByOverflow: number;
  citedByOverflowUnit: SectionEncoding["citedByOverflowUnit"];
  /**
   * Set when the requested path was deeper than the ingested corpus
   * row (e.g. …/26/32/a on a section-granular corpus): the section
   * renders in full and the reader highlights + scrolls to this
   * subsection anchor.
   */
  focusAnchor: string | null;
  prev: SectionNeighbor | null;
  next: SectionNeighbor | null;
  /** True when the subtree hit SUBTREE_LIMIT and was cut off. */
  truncated: boolean;
  /**
   * How much of the section the encodings cover: distinct top-level
   * subsections with rules vs. subsections total. Null when the
   * section has no subsection structure to measure against.
   */
  encodedCoverage: { encodedUnits: number; totalUnits: number } | null;
  /**
   * External comparisons declared by the parity cases of the first
   * covering program that has any, with their latest published
   * results (see `listParityCases`).
   */
  externalComparisons: DeclaredExternalComparisons | null;
}

/** A match observed longer ago than this no longer counts. The API
 *  measures each comparison daily; a result this old means the
 *  measurements stopped reaching the deployment. */
export const EXTERNAL_MATCH_MAX_AGE_DAYS = 7;

/** How far ahead of this server's clock a result may be dated and still
 *  count. The timestamp comes from the hosted API, not from this clock,
 *  so five minutes of tolerance absorbs skew between the two. A result
 *  dated further ahead is not a current one: without this bound it
 *  would count from now until seven days after whatever date it
 *  carries. The chip shows that timestamp's date, so the date can lead
 *  this server's clock by up to the tolerance. */
export const EXTERNAL_MATCH_CLOCK_SKEW_MS = 5 * 60_000;

/** An RFC 3339 date-time (section 5.6), which always names its UTC
 *  offset. axiom-api's OpenAPI schema declares `observed_at` as
 *  `format: date-time`. */
const RFC3339_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/;

/**
 * The instant an RFC 3339 date-time names: its whole milliseconds since
 * the epoch, and whether it lies strictly after them (a nonzero digit
 * past the third fractional one). Null for anything else, so nothing
 * here depends on how leniently `Date.parse` reads a string:
 * - no UTC offset, which `Date.parse` reads in this server's timezone,
 *   so the result would count or not depending on where the page
 *   renders;
 * - a field out of range (February 30th, hour 24, offset +24:00), which
 *   `Date.parse` rolls over into another instant;
 * - a leap second (:60), which `Date.parse` rejects anyway;
 * - any other text, including text after a valid date-time.
 */
export function rfc3339Instant(value: string): { ms: number; later: boolean } | null {
  const fields = RFC3339_DATE_TIME.exec(value);
  if (!fields) return null;
  const [year, month, day, hour, minute, second] = fields.slice(1, 7).map(Number);
  const fraction = fields[7] ?? "";
  const [sign, offsetHour, offsetMinute] = [fields[8], Number(fields[9] ?? 0), Number(fields[10] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (offsetHour > 23 || offsetMinute > 59) return null;
  // setUTCFullYear, unlike Date.UTC, keeps years 0-99 as written, and
  // rolls an out-of-range month or day over, which the check below sees.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  date.setUTCHours(hour, minute, second, Number(fraction.slice(0, 3).padEnd(3, "0")));
  const offset = (sign === "-" ? -1 : 1) * (offsetHour * 60 + offsetMinute) * 60_000;
  return { ms: date.getTime() - offset, later: /[1-9]/.test(fraction.slice(3)) };
}

export interface ExternalResultCounts {
  match: number;
  known_difference: number;
  diff: number;
  errored: number;
  /** No result; a result whose timestamp is missing or is not a valid
   *  RFC 3339 date-time (see rfc3339Instant); or a result outside the
   *  freshness window: older than EXTERNAL_MATCH_MAX_AGE_DAYS, or dated
   *  more than EXTERNAL_MATCH_CLOCK_SKEW_MS ahead of now. */
  none: number;
}

export interface DeclaredExternalComparisons {
  programId: string;
  jurisdiction: string;
  /** One entry per engine, in first-declared order. */
  engines: Array<{
    engine: string;
    /** Parity cases of this program that declare this engine. */
    caseCount: number;
    caseDescriptions: string[];
    /** Cases whose every comparison with this engine has a current
     *  `match` result. Never more than caseCount. */
    matchingCaseCount: number;
    /** The oldest observation behind those matches (ISO), or null. */
    matchingAsOf: string | null;
    /** The engine versions those matches reported. */
    matchingEngineVersions: string[];
    /** This engine's declared comparisons by current result status. */
    resultCounts: ExternalResultCounts;
  }>;
}

/**
 * Whether a published result still counts: it has a status, its
 * timestamp is a valid RFC 3339 date-time, and the instant it names
 * lies within [now - EXTERNAL_MATCH_MAX_AGE_DAYS,
 * now + EXTERNAL_MATCH_CLOCK_SKEW_MS], both ends included, to the
 * last fractional digit.
 */
function currentResult(
  result: ParityCaseSummary["comparisonResults"][number],
  now: Date,
): result is ParityCaseSummary["comparisonResults"][number] & {
  status: NonNullable<ParityCaseSummary["comparisonResults"][number]["status"]>;
  observedAt: string;
} {
  if (!result.status || !result.observedAt) return false;
  const observed = rfc3339Instant(result.observedAt);
  if (!observed) return false;
  // 0 <= age <= the maximum, with the lower bound relaxed by the
  // clock-skew tolerance. A result dated further ahead than that is
  // not fresh, so it shows no chip. The instant is observed.ms, or a
  // fraction of a millisecond after it when observed.later: that can
  // only push it past the newest edge, never before the oldest.
  const oldest = now.getTime() - EXTERNAL_MATCH_MAX_AGE_DAYS * 86_400_000;
  const newest = now.getTime() + EXTERNAL_MATCH_CLOCK_SKEW_MS;
  return (
    observed.ms >= oldest &&
    (observed.ms < newest || (observed.ms === newest && !observed.later))
  );
}

/**
 * The first covering program (in coverage order) with a parity case
 * that declares an external comparison, grouped by engine so each
 * engine's case count covers only the cases that name it. A case
 * counts as matching an engine only when every comparison it declares
 * with that engine has a current `match` result.
 */
export function declaredExternalComparisons(
  programs: ReadonlyArray<Pick<ProvisionProgramCoverage, "programId" | "jurisdiction">>,
  parityCases: ReadonlyArray<ParityCaseSummary>,
  now: Date = new Date(),
): DeclaredExternalComparisons | null {
  for (const program of programs) {
    const byEngine = new Map<string, ParityCaseSummary[]>();
    for (const item of parityCases) {
      if (
        item.jurisdiction !== program.jurisdiction ||
        item.program_id !== program.programId
      ) {
        continue;
      }
      for (const engine of new Set(item.comparisonEngines)) {
        const cases = byEngine.get(engine) ?? [];
        cases.push(item);
        byEngine.set(engine, cases);
      }
    }
    if (byEngine.size > 0) {
      return {
        programId: program.programId,
        jurisdiction: program.jurisdiction,
        engines: Array.from(byEngine, ([engine, cases]) => {
          const resultCounts: ExternalResultCounts = {
            match: 0,
            known_difference: 0,
            diff: 0,
            errored: 0,
            none: 0,
          };
          const matched: Array<{ observedAt: string; engineVersion: string | null }> = [];
          let matchingCaseCount = 0;
          for (const item of cases) {
            const results = (item.comparisonResults ?? []).filter(
              (result) => result.engine === engine,
            );
            for (const result of results) {
              resultCounts[currentResult(result, now) ? result.status! : "none"] += 1;
            }
            if (
              results.length > 0 &&
              results.every(
                (result) => currentResult(result, now) && result.status === "match",
              )
            ) {
              matchingCaseCount += 1;
              matched.push(
                ...results.map((result) => ({
                  observedAt: result.observedAt!,
                  engineVersion: result.engineVersion,
                })),
              );
            }
          }
          // Every matched timestamp passed currentResult, so it parses.
          const instant = (observedAt: string) => rfc3339Instant(observedAt)!.ms;
          const oldest = matched.reduce<string | null>(
            (current, entry) =>
              current === null || instant(entry.observedAt) < instant(current)
                ? entry.observedAt
                : current,
            null,
          );
          return {
            engine,
            caseCount: cases.length,
            caseDescriptions: cases.map((item) => item.description).filter(Boolean),
            matchingCaseCount,
            matchingAsOf: oldest,
            matchingEngineVersions: Array.from(
              new Set(
                matched
                  .map((entry) => entry.engineVersion)
                  .filter((version): version is string => Boolean(version)),
              ),
            ),
            resultCounts,
          };
        }),
      };
    }
  }
  return null;
}

/**
 * Segment-wise numeric-aware citation-path ordering: "…/2" sorts
 * before "…/10", and shorter paths sort before their descendants.
 */
export function compareCitationPaths(a: string, b: string): number {
  const as = a.split("/");
  const bs = b.split("/");
  const len = Math.min(as.length, bs.length);
  for (let i = 0; i < len; i++) {
    const cmp = as[i].localeCompare(bs[i], undefined, {
      numeric: true,
      sensitivity: "base",
    });
    if (cmp !== 0) return cmp;
  }
  return as.length - bs.length;
}

export function subtreeAnchor(rootPath: string, citationPath: string): string {
  if (!citationPath.startsWith(`${rootPath}/`)) return "";
  return citationPath
    .slice(rootPath.length + 1)
    .split("/")
    .join("-");
}

export function relativeDesignator(
  rootPath: string,
  citationPath: string,
): string {
  if (!citationPath.startsWith(`${rootPath}/`)) return "";
  return citationPath
    .slice(rootPath.length + 1)
    .split("/")
    .map((seg) => `(${seg})`)
    .join("");
}

function tocLabel(designator: string, heading: string | null): string {
  const trimmed = heading?.trim();
  return trimmed ? `${designator} ${trimmed}` : designator;
}

/**
 * Nest the (path-sorted) subtree into a TOC. Only the first
 * ``maxDepth`` levels below the root are included — deeper paragraphs
 * are readable in the column but don't need TOC rows.
 */
export function buildSectionToc(
  provisions: SectionProvision[],
  maxDepth = 2,
): SectionTocEntry[] {
  const rootEntries: SectionTocEntry[] = [];
  const byAnchor = new Map<string, SectionTocEntry>();

  for (const provision of provisions) {
    if (provision.relativeDepth > maxDepth) continue;
    const entry: SectionTocEntry = {
      anchor: provision.anchor,
      label: tocLabel(provision.designator, provision.rule.heading),
      children: [],
    };
    byAnchor.set(provision.anchor, entry);
    if (provision.relativeDepth === 1) {
      rootEntries.push(entry);
      continue;
    }
    const parentAnchor = provision.anchor.split("-").slice(0, -1).join("-");
    const parent = byAnchor.get(parentAnchor);
    if (parent) {
      parent.children.push(entry);
    } else {
      rootEntries.push(entry);
    }
  }

  return rootEntries;
}

/** An encoded rule tied back to the subsections it implements. */
export interface EncodedRuleLink {
  name: string;
  kind: string | null;
  /** Top-level subsection anchors ("a", "b", …) cited by the rule's
   *  source; empty when it doesn't cite a subsection of this
   *  section. Rules often cite several — eitc_maximum implements
   *  32(a)(2)(A) using the tables in 32(b). */
  anchors: string[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Map each rule in the section's RuleSpec to the subsection it
 * implements, using the rule's ``source`` citation ("26 USC
 * 32(b)(1)" → subsection "b"). Rules citing other sections or the
 * section as a whole get a null anchor and stay rail-only.
 */
export function mapRulesToSubsections(
  citationPath: string,
  rulespecContent: string | null,
): EncodedRuleLink[] {
  if (!rulespecContent) return [];
  const doc = parseRuleSpec(rulespecContent);
  if (!doc) return [];
  const section = citationPath.split("/").at(-1) ?? "";
  if (!section) return [];
  // A source like "26 USC 32(a), 32(c)(1)(E), 32(i)" cites several
  // subsections; capture the letter after every "<section>(" token.
  const sourceRe = new RegExp(
    `(?:§+\\s*)?${escapeRegExp(section)}\\s*\\(([a-z]{1,2})\\)`,
    "g",
  );
  return doc.rules.map((rule) => {
    const source = rule.source ?? "";
    const anchors = Array.from(
      new Set(Array.from(source.matchAll(sourceRe), (match) => match[1])),
    );
    return {
      name: rule.name,
      kind: rule.kind ?? null,
      anchors,
    };
  });
}

/**
 * Deep-page variant of the rule↔provision join: the requested page
 * sits BELOW the encoded module (e.g. 7 CFR 273.10(e)(2)(ii)(A) under
 * the section-granular ``regulations/7-cfr/273/10`` file). File
 * anchors can't help — there are no deeper files — so match each
 * rule's full ``source`` parenthetical chain against the page's
 * relative segments: keep rules citing this paragraph or below, and
 * anchor them to the page's own next-level unit when the citation
 * goes deeper still.
 */
export function mapRulesToDeepPath(
  encodingRootPath: string,
  relSegments: string[],
  rulespecContent: string | null,
): EncodedRuleLink[] {
  if (!rulespecContent || relSegments.length === 0) return [];
  const doc = parseRuleSpec(rulespecContent);
  if (!doc) return [];
  const section = encodingRootPath.split("/").at(-1) ?? "";
  if (!section) return [];
  // "273.10(e)(2)(ii)(A)" → chains of parenthetical segments after
  // the section number; a source may cite several chains.
  const chainRe = new RegExp(
    `(?:§+\\s*)?${escapeRegExp(section)}((?:\\s*\\([A-Za-z0-9]{1,4}\\))+)`,
    "g",
  );
  const rel = relSegments.map((segment) => segment.toLowerCase());
  const links: EncodedRuleLink[] = [];
  for (const rule of doc.rules) {
    const source = rule.source ?? "";
    const anchors = new Set<string>();
    let cited = false;
    for (const match of source.matchAll(chainRe)) {
      const segments = Array.from(
        match[1].matchAll(/\(([A-Za-z0-9]{1,4})\)/g),
        (seg) => seg[1],
      );
      const lower = segments.map((segment) => segment.toLowerCase());
      const within =
        lower.length >= rel.length &&
        rel.every((segment, index) => lower[index] === segment);
      if (!within) continue;
      cited = true;
      const next = segments[rel.length];
      if (next) anchors.add(next);
    }
    if (!cited) continue;
    links.push({
      name: rule.name,
      kind: rule.kind ?? null,
      anchors: Array.from(anchors),
    });
  }
  return links;
}

/**
 * Union file-path-derived anchors (subsection-granular repo files)
 * into the source-citation-derived links. File anchors are
 * authoritative — the repo path *is* the legal ID — so they fill in
 * rules whose ``source`` strings the citation regex can't parse.
 */
export function applyFileAnchors(
  links: EncodedRuleLink[],
  fileAnchors: Record<string, string[]>,
): EncodedRuleLink[] {
  return links.map((link) => {
    const extra = fileAnchors[link.name];
    if (!extra || extra.length === 0) return link;
    const anchors = Array.from(new Set([...link.anchors, ...extra]));
    return anchors.length === link.anchors.length ? link : { ...link, anchors };
  });
}

/**
 * Rail scroll-spy chunks for corpus-row-backed sections. Body-parsed
 * sections hand the rail their BodyChunks; sections with real
 * descendant rows previously handed it nothing, leaving the rail
 * stuck in flat "everything" mode with no follow behavior. Each
 * top-level provision becomes one chunk whose text aggregates its
 * whole subtree, so per-node reference scoping keeps working.
 */
export function railChunksFromProvisions(
  provisions: SectionProvision[],
): Array<{ anchor: string; designator: string; label: string; text: string }> {
  const chunks: Array<{
    anchor: string;
    designator: string;
    label: string;
    text: string;
  }> = [];
  let current: (typeof chunks)[number] | null = null;
  for (const provision of provisions) {
    if (provision.relativeDepth === 1) {
      const heading = provision.rule.heading?.trim();
      current = {
        anchor: provision.anchor,
        designator: provision.designator,
        label: heading
          ? `${provision.designator} ${heading}`
          : provision.designator,
        text: provision.rule.body ?? "",
      };
      chunks.push(current);
    } else if (
      current &&
      provision.anchor.startsWith(`${current.anchor}-`) &&
      provision.rule.body
    ) {
      current.text += `\n${provision.rule.body}`;
    }
  }
  return chunks;
}

const LABEL_PREVIEW_LEN = 56;

function chunkLabel(designator: string, text: string): string {
  const firstLine = text.split("\n", 1)[0] ?? "";
  let rest = firstLine.replace(/^\([^)]+\)\s*/, "").trim();
  if (!rest) return designator;
  // The corpus flattens each subsection to one line, so the USLM
  // heading runs straight into the first nested marker or chapeau:
  // "(a) Allowance of credit (1) In general …", "(b) Percentages
  // and amounts For purposes of subsection (a)—". Cutting at those
  // boundaries recovers the clean heading.
  const nested = rest.search(/\s\((?:\d+|[A-Z])\)\s|\sFor purposes of\b/);
  if (nested > 0) rest = rest.slice(0, nested).trim();
  if (rest.length <= LABEL_PREVIEW_LEN) return `${designator} ${rest}`;
  const cut = rest.slice(0, LABEL_PREVIEW_LEN);
  const lastSpace = cut.lastIndexOf(" ");
  return `${designator} ${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * Ordering rank for lowercase subsection designators: a < b < … < z
 * < aa < bb (USC doubles letters after z).
 */
function designatorRank(designator: string): number {
  return (designator.length - 1) * 26 + (designator.charCodeAt(0) - 97);
}

/**
 * Slice a section-granular body into top-level subsection chunks.
 *
 * A chunk starts at a line-leading "(a)"-style lowercase marker.
 * Nested markers — "(1)", "(A)", and roman "(i)" — must not open a
 * chunk, so markers are accepted only in strictly increasing
 * alphabetical order. Strictly increasing (rather than exactly
 * sequential) matters on real text: repealed subsections leave gaps
 * — current 26 USC § 32 runs (a)–(f) then jumps to (i)–(n).
 * Returns no chunks when fewer than two subsections are found — a
 * single match is more likely a false positive than a
 * one-subsection section.
 */
export function splitBodyIntoSubsections(body: string): {
  intro: string | null;
  chunks: BodyChunk[];
} {
  const markerRe = /^\(([a-z]{1,2})\)\s/gm;
  const boundaries: Array<{ designator: string; start: number }> = [];
  let previousRank = -1;
  let match: RegExpExecArray | null;
  while ((match = markerRe.exec(body)) !== null) {
    const designator = match[1];
    const rank = designatorRank(designator);
    if (rank <= previousRank) continue;
    boundaries.push({ designator, start: match.index });
    previousRank = rank;
  }

  if (boundaries.length < 2) {
    return { intro: null, chunks: [] };
  }

  const chunks: BodyChunk[] = boundaries.map((boundary, index) => {
    const end =
      index + 1 < boundaries.length ? boundaries[index + 1].start : body.length;
    const text = body.slice(boundary.start, end).replace(/\s+$/, "");
    return {
      anchor: boundary.designator,
      designator: `(${boundary.designator})`,
      label: chunkLabel(`(${boundary.designator})`, text),
      text,
      start: boundary.start,
    };
  });

  const introText = body.slice(0, boundaries[0].start).trim();
  return { intro: introText.length > 0 ? introText : null, chunks };
}

/**
 * References relevant to one chunk: outgoing refs whose citation
 * text appears in the chunk. RuleBody re-anchors offsets against the
 * chunk body, so offset translation is unnecessary.
 */
export function refsForChunk(
  refs: RuleReference[],
  chunkText: string,
): RuleReference[] {
  return refs.filter(
    (ref) =>
      ref.direction === "outgoing" &&
      Boolean(ref.citation_text) &&
      chunkText.includes(ref.citation_text),
  );
}

/**
 * Stand-in section root for paths whose corpus rows exist only below
 * the section (subsection-granular ingestion with no section row).
 * The synthetic id never matches a DB row, so encoding lookups fall
 * through to the citation-path-keyed mirror, which is what actually
 * serves them.
 */
function synthesizeSectionRoot(
  citationPath: string,
  resolved: ReturnType<typeof resolveAxiomPath>,
  navLabel: string | undefined,
): Rule {
  const segments = citationPath.split("/");
  return {
    id: `${SYNTHETIC_ROOT_PREFIX}${citationPath}`,
    jurisdiction: resolved.jurisdiction?.slug ?? segments[0],
    doc_type: segments[1] ?? "statute",
    parent_id: null,
    level: segments.length - 1,
    ordinal: null,
    heading: navLabel ?? null,
    body: null,
    effective_date: null,
    repeal_date: null,
    source_url: null,
    source_path: null,
    citation_path: citationPath,
    rulespec_path: null,
    has_rulespec: false,
    created_at: "",
    updated_at: "",
  };
}

/**
 * What a read of the corpus answered. A read that failed or took too long
 * throws: it doesn't say that there is no such provision, and a page
 * without it would show part of the law as the whole.
 */
async function answered<T extends { error: unknown }>(
  query: PromiseLike<T>,
): Promise<T> {
  const result = await withTimeout<T | null>(
    query,
    SECTION_QUERY_TIMEOUT_MS,
    null,
  );
  if (!result || (result.error && !isNotOneRow(result.error))) {
    throw new DataUnavailableError("The provision did not load.", {
      cause: result?.error,
    });
  }
  return result;
}

/** The provision at a path, or null when no single row holds it. Throws
 *  when the read failed. */
async function provisionAt(citationPath: string): Promise<Rule | null> {
  try {
    return await getProvisionByCitationPath(citationPath);
  } catch (error) {
    if (error instanceof Error && isNotOneRow(error.cause)) return null;
    throw error;
  }
}

async function getSubtreeProvisions(
  citationPath: string,
): Promise<{ provisions: Rule[]; truncated: boolean }> {
  const result = await answered(
    supabaseCorpus
      .from("current_provisions")
      .select("*")
      .gte("citation_path", `${citationPath}/`)
      .lt("citation_path", `${citationPath}~`)
      .limit(SUBTREE_LIMIT),
  );
  // The range scan's upper bound (path + "~") also admits
  // letter-suffixed sibling sections ("…/1396a/e" sorts inside
  // ["…/1396/", "…/1396~") because "a" > "/"), so filter to true
  // descendants — otherwise a nonexistent section synthesizes a page
  // out of its siblings' provisions.
  const prefix = `${citationPath}/`;
  if (!sentRows(result)) {
    throw new DataUnavailableError("The provisions below did not load.");
  }
  const rows = (result.data as Rule[]).filter(
    (row): row is Rule & { citation_path: string } =>
      Boolean(row.citation_path?.startsWith(prefix)),
  );
  rows.sort((a, b) =>
    compareCitationPaths(a.citation_path as string, b.citation_path as string),
  );
  return { provisions: rows, truncated: rows.length >= SUBTREE_LIMIT };
}

async function getNeighbor(
  node: NavigationNodeRow,
  direction: "prev" | "next",
): Promise<SectionNeighbor | null> {
  let query = supabaseCorpus
    .from(NAVIGATION_NODES_VIEW)
    .select("path, citation_path, label, sort_key")
    .eq("jurisdiction", node.jurisdiction)
    .eq("doc_type", node.doc_type)
    .limit(1);
  query =
    node.parent_path === null
      ? query.is("parent_path", null)
      : query.eq("parent_path", node.parent_path);
  query =
    direction === "next"
      ? query.gt("sort_key", node.sort_key).order("sort_key", {
          ascending: true,
        })
      : query.lt("sort_key", node.sort_key).order("sort_key", {
          ascending: false,
        });

  const result = await withTimeout(query, SECTION_QUERY_TIMEOUT_MS, null);
  if (!sentRows(result)) return null;
  const row = result.data[0] as
    Pick<NavigationNodeRow, "path" | "citation_path" | "label"> | undefined;
  if (!row) return null;
  return {
    citationPath: row.citation_path ?? row.path,
    label: row.label,
  };
}

async function getNavigationNode(
  path: string,
): Promise<NavigationNodeRow | null> {
  const result = await answered(
    supabaseCorpus
      .from(NAVIGATION_NODES_VIEW)
      .select("*")
      .eq("path", path)
      .maybeSingle(),
  );
  return (result.data as NavigationNodeRow | null) ?? null;
}

/**
 * The resolution half of the section page: which ingested row (or
 * synthesized root) serves this URL. Split from data assembly so the
 * route can decide 404-vs-render before streaming anything, and so
 * container paths (a CFR part with navigable children but no corpus
 * row of its own) can divert to the browse view.
 */
export interface SectionResolution {
  root: Rule;
  citationPath: string;
  /** The path the URL actually asked for, before any fallback rewrote
   *  it. When it differs from citationPath (doc-type crosswalk, mirror
   *  source lookup), encodings may still be keyed by it. */
  requestedPath: string;
  focusAnchor: string | null;
  /** True when no corpus row exists at the path itself and the root
   *  was synthesized over descendant rows — the signal that the path
   *  may be a navigation container rather than a section. */
  synthetic: boolean;
  /**
   * True when the path names a navigation container (a CFR part, a
   * statute chapter) rather than a section: no body text of its own
   * *and* a navigation node with children. The route diverts these
   * to the browse view. Sections stay readers — 7 USC 2017's nav
   * node has no children, and subsection-granular sections (42 USC
   * 1396a) have no nav node at all.
   */
  containerCandidate: boolean;
  prefetchedSubtree: { provisions: Rule[]; truncated: boolean } | null;
}

/**
 * Does the requested subsection anchor actually exist below this
 * ancestor? Ancestor fallback must never silently satisfy a URL with
 * unrelated ancestor content (…/7/2011 showing all of Title 7).
 */
function anchorExistsUnder(
  root: Rule,
  citationPath: string,
  anchor: string,
  subtree: { provisions: Rule[] },
): boolean {
  if (anchorIsStructural(root, citationPath, anchor, subtree)) return true;
  if (subtree.provisions.length === 0 && root.body) {
    // Some single-row sections run their subsection markers inline
    // ("(a) Month of application—(1) …", 7 CFR 273.10) where the
    // chunker finds no line-anchored boundaries. A literal "(e)"
    // marker in a body-bearing SECTION row is still real evidence the
    // subsection exists — the Title-7 guard case (a body-less
    // container satisfying …/2011) stays refused because it has no
    // body to match against.
    return new RegExp(`\\(${escapeRegExp(anchor)}\\)`).test(root.body);
  }
  return false;
}

/** Whether a subtree row or a line-anchored body chunk carries the
 *  anchor: a subsection the reader renders as its own block, not just a
 *  marker matched in running text. */
function anchorIsStructural(
  root: Rule,
  citationPath: string,
  anchor: string,
  subtree: { provisions: Rule[] },
): boolean {
  const found = subtree.provisions.some((rule) => {
    const relative = subtreeAnchor(
      citationPath,
      (rule.citation_path as string) ?? "",
    );
    return relative === anchor || relative.startsWith(`${anchor}-`);
  });
  if (found) return true;
  return (
    subtree.provisions.length === 0 &&
    !!root.body &&
    splitBodyIntoSubsections(root.body).chunks.some(
      (chunk) => chunk.anchor === anchor,
    )
  );
}

/**
 * The resolution's focus anchor when it names a structural subsection
 * (one with a row or a body chunk of its own, as the reader's cite links
 * use), else null. A focus matched only inline in body text is left out.
 */
export function structuralFocus(
  resolution: Pick<
    SectionResolution,
    "root" | "citationPath" | "focusAnchor" | "prefetchedSubtree"
  >,
): string | null {
  const { root, citationPath, focusAnchor, prefetchedSubtree } = resolution;
  if (!focusAnchor) return null;
  return anchorIsStructural(
    root,
    citationPath,
    focusAnchor,
    prefetchedSubtree ?? { provisions: [] },
  )
    ? focusAnchor
    : null;
}

/**
 * Joined-segment citation candidates for slash-form section URLs.
 * ruleSegments = [docType, ...numberParts]; emits the dotted join of
 * the first two number parts ("422/12C" → "422.12C") and the dashed
 * join of all of them ("15/1/1" → "15-1-1") — the two conventions
 * state corpora use for single-row sections.
 */
export function joinedSegmentPaths(
  slug: string,
  ruleSegments: string[],
): string[] {
  const [docType, ...parts] = ruleSegments;
  if (!docType || parts.length < 2) return [];
  const paths: string[] = [];
  if (parts.length === 2) {
    paths.push([slug, docType, `${parts[0]}.${parts[1]}`].join("/"));
  }
  paths.push([slug, docType, parts.join("-")].join("/"));
  return paths;
}

/** Document classes the corpus files interchangeably for policy-adjacent
 *  material. An encoding under policies/ may live in the corpus as
 *  manual/ or guidance/ — same document, different classification. */
const DOC_TYPE_SIBLINGS: Record<string, string[]> = {
  policy: ["manual", "guidance"],
  manual: ["policy", "guidance"],
  guidance: ["policy", "manual"],
};

export function docTypeCrosswalk(docType: string | undefined): string[] {
  return docType ? (DOC_TYPE_SIBLINGS[docType] ?? []) : [];
}

/**
 * The corpus home an encoding module attests for itself:
 * `module.source_verification.corpus_citation_path` from the rulespec
 * mirror. Looked up by the reader path (mirror rows are keyed by the
 * file's citation path); subsection tails are trimmed until a row
 * matches, since page-structured sources can't anchor subsections.
 * Throws when a lookup failed.
 */
export async function rulespecSourceCitationPath(
  slug: string,
  ruleSegments: string[],
): Promise<string | null> {
  // Same registered-visibility refusal the section reader makes: a
  // gated pilot family's module must not attest a corpus home through
  // the mirror when its YAML is unreadable everywhere else.
  if (isGatedJurisdiction(slug)) return null;
  for (let end = ruleSegments.length; end >= 3; end--) {
    const candidate = [slug, ...ruleSegments.slice(0, end)].join("/");
    const result = await answered(
      supabaseEncodings
        .from("rulespec_files")
        .select("raw_yaml")
        .eq("citation_path", candidate)
        .limit(3),
    );
    if (!sentRows(result)) {
      throw new DataUnavailableError("The rule files did not load.");
    }
    for (const row of result.data) {
      const yaml = (row as { raw_yaml: string | null }).raw_yaml;
      if (!yaml) continue;
      const { singular, plural } = moduleSourcePaths(parseRuleSpec(yaml));
      // The first path the text names. Same-line value only: an empty scalar
      // must not capture the next line. A path can hold a colon
      // (us-la/statute/47:297.4), an en dash (us/statute/42/1396u–1) or
      // single spaces (us-ak/.../7 AAC 45.280): cut short there, it names
      // other law.
      const named = yaml.match(
        /corpus_citation_path:[ \t]*["']?([\w./:\u2013-]+(?: [\w./:\u2013-]+)*)["']?/,
      )?.[1];
      // The module's own declaration comes first, singular or the legacy
      // plural list, so a rule's import never speaks for the module. A list
      // need not start with the main source: the path named first stands
      // when the list holds it, else the list's first item does.
      const declared =
        singular ?? plural.find((path) => path === named) ?? plural[0];
      if (declared) return declared;
      // A module that declares none, or doesn't parse, is read as text.
      if (named) return named;
      const listed = yaml.match(
        /corpus_citation_paths:\s*\n\s*-\s*["']?([\w./:\u2013-]+(?: [\w./:\u2013-]+)*)["']?/,
      );
      if (listed?.[1]) return listed[1];
    }
  }
  return null;
}

/** NYCRR citations write part.section, while corpus paths split those numbers. */
export function splitNycrrSectionPath(segments: string[]): string[] | null {
  const [jurisdiction, kind, title, section, ...tail] = segments;
  if (jurisdiction !== "us-ny" || kind !== "regulation" || !/^\d+-nycrr$/.test(title ?? "")) return null;
  const match = /^(\d+)\.(\d+[a-z]?)$/i.exec(section ?? "");
  return match ? [jurisdiction, kind, title!, match[1]!, match[2]!, ...tail] : null;
}

// Batch colon spellings by depth, then let the caller pick in citation order.
// Other paths retain their single-row reads and short-circuit on the first hit.
async function provisionLookup(paths: string[] | null) {
  if (!paths) return provisionAt;
  const rows = await provisionSpellings(paths);
  return (path: string) => rows.get(path) ?? null;
}

async function provisionSpellings(paths: string[]): Promise<Map<string, Rule>> {
  const result = await answered(
    supabaseCorpus.from("current_provisions").select("*").in("citation_path", paths),
  );
  if (!sentRows(result)) throw new DataUnavailableError("The provision did not load.");
  const rows = new Map<string, Rule>();
  for (const row of result.data as Rule[]) {
    if (row.citation_path) rows.set(row.citation_path, row);
  }
  return rows;
}

export async function resolveSection(
  segments: string[],
): Promise<SectionResolution | null> {
  const resolved = resolveAxiomPath(segments);
  if (
    resolved.phase !== "rule" ||
    !resolved.jurisdiction ||
    resolved.ruleSegments.length === 0
  ) {
    return null;
  }
  const slug = resolved.jurisdiction.slug;
  const ruleSegments = resolved.ruleSegments;
  const requestedPath = [slug, ...ruleSegments].join("/");

  // Resolve the deepest ingested row at or above the requested path.
  // The corpus is mostly section-granular, so subsection URLs
  // (…/26/32/a) resolve to their section with a focus anchor.
  // Every read has to answer: a failed one throws (DataUnavailableError)
  // rather than send the climb on to another level.
  const hasColon = requestedPath.includes(":");
  const joined = joinedSegmentPaths(slug, ruleSegments);
  const dashPath = enDashCitationSegments([slug, ...ruleSegments]).join("/");
  const lookup = await provisionLookup(hasColon ? [requestedPath, dashPath, ...joined] : null);
  let root = await lookup(requestedPath);
  if (!root) {
    const splitPath = splitNycrrSectionPath([slug, ...ruleSegments]);
    if (splitPath) {
      const alias = await resolveSection(splitPath);
      if (alias) return { ...alias, requestedPath };
    }
  }
  let citationPath = requestedPath;
  let focusAnchor: string | null = null;
  let synthetic = false;
  let prefetchedSubtree: Awaited<
    ReturnType<typeof getSubtreeProvisions>
  > | null = null;
  if (root) {
    // A childless deep leaf (…/26/21/c/1) is one item of an
    // enumeration — its text reads as a fragment ("$3,000 …, or")
    // without the parent's chapeau. When the parent is itself a
    // body-bearing provision, render the parent focused on the leaf
    // instead. Leaves with their own subtrees keep their page.
    const leaf = ruleSegments[ruleSegments.length - 1] ?? "";
    if (ruleSegments.length >= 4 && /^[a-z0-9]{1,4}$/i.test(leaf)) {
      const probe = await getSubtreeProvisions(requestedPath);
      if (probe.provisions.length > 0) {
        prefetchedSubtree = probe;
      } else {
        const parentPath = [slug, ...ruleSegments.slice(0, -1)].join("/");
        const parent = await provisionAt(parentPath);
        if (parent?.body) {
          const parentSubtree = await getSubtreeProvisions(parentPath);
          if (anchorExistsUnder(parent, parentPath, leaf, parentSubtree)) {
            root = parent;
            citationPath = parentPath;
            focusAnchor = leaf;
            prefetchedSubtree = parentSubtree;
          } else {
            prefetchedSubtree = probe;
          }
        } else {
          prefetchedSubtree = probe;
        }
      }
    }
  }
  if (!root) {
    // Some sections are ingested subsection-granular with no section
    // row at all (42 USC 1396a: …/1396a/e/15 exists, …/1396a does
    // not). Climbing up would skip past them — probe the subtree
    // first and synthesize a root over it.
    const probe = await getSubtreeProvisions(requestedPath);
    if (probe.provisions.length > 0) {
      const navNode = await getNavigationNode(requestedPath);
      root = synthesizeSectionRoot(requestedPath, resolved, navNode?.label);
      synthetic = true;
      prefetchedSubtree = probe;
    }
  }
  if (!root) {
    // The corpus stores USC lettered sections with an en dash
    // (us/statute/42/1396u–1) but every human types a hyphen. Retry
    // with hyphens swapped in the rule segments (never the
    // jurisdiction slug) before giving up.
    if (dashPath !== requestedPath) {
      root = await lookup(dashPath);
      if (root) {
        citationPath = dashPath;
      } else {
        const probe = await getSubtreeProvisions(dashPath);
        if (probe.provisions.length > 0) {
          const navNode = await getNavigationNode(dashPath);
          root = synthesizeSectionRoot(dashPath, resolved, navNode?.label);
          citationPath = dashPath;
          synthetic = true;
          prefetchedSubtree = probe;
        }
      }
    }
  }
  if (!root) {
    // State corpora often store a section's number joined into ONE
    // path segment — dotted ("us-ia/statute/422.12C", Oregon
    // "315.264") or dashed ("us-mt/statute/15-1-1") — while encoding
    // legal ids and human URLs split it on slashes. Retry the joined
    // shapes before climbing to an ancestor.
    for (const candidate of joined) {
      const rule = await lookup(candidate);
      if (rule) {
        root = rule;
        citationPath = candidate;
        break;
      }
    }
  }
  if (!root) {
    // Each ancestor as typed, then in its en-dash spelling (#413): the
    // deeper match wins, and the typed spelling wins a tie, as in
    // resolveCitationPath.
    const dashSegments = enDashCitationSegments([slug, ...ruleSegments]).slice(1);
    for (let end = ruleSegments.length - 1; end >= 2; end--) {
      let candidate = "";
      let rule: Rule | null = null;
      const step = ruleSegments.slice(0, end);
      const dashed = [slug, ...dashSegments.slice(0, end)].join("/");
      const paths = [...new Set([
        [slug, ...step].join("/"),
        dashed,
        ...(hasColon ? joinedSegmentPaths(slug, step) : []),
      ])];
      const lookupAncestor = await provisionLookup(hasColon ? paths : null);
      for (const spelled of paths) {
        candidate = spelled;
        rule = await lookupAncestor(spelled);
        if (rule) break;
      }
      if (rule) {
        // Only focus the anchor when it really exists under the
        // ancestor. When it doesn't: a body-bearing section still
        // satisfies the citation (subsection markers vary by ingest —
        // "(3)" vs "3." — and Source links append them best-effort),
        // so render it unfocused; a bodyless container keeps the hard
        // 404 — rendering Title 7 for a missing …/7/2011 would lie.
        const subtree = await getSubtreeProvisions(candidate);
        const found = rule;
        const typedAnchor = ruleSegments[end];
        // Only an ancestor found by its en-dash spelling is asked for the
        // en-dash anchor: under a title, that anchor would match a section
        // the climb didn't find.
        const useDash = candidate === dashed && candidate !== paths[0];
        const anchor =
          (useDash ? [dashSegments[end], typedAnchor] : [typedAnchor]).find((spelled) =>
            anchorExistsUnder(found, candidate, spelled, subtree),
          ) ?? null;
        if (anchor === null && !rule.body) {
          return null;
        }
        if (anchor === null && process.env.NODE_ENV !== "production") {
          // #190: silent focus no-ops are undiagnosable — say which
          // cited anchor found no home under the resolved section.
          console.warn(
            `[reader] focus anchor "${typedAnchor}" (from ${requestedPath}) ` +
              `not found under ${candidate} — rendering unfocused`,
          );
        }
        root = rule;
        citationPath = candidate;
        focusAnchor = anchor;
        prefetchedSubtree = subtree;
        break;
      }
    }
  }
  if (!root) {
    // Encoding file paths and corpus paths disagree on document class
    // for policy-adjacent material: a rulespec filed under policies/
    // may be ingested as manual/ or guidance/. Retry the same tail
    // under the sibling classes before giving up (#191).
    for (const sibling of docTypeCrosswalk(ruleSegments[0])) {
      const candidate = [slug, sibling, ...ruleSegments.slice(1)].join("/");
      const rule = await provisionAt(candidate);
      if (rule) {
        root = rule;
        citationPath = candidate;
        break;
      }
      const probe = await getSubtreeProvisions(candidate);
      if (probe.provisions.length > 0) {
        const navNode = await getNavigationNode(candidate);
        root = synthesizeSectionRoot(candidate, resolved, navNode?.label);
        citationPath = candidate;
        synthetic = true;
        prefetchedSubtree = probe;
        break;
      }
    }
  }
  if (!root) {
    // Last rung: the encodings mirror records each module's true corpus
    // home (module.source_verification.corpus_citation_path). A reader
    // URL built from a rule-file legal id — the graph inspector's
    // "Read the law" — resolves through it even when the file and
    // corpus paths diverge entirely (…/capital-gains vs …/page-25).
    const sourcePath = await rulespecSourceCitationPath(slug, ruleSegments);
    if (sourcePath && sourcePath !== requestedPath) {
      const rule = await provisionAt(sourcePath);
      if (rule) {
        root = rule;
        citationPath = sourcePath;
      } else {
        const probe = await getSubtreeProvisions(sourcePath);
        if (probe.provisions.length > 0) {
          const navNode = await getNavigationNode(sourcePath);
          root = synthesizeSectionRoot(sourcePath, resolved, navNode?.label);
          citationPath = sourcePath;
          synthetic = true;
          prefetchedSubtree = probe;
        }
      }
    }
  }
  if (!root) return null;
  let containerCandidate = false;
  if (!root.body) {
    const navNode = await getNavigationNode(citationPath);
    containerCandidate = navNode?.has_children === true;
  }
  return {
    root,
    citationPath,
    requestedPath,
    focusAnchor,
    synthetic,
    containerCandidate,
    prefetchedSubtree,
  };
}

/**
 * Trim the root body when descendant rows repeat its text (mixed
 * ingestion shapes: a subsection row whose body holds the whole
 * subsection *and* paragraph rows below it). Rendering both
 * duplicates statutory text. Keeps any chapeau before the first
 * repeated descendant; drops the body entirely when nothing precedes
 * it.
 */
export function dedupeRootBody(root: Rule, descendants: Rule[]): Rule {
  return splitRootBodyAroundChildren(root, descendants).root;
}

/**
 * Split a root body that repeats its descendants' text into the intro
 * (chapeau before the first child) and the flush text after the LAST
 * child — the trailing sentence enumerations often carry ("The amount
 * determined under paragraph (1) or (2) … shall be reduced …"), which
 * plain intro-trimming silently dropped.
 */
export function splitRootBodyAroundChildren(
  root: Rule,
  descendants: Rule[],
): { root: Rule; flush: string | null } {
  const body = root.body;
  if (!body) return { root, flush: null };
  const childBodies = descendants
    .map((rule) => rule.body?.trim() ?? "")
    .filter((text) => text.length >= 20);
  const firstChildBody = childBodies[0];
  if (!firstChildBody) return { root, flush: null };
  const needle = firstChildBody.slice(0, 60);
  const index = body.indexOf(needle);
  if (index < 0) return { root, flush: null };
  // Child rows store their text without the enumeration marker, so the
  // kept chapeau would end with a dangling "(1)" — strip it.
  const intro = body
    .slice(0, index)
    .trim()
    .replace(/\(\s*[\w.]{1,4}\s*\)\s*$/, "")
    .trim();

  // Locate the end of the last child's text inside the root body; what
  // follows is flush text belonging to the root, not to any child.
  let flush: string | null = null;
  const lastChildBody = childBodies[childBodies.length - 1]!;
  const lastNeedle = lastChildBody.slice(0, 60);
  const lastAt = body.lastIndexOf(lastNeedle);
  if (lastAt >= 0) {
    const tail = body.slice(lastAt + lastChildBody.length).trim();
    if (tail.length >= 20) flush = tail;
  }

  return {
    root: { ...root, body: intro.length > 0 ? intro : null },
    flush,
  };
}

export async function getSectionPageData(
  segments: string[],
): Promise<SectionPageData | null> {
  const resolution = await resolveSection(segments);
  if (!resolution) return null;
  return getSectionPageDataFromResolution(resolution);
}

/**
 * Encoding paths for a section, most likely first: the resolved corpus
 * path, the originally requested path when a fallback rewrote it, and
 * the doc-type crosswalk siblings of both. Rulespec mirror rows are
 * keyed by encoding-file paths, which classify policy-adjacent
 * documents differently from the corpus (#191) — a guidance page's
 * rules may be keyed under policy/, whichever URL the reader arrived
 * from.
 */
export function encodingPathCandidates(
  resolution: Pick<SectionResolution, "citationPath" | "requestedPath">,
): string[] {
  const candidates: string[] = [];
  for (const path of [resolution.citationPath, resolution.requestedPath]) {
    if (!path || candidates.includes(path)) continue;
    candidates.push(path);
    const segments = path.split("/");
    for (const sibling of docTypeCrosswalk(segments[1])) {
      const variant = [segments[0], sibling, ...segments.slice(2)].join("/");
      if (!candidates.includes(variant)) candidates.push(variant);
    }
  }
  return candidates;
}

function hasEncodingContent(
  section: Awaited<ReturnType<typeof getSectionEncoding>>,
): boolean {
  return section.encoding != null || Object.keys(section.ruleFiles).length > 0;
}

async function getSectionEncodingAcrossPaths(
  root: Pick<Rule, "id" | "rulespec_path">,
  resolution: Pick<SectionResolution, "citationPath" | "requestedPath">,
): Promise<Awaited<ReturnType<typeof getSectionEncoding>>> {
  const candidates = encodingPathCandidates(resolution);
  // The index can't be asked for a rule file that the provision names: such
  // a provision keeps the whole look-up, with GitHub at its end.
  const github = Boolean(root.rulespec_path);
  if (!github && (await indexHoldsNothing(candidates))) {
    return getSectionEncoding(root.id, candidates[0], { indexed: false });
  }
  let first: Awaited<ReturnType<typeof getSectionEncoding>> | null = null;
  for (const candidate of candidates) {
    const section = await getSectionEncoding(root.id, candidate, { github });
    if (hasEncodingContent(section)) return section;
    first = first ?? section;
  }
  return first ?? NO_RULES;
}

const NO_RULES: SectionEncoding = {
  encoding: null,
  encodingRootPath: null,
  fileAnchors: {},
  ruleFiles: {},
  citedByFiles: [],
  citedByOverflow: 0,
  citedByOverflowUnit: "rules",
};

/** The section page's corpus reads: provision text, references, and its
 *  place in the navigation index. Throws when the text's rows did not load. */
export interface SectionCorpusReads {
  subtree: { provisions: Rule[]; truncated: boolean };
  rootRefs: RuleReference[];
  node: NavigationNodeRow | null;
  prev: SectionNeighbor | null;
  next: SectionNeighbor | null;
}

export async function getSectionCorpusReads(
  resolution: Pick<SectionResolution, "citationPath" | "prefetchedSubtree">,
): Promise<SectionCorpusReads> {
  const { citationPath, prefetchedSubtree } = resolution;
  const [subtree, rootRefs, node] = await Promise.all([
    prefetchedSubtree ?? getSubtreeProvisions(citationPath),
    getRuleReferences(citationPath).catch(() => [] as RuleReference[]),
    getNavigationNode(citationPath).catch(() => null),
  ]);
  const [prev, next] = node
    ? await Promise.all([getNeighbor(node, "prev"), getNeighbor(node, "next")])
    : [null, null];
  return { subtree, rootRefs, node, prev, next };
}

/** The section page's read of the encodings mirror. Throws when the rules
 *  did not load. */
export function getSectionEncodingReads(
  resolution: Pick<SectionResolution, "root" | "citationPath" | "requestedPath">,
): Promise<SectionEncoding> {
  return getSectionEncodingAcrossPaths(resolution.root, resolution);
}

/** Where the section page's database reads come from. The route passes
 *  cached reads (corpus-page-reads.ts); the default reads directly. */
export interface SectionReadSources {
  corpus: (resolution: SectionResolution) => Promise<SectionCorpusReads>;
  encoding: (resolution: SectionResolution) => Promise<SectionEncoding>;
}

const DIRECT_SECTION_READS: SectionReadSources = {
  corpus: getSectionCorpusReads,
  encoding: getSectionEncodingReads,
};

/** Throws a DataUnavailableError when the law itself did not load. Without
 *  its rules the page has none and says so (`rulesUnavailable`). */
export async function getSectionPageDataFromResolution(
  resolution: SectionResolution,
  reads: SectionReadSources = DIRECT_SECTION_READS,
): Promise<SectionPageData | null> {
  const { citationPath, focusAnchor } = resolution;
  let root = resolution.root;

  const [corpusReads, rules, programs, parityCases] =
    await Promise.all([
      reads.corpus(resolution),
      reads.encoding(resolution).catch((error) => {
        console.warn("[reader] rules did not load", error);
        return null;
      }),
      getProvisionCoverage(citationPath).catch(
        () => [] as ProvisionProgramCoverage[],
      ),
      listParityCases().catch(() => []),
    ]);
  const { subtree, rootRefs, prev, next } = corpusReads;
  const sectionEncoding = rules ?? NO_RULES;
  const encoding = sectionEncoding.encoding;

  const refBody = root.body;
  const split = splitRootBodyAroundChildren(root, subtree.provisions);
  root = split.root;

  const rootDepth = citationPath.split("/").length;
  const provisions: SectionProvision[] = subtree.provisions.map((rule) => ({
    rule,
    anchor: subtreeAnchor(citationPath, rule.citation_path as string),
    designator: relativeDesignator(citationPath, rule.citation_path as string),
    relativeDepth: (rule.citation_path as string).split("/").length - rootDepth,
  }));
  // Flush text after the last enumerated child belongs to the section,
  // not to any child — render it at the end of the last child's block,
  // where section-granular corpora place it.
  if (split.flush && provisions.length > 0) {
    const last = provisions[provisions.length - 1]!;
    last.rule = {
      ...last.rule,
      body: [last.rule.body, split.flush].filter(Boolean).join("\n\n"),
    };
  }

  // Corpus rows are the preferred structure source; body parsing is
  // the fallback for section-granular corpora (the common case).
  const bodySplit =
    provisions.length === 0 && root.body
      ? splitBodyIntoSubsections(root.body)
      : { intro: null, chunks: [] };
  const toc =
    provisions.length > 0
      ? buildSectionToc(provisions)
      : bodySplit.chunks.map((chunk) => ({
          anchor: chunk.anchor,
          label: chunk.label,
          children: [],
        }));

  const encodingRoot = sectionEncoding.encodingRootPath ?? citationPath;
  const encodedRules =
    encodingRoot === citationPath
      ? applyFileAnchors(
          mapRulesToSubsections(
            citationPath,
            encoding?.rulespec_content ?? null,
          ),
          sectionEncoding.fileAnchors,
        )
      : // The request is DEEPER than the encoded module (paragraph page
        // under a section-granular file): join by each rule's source
        // citation instead of file anchors, keeping only rules that
        // cite this paragraph or below and anchoring them to the
        // page's own next-level units.
        mapRulesToDeepPath(
          encodingRoot,
          citationPath.slice(encodingRoot.length + 1).split("/"),
          encoding?.rulespec_content ?? null,
        );

  // Coverage: which top-level subsections carry rules, out of how
  // many the section has.
  const unitAnchors =
    provisions.length > 0
      ? provisions
          .filter((provision) => provision.relativeDepth === 1)
          .map((provision) => provision.anchor)
      : bodySplit.chunks.map((chunk) => chunk.anchor);
  const encodedAnchors = new Set(
    encodedRules.flatMap((entry) => entry.anchors),
  );
  const encodedCoverage =
    unitAnchors.length > 0 && encodedRules.length > 0
      ? {
          encodedUnits: unitAnchors.filter((anchor) =>
            encodedAnchors.has(anchor),
          ).length,
          totalUnits: unitAnchors.length,
        }
      : null;

  return {
    citationPath,
    root,
    refBody,
    breadcrumbs: buildBreadcrumbs(citationPath.split("/")),
    provisions,
    intro: bodySplit.intro,
    bodyChunks: bodySplit.chunks,
    toc,
    rootRefs,
    encoding,
    ...(rules === null ? { rulesUnavailable: true as const } : {}),
    encodedRules,
    programs,
    ruleFiles: sectionEncoding.ruleFiles,
    citedByFiles: sectionEncoding.citedByFiles,
    citedByOverflow: sectionEncoding.citedByOverflow,
    citedByOverflowUnit: sectionEncoding.citedByOverflowUnit,
    focusAnchor,
    prev,
    next,
    truncated: subtree.truncated,
    encodedCoverage,
    externalComparisons: declaredExternalComparisons(programs, parityCases),
  };
}

function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

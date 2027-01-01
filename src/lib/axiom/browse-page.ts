import { sentRows } from "@/lib/data-unavailable";
import { NavigationIndexMissingError } from "@/lib/axiom/navigation-index/read";
import {
  resolveAxiomPath,
  buildBreadcrumbs,
  type BreadcrumbItem,
  type TreeNode,
} from "@/lib/tree-data";
import {
  loadTreeNodes,
  type TreeNodeLoadResult,
} from "@/lib/axiom/tree-node-loader";
import {
  supabaseCorpus,
  supabaseEncodings,
  type Rule,
} from "@/lib/supabase";
import {
  excludeGatedRows,
  isGatedCitationPath,
  withoutGatedRows,
} from "@/lib/axiom/rulespec/index-visibility";
import { inListValue } from "@/lib/axiom/citation-path";
import { isSameOriginPath } from "@/lib/axiom/public-path";
import { topLevelLabel } from "@/lib/axiom/top-level-label";

/**
 * Data assembly for v2 browse pages — the levels above a section
 * (jurisdiction root, doc type, title), server-rendered in the
 * reader's visual language. Same navigation-index-backed loader the
 * v1 tree browser uses, fetched server-side.
 */

export interface BrowsePageData {
  /** Path segments as given ("us", "statute", "26"). */
  segments: string[];
  jurisdictionLabel: string;
  breadcrumbs: BreadcrumbItem[];
  /** The node being browsed, when the level maps to a corpus row. */
  currentRule: Rule | null;
  nodes: TreeNode[];
  /**
   * Encoded-file counts from the encodings mirror, keyed by child
   * segment — the numerator for per-row coverage ("∀ 3 / 12").
   * Empty when the mirror is unreachable; rows fall back to the
   * bare ∀ mark, and `rulesUnavailable` is set.
   */
  encodedCounts: Record<string, number>;
  /** The mirror or the repository listing did not load, so rule marks,
   *  counts or the list of encodings may be missing. */
  rulesUnavailable?: true;
  /**
   * Every encoded provision in the jurisdiction, listed on its root
   * page when there are few enough to read (a pilot's dozen, not
   * rulespec-us's thousands). Without it a small jurisdiction's
   * encodings sit several clicks deep in a full table of contents.
   * Absent at other depths and above ENCODED_LIST_MAX.
   */
  encodedEntries?: EncodedEntry[];
  /** True when the level has more children than one page shows. */
  hasMore: boolean;
  page: number;
}

/** A page that starts past the level's last child: the route sends the
 *  reader to the level's last page instead of listing nothing. */
export interface BrowsePastEnd {
  lastPage: number;
}

/** One encoded provision on a jurisdiction root's list. */
export interface EncodedEntry {
  citationPath: string;
  /** The provision's own heading, in the law's language. Null when
   *  the corpus has no row (composed pipelines) or the lookup failed. */
  heading: string | null;
  /**
   * Citation path of the instrument the entry sits under: the
   * shallowest ancestor of three or more segments that the corpus
   * gives a heading ("il/statute/income-tax-ordinance",
   * "uk/legislation/uksi/2013/376"). Instruments sit at different
   * depths in different jurisdictions, so the depth comes from the
   * corpus, not from a fixed segment count. With no such heading it
   * falls back to the first three segments, and an entry that is
   * itself that shallow groups under its doc type ("de/statute").
   * Always the whole path: statute/26 and regulation/26 are two groups.
   *
   * "Shallowest" is safe only while collection containers above the
   * instrument have no headed corpus row. Checked 2026-09-21:
   * uk/legislation/uksi, ca/statute/rsc-1985, us-ak/regulation/aac and
   * us-ak/policy/cms have no row at all. A corpus that starts heading
   * them would put a whole collection in one group.
   */
  group: string;
  /** That instrument's heading, when the corpus has one. */
  groupHeading: string | null;
}

/** A root lists its encodings only up to this many. */
export const ENCODED_LIST_MAX = 24;
const ENCODED_COUNT_SCAN_LIMIT = 3000;
/** One budget for everything the mirror and corpus add to a browse
 *  page. The page blocks on it (no Suspense boundary here), so the
 *  scan and the heading lookup share it rather than getting one each. */
const ENCODED_BUDGET_MS = 3000;
/**
 * Deepest ancestor asked about when locating an entry's instrument.
 * Five reaches the deepest instrument in the corpus today (a UK
 * statutory instrument, uk/legislation/uksi/2013/376) and keeps the
 * one `in` lookup short: 24 entries in 24 different deep instruments
 * ask about under a hundred paths.
 */
const GROUP_ANCESTOR_MAX_SEGMENTS = 5;

/** Race a query against what is left of the budget; null on timeout.
 *  The timer is cleared whichever side wins. */
async function within<T>(
  query: PromiseLike<T>,
  deadline: number
): Promise<T | null> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(query),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), remaining);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * One mirror range-scan for the browsed prefix, aggregated per child
 * segment, or null when the scan failed. Uses each node's canonical
 * citation path where known so deep containers with flattened children
 * still count correctly.
 */
interface EncodedScan {
  counts: Record<string, number>;
  /** Every distinct encoded citation path under the prefix; complete
   *  only when `truncated` is false. */
  paths: string[];
  truncated: boolean;
}

const EMPTY_SCAN: EncodedScan = { counts: {}, paths: [], truncated: false };

async function scanEncoded(
  segments: string[],
  nodes: TreeNode[],
  deadline: number
): Promise<EncodedScan | null> {
  const prefix = segments.join("/");
  // Coverage marks for a gated pilot family would advertise encodings
  // no page on the site can open — the same refusal the section reader
  // and the encoded search now make.
  if (isGatedCitationPath(prefix)) return EMPTY_SCAN;
  try {
    const result = await within(
      excludeGatedRows(
        supabaseEncodings.from("rulespec_files").select("citation_path"),
      )
        .like("citation_path", `${prefix}/%`)
        .limit(ENCODED_COUNT_SCAN_LIMIT),
      deadline
    );
    if (!sentRows(result)) return null;
    // Truncation is a property of the query, so it is measured on the
    // raw rows, before the client-side gate and the dedupe.
    const scanned = result.data.length;
    // The mirror has shipped duplicate rows per path (the
    // axiom-corpus#400 class). Distinct paths feed both the coverage
    // marks and the list, so the two can never disagree on one page.
    const paths = Array.from(
      new Set(
        withoutGatedRows(
          result.data as Array<{ citation_path: string }>,
          (row) => row.citation_path,
        )
          .map((row) => row.citation_path)
          .filter(Boolean)
      )
    );
    const counts: Record<string, number> = {};
    for (const node of nodes) {
      const childPrefix =
        node.rule?.citation_path ?? `${prefix}/${node.segment}`;
      const count = paths.filter(
        (path) =>
          path === childPrefix || path.startsWith(`${childPrefix}/`)
      ).length;
      if (count > 0) counts[node.segment] = count;
    }
    return { counts, paths, truncated: scanned >= ENCODED_COUNT_SCAN_LIMIT };
  } catch {
    return null;
  }
}

/** Proper ancestors of a path that could be its instrument: three
 *  segments and up, shallowest first. */
function groupCandidates(citationPath: string): string[] {
  const segments = citationPath.split("/");
  const deepest = Math.min(segments.length - 1, GROUP_ANCESTOR_MAX_SEGMENTS);
  const candidates: string[] = [];
  for (let length = 3; length <= deepest; length++) {
    candidates.push(segments.slice(0, length).join("/"));
  }
  return candidates;
}

/**
 * The root page's list of encodings: each provision's heading, and the
 * instrument it belongs to, from one corpus `in` lookup inside what is
 * left of the page's budget. A failed or late lookup still lists the
 * paths, grouped by their first three segments.
 */
async function getEncodedEntries(
  paths: string[],
  deadline: number
): Promise<EncodedEntry[]> {
  // A mirror row that names a bare doc type ("il/statute") is not a
  // provision; it would list as a row named after its own group.
  const sorted = paths
    .filter((path) => path.split("/").length >= 3)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const lookups = Array.from(
    new Set([...sorted, ...sorted.flatMap(groupCandidates)])
  );
  const headings = new Map<string, string>();
  try {
    const result = await within(
      supabaseCorpus
        .from("current_provisions")
        .select("citation_path,heading")
        .in("citation_path", lookups.map(inListValue)),
      deadline
    );
    if (sentRows(result)) {
      for (const row of result.data as Array<{
        citation_path: string;
        heading: string | null;
      }>) {
        const heading = row.heading?.trim();
        if (heading) headings.set(row.citation_path, heading);
      }
    }
  } catch {
    // Headings are decoration: the list still renders from the paths.
  }
  return sorted.map((citationPath) => {
    const candidates = groupCandidates(citationPath);
    const group =
      candidates.find((candidate) => headings.has(candidate)) ??
      candidates[0] ??
      citationPath.split("/").slice(0, 2).join("/");
    return {
      citationPath,
      heading: headings.get(citationPath) ?? null,
      group,
      groupHeading: headings.get(group) ?? null,
    };
  });
}

/** Repo plumbing files (release scopes, bulk manifests) that the
 *  rulespec-only merge can surface as phantom browse nodes. */
function isPlumbingNode(node: TreeNode): boolean {
  return /^release[\s-]scope/i.test(node.label) || /^release-scope/.test(node.segment);
}

/** The index has shipped duplicate rows per path (axiom-corpus#400);
 *  keep the first occurrence of each segment. */
function dedupeBySegment(nodes: TreeNode[]): TreeNode[] {
  const seen = new Set<string>();
  return nodes.filter((node) => {
    if (seen.has(node.segment)) return false;
    seen.add(node.segment);
    return true;
  });
}

/** At a doc type's root, numbered segments (Titles) come first in
 *  numeric order, whether the index lists them or they were folded from
 *  orphans; every other segment follows in the order it already had. */
function numericFirst(segments: string[], nodes: TreeNode[]): TreeNode[] {
  if (segments.length !== 2) return nodes;
  const isNumber = (node: TreeNode) => /^\d+$/.test(node.segment);
  const numbered = nodes
    .filter(isNumber)
    .sort(
      (a, b) =>
        Number(a.segment) - Number(b.segment) ||
        a.segment.localeCompare(b.segment),
    );
  return [...numbered, ...nodes.filter((node) => !isNumber(node))];
}

/** Browse depth: jurisdiction (1), doc type (2), title (3). */
export const MAX_BROWSE_SEGMENTS = 3;

/** A page past the end looks back this many pages at most for one that
 *  lists a child, before it turns to page 0. */
const PAST_END_CHECKS = 3;

interface BrowseOptions {
  /** Allow depths beyond MAX_BROWSE_SEGMENTS — used for navigation
   *  containers below title level (a CFR part) that have children
   *  in the index but no corpus row of their own. */
  allowDeep?: boolean;
}

/** One page of a level as the browse page lists it, before the mirror
 *  adds its coverage marks. */
interface BrowseLevel {
  jurisdictionLabel: string;
  result: TreeNodeLoadResult;
  nodes: TreeNode[];
}

export async function getBrowsePageData(
  segments: string[],
  page = 0,
  options: BrowseOptions = {}
): Promise<BrowsePageData | BrowsePastEnd | "unavailable" | null> {
  const level = await browseLevel(segments, page, options);
  if (level === "unavailable" || level === null) return level;
  if ("lastPage" in level) {
    return pastEndTarget(segments, level.lastPage, options);
  }
  return browseData(segments, page, level);
}

/**
 * Where a page past the level's last child sends the reader: the last page
 * that lists a child. The index's last page can list none here, because
 * the loader drops stale rows and browseLevel drops strays and ingestion
 * plumbing, so this steps back a page at a time, a few pages at most, and
 * then turns to page 0. At browse depth page 0 answers for itself, so the
 * reader goes there unread. Below title level one more check reads page 0,
 * and a page 0 with nothing to list falls through to the reader, so that
 * page's own answer comes back and nothing redirects. When a read fails,
 * the reader goes to that page, which shows its own answer.
 */
async function pastEndTarget(
  segments: string[],
  lastPage: number,
  options: BrowseOptions
): Promise<BrowsePageData | BrowsePastEnd | "unavailable" | null> {
  let candidate = lastPage;
  for (let check = 0; check <= PAST_END_CHECKS; check++) {
    // The checks found no later page that lists a child: page 0 is next.
    if (check === PAST_END_CHECKS) candidate = 0;
    if (candidate === 0 && !options.allowDeep) break;
    const level = await browseLevel(segments, candidate, options);
    if (level !== null && level !== "unavailable" && "nodes" in level) {
      if (level.nodes.length > 0) return { lastPage: candidate };
      if (candidate === 0) return browseData(segments, 0, level);
      candidate -= 1;
    } else if (level !== null && level !== "unavailable") {
      // The level shrank again since the count.
      candidate = Math.max(0, Math.min(level.lastPage, candidate - 1));
    } else {
      // A page that cannot be checked answers for itself.
      return candidate === 0 ? level : { lastPage: candidate };
    }
  }
  return { lastPage: 0 };
}

async function browseLevel(
  segments: string[],
  page: number,
  options: BrowseOptions
): Promise<BrowseLevel | BrowsePastEnd | "unavailable" | null> {
  if (
    segments.length === 0 ||
    (!options.allowDeep && segments.length > MAX_BROWSE_SEGMENTS)
  ) {
    return null;
  }
  const resolved = resolveAxiomPath(segments);
  if (!resolved.jurisdiction) return null;

  // A backend failure must not become a 404: transient
  // navigation-index outages are common enough that v1 had an error
  // banner + retry for exactly this. A level the index doesn't have is
  // the 404.
  const result = await loadTreeNodes({
    dbJurisdictionId: resolved.jurisdiction.slug,
    ruleSegments: resolved.ruleSegments,
    hasCitationPaths: resolved.jurisdiction.hasCitationPaths ?? true,
    encodedOnly: false,
    page,
  }).catch((error) =>
    error instanceof NavigationIndexMissingError ? null : ("unavailable" as const)
  );
  if (result === "unavailable") return "unavailable";
  if (!result) return null;
  if (result.lastPage !== undefined) return { lastPage: result.lastPage };

  // Mis-parented index rows (a section row claiming the doc type as
  // its parent — another #400-class duplication artifact) betray
  // themselves by their own citation path not matching the position
  // they'd occupy here.
  const expectedPrefix = segments.join("/");
  const kept: TreeNode[] = [];
  const strayCounts = new Map<string, number>();
  for (const node of result.nodes) {
    // Deep containers (a CFR part's subparts) legitimately hold
    // children whose citation paths flatten the container out
    // (…/1302/subpart-C's children live at …/1302/30). The
    // positional-integrity filter below exists for doc-type/title
    // index pollution — at container depth, trust the navigation
    // index's parent links instead.
    if (options.allowDeep) {
      kept.push(node);
      continue;
    }
    // The "recovery" namespace under each doc type holds ingestion
    // re-scrape dumps (release-scope blocks, scraper boilerplate) —
    // pipeline working data, never navigable law (verified against
    // us/regulation/recovery and us/guidance/recovery, 2026-07-20).
    if (segments.length === 2 && node.segment === "recovery") continue;
    const path = node.rule?.citation_path;
    if (!path) {
      kept.push(node);
      continue;
    }
    if (!path.startsWith(`${expectedPrefix}/`)) continue;
    // Ingestion-recovery dumps (raw re-scrape blocks under a
    // "recovery/release-scope-…" namespace, complete with scraper
    // boilerplate headings) are pipeline working data, not law.
    if (path.includes("/release-scope-")) continue;
    const nextSegment = path.slice(expectedPrefix.length + 1).split("/")[0];
    // Same namespace guard for strays that would synthesize the
    // recovery container without a release-scope marker in the path.
    if (segments.length === 2 && nextSegment === "recovery") continue;
    // A loose row deep in a Title can end in the Title's own number (7 CFR
    // 273.7 at us/regulation/7/273/7). It stands for the Title, not as it.
    const looseInTitle =
      segments.length === 2 &&
      (segments[1] === "statute" || segments[1] === "regulation") &&
      /^\d+$/.test(nextSegment) &&
      path !== `${expectedPrefix}/${nextSegment}`;
    if (nextSegment === node.segment && !looseInTitle) {
      // Correctly positioned (including deeper flattened rows).
      kept.push(node);
    } else if (nextSegment) {
      // Mis-parented stray (a deep leaf listed at this level with its
      // last path segment — us/policy/cms/…/pdf as segment "pdf").
      // Don't show the stray; synthesize its real container instead.
      strayCounts.set(nextSegment, (strayCounts.get(nextSegment) ?? 0) + 1);
    }
  }
  const keptSegments = new Set(kept.map((node) => node.segment));
  const synthesized: TreeNode[] = Array.from(strayCounts)
    .filter(([segment]) => !keptSegments.has(segment))
    // Numeric order, so Title 7 comes before Title 42.
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([segment, count]) => ({
      segment,
      // A number directly under a doc type (a targeted CFR slice
      // ingested without its Title row) is named as browseTitle names
      // that level. Otherwise acronym-length segments read as
      // initialisms (CMS, IRS); longer ones as words (Recovery).
      label:
        segments.length === 2 && /^\d+$/.test(segment)
          ? topLevelLabel(segments[0], segments[1], segment)
          : segment.length <= 5
            ? segment.toUpperCase()
            : segment.charAt(0).toUpperCase() + segment.slice(1),
      hasChildren: true,
      childCount: count,
      nodeType: "container" as TreeNode["nodeType"],
    }));
  const positioned = [...kept, ...synthesized]
    .map((node) => {
      // Container labels citing a section ("26 U.S.C. § 85 …" as the
      // label for all of Title 26) are index corruption from the
      // duplicate-row class; fall back to the level's own name. A section
      // stored at this level ("§ 5747.02 — …") keeps its label.
      if (segments.length === 2 && segments[1] === "statute" && /§/.test(node.label)) {
        const name = topLevelLabel(segments[0], segments[1], node.segment);
        if (name !== node.segment || /^\d+[a-z]?$/i.test(node.segment)) {
          return { ...node, label: name };
        }
      }
      return node;
    });

  const nodes = numericFirst(
    segments,
    dedupeBySegment(positioned.filter((n) => !isPlumbingNode(n))),
  );
  return { jurisdictionLabel: resolved.jurisdiction.label, result, nodes };
}

async function browseData(
  segments: string[],
  page: number,
  { jurisdictionLabel, result, nodes }: BrowseLevel
): Promise<BrowsePageData> {
  const deadline = Date.now() + ENCODED_BUDGET_MS;
  const scanned = await scanEncoded(segments, nodes, deadline);
  const scan = scanned ?? EMPTY_SCAN;
  const listsEncodings =
    segments.length === 1 &&
    page === 0 &&
    !scan.truncated &&
    scan.paths.length > 0 &&
    scan.paths.length <= ENCODED_LIST_MAX;
  const encodedEntries = listsEncodings
    ? await getEncodedEntries(scan.paths, deadline)
    : undefined;

  return {
    segments,
    jurisdictionLabel,
    breadcrumbs: buildBreadcrumbs(segments),
    currentRule: result.currentRule ?? null,
    nodes,
    encodedCounts: scan.counts,
    ...(scanned === null || result.encodingsUnavailable
      ? { rulesUnavailable: true as const }
      : {}),
    ...(encodedEntries ? { encodedEntries } : {}),
    hasMore: result.hasMore,
    page,
  };
}

/**
 * Another page of a browse level, at the public path the request named
 * (the proxy hands it over, PUBLIC_PATH_HEADER): every query parameter
 * but `page` kept as given, and `page` only past the first. The path stays
 * as the browser sent it, so the proxy and Next's matcher hand the page the
 * same segments again, whatever Next's decoding does to them. Null when
 * there is no path or it is not a plain same-origin path
 * (isSameOriginPath), so no request can point the link anywhere else.
 */
export function browsePageHref(
  path: string | null,
  page: number,
  query: Record<string, string | string[] | undefined> = {}
): string | null {
  if (path === null || !isSameOriginPath(path)) return null;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key === "page" || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      params.append(key, item);
    }
  }
  if (page > 0) params.set("page", String(page));
  const search = params.toString();
  return `${path}${search ? `?${search}` : ""}`;
}

/** Human title for a browse level: "Title 26 · Statutes · US Federal". */
export function browseTitle(segments: string[]): string {
  const resolved = resolveAxiomPath(segments);
  const jurisdiction = resolved.jurisdiction?.label ?? segments[0];
  if (segments.length === 1) return jurisdiction;
  const docType = segments[1];
  const docLabel =
    docType.charAt(0).toUpperCase() +
    docType.slice(1) +
    (docType.endsWith("s") || docType === "guidance" ? "" : "s");
  if (segments.length === 2) return `${docLabel} · ${jurisdiction}`;
  return `${topLevelLabel(segments[0], docType, segments[2])} · ${docLabel} · ${jurisdiction}`;
}

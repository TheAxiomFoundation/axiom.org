import yaml from "js-yaml";
import { MAX_CITED_BY_MODULES, MAX_CITED_RULES } from "@/lib/axiom/cited-by-limits";
import {
  getRuleEncoding,
  supabaseEncodings,
  type RuleEncodingData,
} from "@/lib/supabase";
import { DataUnavailableError, sentRows } from "@/lib/data-unavailable";
import { inListValue, orValue } from "@/lib/axiom/citation-path";
import { ruleCitationRows } from "@/lib/axiom/rulespec/source-citations";
import { parseRuleSpec } from "@/lib/axiom/rulespec/doc";
import {
  excludeGatedRows,
  isGatedCitationPath,
  withoutGatedRows,
} from "@/lib/axiom/rulespec/index-visibility";

/**
 * Section-level encoding assembly for the v2 reader.
 *
 * Primary source: ``encodings.rulespec_files`` — a live-synced mirror
 * of the rulespec-* repos (citation_path, file_path, raw_yaml,
 * synced_at) — queried with one range scan per section, the same
 * pattern the corpus text reads use. This replaces request-time
 * GitHub reads and stops stale ``encoding_runs`` telemetry rows from
 * shadowing the repo state.
 *
 * The repos are subsection-granular where it matters
 * (``statutes/7/2017/a.yaml``, ``statutes/26/32/c/2.yaml``), so a
 * section's encoding is the merge of every file at or under its
 * citation path. The legacy path (encoding_runs content) survives only
 * for sections the mirror has no file for. Most provisions have no rules,
 * so the page first asks whether the index holds nothing for one
 * (`indexHoldsNothing`), and otherwise reads it path by path. GitHub is
 * asked only for a provision that names its own rule file.
 *
 * A read that failed throws a DataUnavailableError. The page then shows
 * the law and says that its rules didn't load, rather than some of them
 * or none.
 */

/** How the id of a section root starts that stands in for rows below it
 *  (section-page.ts). No row has such an id. */
export const SYNTHETIC_ROOT_PREFIX = "synthetic:";

export interface SectionEncoding {
  encoding: RuleEncodingData | null;
  /**
   * Citation path the encoding is homed at. Usually the requested
   * path; when the request was DEEPER than the encoded file (a
   * paragraph page under a section-granular module like
   * regulations/7-cfr/273/10), this is the nearest ancestor that has
   * a rulespec file — the reader then matches rules to the deep page
   * by their source citations instead of file anchors.
   */
  encodingRootPath: string | null;
  /**
   * Top-level subsection anchors keyed by rule name, derived from
   * descendant file paths (``…/32/c/2.yaml`` → rules anchor to "c").
   * Authoritative where present — the file path supplies the legal
   * ID — with the source-citation regex as fallback for rules from
   * section-level files.
   */
  fileAnchors: Record<string, string[]>;
  /**
   * Repo file path (bucket-rooted, ``statutes/7/2017/a.yaml``) keyed
   * by rule name — each rule's home file, i.e. the file half of its
   * durable legal ID. Feeds per-rule graph links.
   */
  ruleFiles: Record<string, string>;
  /** Rules that cite this provision, grouped by their
   *  module citation path in materialized rank order. */
  citedByFiles: Array<{
    citationPath: string;
    filePath: string;
    /** The citing module's own jurisdiction, which picks its repo path;
     *  a state module can cite a federal provision. */
    jurisdiction: string;
    rules: Array<{
      renderedName: string;
      canonicalName: string;
      rank: 0 | 1 | 2 | 3;
      atomKinds: string[];
    }>;
  }>;
  /**
   * Citing rules beyond the row bound, when the index reported more
   * matches than were fetched. Zero when every rule is shown or the
   * count was unavailable.
   */
  citedByOverflow: number;
  /**
   * What ``citedByOverflow`` counts: rules from the rule index, or whole
   * modules from the compatibility fallback, which fetches files.
   */
  citedByOverflowUnit: CitedByOverflowUnit;
}

export type CitedByOverflowUnit = "rules" | "modules";

/** Bound on files merged per section; deep regulation trees stay
 *  bounded. 26 USC 32 has 2 files today. */
const MAX_SECTION_FILES = 60;
export { MAX_CITED_RULES };
const QUERY_TIMEOUT_MS = 4000;
/** The question before the look-up (`indexHoldsNothing`) costs a page at
 *  most this long, and its filter is at most this many characters. */
const QUESTION_TIMEOUT_MS = 1000;
const MAX_QUESTION_LENGTH = 4000;

interface SectionFile {
  citationPath: string;
  filePath: string;
  content: string;
}

interface RuleCitationRecord {
  moduleCitationPath: string;
  filePath: string;
  jurisdiction: string;
  ruleName: string;
  isModuleSource: boolean;
  atomKinds: string[];
  rank: 0 | 1 | 2 | 3;
  ruleYaml: string;
}

function emptyResult(
  encoding: RuleEncodingData | null,
  encodingRootPath: string | null = null,
): SectionEncoding {
  // Even a lone primary file yields rule→file provenance so rule
  // cards can deep-link into the graph.
  const ruleFiles: Record<string, string> = {};
  if (encoding?.rulespec_content && encoding.file_path) {
    for (const rule of parseRuleSpec(encoding.rulespec_content).rules) {
      ruleFiles[rule.name] ??= encoding.file_path;
    }
  }
  return {
    encoding,
    encodingRootPath: encoding ? encodingRootPath : null,
    fileAnchors: {},
    ruleFiles,
    citedByFiles: [],
    citedByOverflow: 0,
    citedByOverflowUnit: "rules",
  };
}

function baseEncoding(
  runId: string,
  citation: string,
  filePath: string,
  content: string,
): RuleEncodingData {
  return {
    encoding_run_id: runId,
    citation,
    session_id: null,
    file_path: filePath,
    rulespec_content: content,
    final_scores: null,
    iterations: null,
    total_duration_ms: null,
    agent_type: null,
    agent_model: null,
    data_source: null,
    has_issues: null,
    note: null,
    timestamp: null,
    encoder_version: null,
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mergedContent(
  citationPath: string,
  ruleRaws: Record<string, unknown>[],
): string {
  return yaml.dump(
    {
      format: "rulespec/v1",
      module: { name: citationPath.split("/").join(".") },
      rules: ruleRaws,
    },
    { indent: 2, lineWidth: 100, noRefs: true, sortKeys: false },
  );
}

function parseRuleRow(ruleYaml: string): Record<string, unknown> | null {
  try {
    const value = yaml.load(ruleYaml);
    if (!Array.isArray(value) || value.length === 0) return null;
    const rule = value[0];
    return rule && typeof rule === "object" && !Array.isArray(rule)
      ? (rule as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function moduleSlug(moduleCitationPath: string): string {
  const withoutJurisdiction = moduleCitationPath.split("/").slice(1);
  return (withoutJurisdiction.length > 0
    ? withoutJurisdiction
    : [moduleCitationPath]
  ).join(".");
}

function renderedRuleName(
  canonicalName: string,
  moduleCitationPath: string,
  seenNames: Set<string>,
): string {
  if (!seenNames.has(canonicalName)) return canonicalName;
  const base = `${canonicalName}@${moduleSlug(moduleCitationPath)}`;
  if (!seenNames.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}#${suffix}`;
    if (!seenNames.has(candidate)) return candidate;
  }
}

/**
 * Merge a section-level doc (optional) with descendant files into
 * one encoding + file-derived anchors.
 */
function assembleSection(
  citationPath: string,
  sectionFile: SectionFile | null,
  descendants: SectionFile[],
  ancestor: SectionFile | null = null,
  citedBy: RuleCitationRecord[] = [],
  citedByOverflow = 0,
  citedByOverflowUnit: CitedByOverflowUnit = "rules",
): SectionEncoding {
  const seenNames = new Set<string>();
  const ruleRaws: Record<string, unknown>[] = [];
  const fileAnchors: Record<string, string[]> = {};
  const ruleFiles: Record<string, string> = {};

  const sectionDoc = sectionFile ? parseRuleSpec(sectionFile.content) : null;
  for (const rule of sectionDoc?.rules ?? []) {
    ruleFiles[rule.name] ??= sectionFile!.filePath;
    if (seenNames.has(rule.name)) continue;
    seenNames.add(rule.name);
    ruleRaws.push(rule.raw);
  }

  const prefix = `${citationPath}/`;
  let descendantRuleCount = 0;
  for (const file of descendants) {
    const doc = parseRuleSpec(file.content);
    const anchor = file.citationPath.slice(prefix.length).split("/")[0] || null;
    for (const rule of doc.rules) {
      ruleFiles[rule.name] ??= file.filePath;
      if (anchor) {
        const anchors = (fileAnchors[rule.name] ??= []);
        if (!anchors.includes(anchor)) anchors.push(anchor);
      }
      if (seenNames.has(rule.name)) continue;
      seenNames.add(rule.name);
      ruleRaws.push(rule.raw);
      descendantRuleCount++;
    }
  }

  // A deep path's rules can be split between files below it and the
  // nearest ancestor module: …/32/c has earned-income in 32/c/2.yaml
  // while eitc_qualifying_child cites 32(c)(3) from 32.yaml. Merge the
  // ancestor's rules whose source citations reach this path, anchoring
  // each to the citation's next segment below it.
  let ancestorRuleCount = 0;
  if (ancestor && citationPath.startsWith(`${ancestor.citationPath}/`)) {
    const rel = citationPath
      .slice(ancestor.citationPath.length + 1)
      .split("/")
      .map((segment) => segment.toLowerCase());
    const section = ancestor.citationPath.split("/").at(-1) ?? "";
    // Lookbehind keeps a short section number ("7") from matching
    // inside a longer one ("2017(a)"). Dots and dashes must remain
    // valid separators: regulation paths split "273/10", while their
    // source citations spell the section "273.10(e)".
    const chainRe = new RegExp(
      `(?<!\\w)${escapeRegExp(section)}((?:\\s*\\([A-Za-z0-9]{1,4}\\))+)`,
      "g",
    );
    for (const rule of parseRuleSpec(ancestor.content).rules) {
      const source = rule.source ?? "";
      let cited = false;
      const anchors = new Set<string>();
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
      ruleFiles[rule.name] ??= ancestor.filePath;
      for (const anchor of anchors) {
        const list = (fileAnchors[rule.name] ??= []);
        if (!list.includes(anchor)) list.push(anchor);
      }
      if (seenNames.has(rule.name)) continue;
      seenNames.add(rule.name);
      ruleRaws.push(rule.raw);
      ancestorRuleCount++;
    }
  }

  let citedByRuleCount = 0;
  // Rule rows arrive ordered by rank, module path, and canonical name.
  // Map insertion order preserves the first (best-ranked) row for each
  // module while later-ranked rules append to that same group. Rule
  // names are module-scoped, so every collision receives a stable full
  // module slug and, if needed, a numeric suffix. No row is discarded
  // merely because another module chose the same rule name.
  const citedByGroups = new Map<
    string,
    SectionEncoding["citedByFiles"][number]
  >();
  for (const row of citedBy) {
    const raw = parseRuleRow(row.ruleYaml);
    if (!raw) continue;
    const renderedName = renderedRuleName(
      row.ruleName,
      row.moduleCitationPath,
      seenNames,
    );
    seenNames.add(renderedName);
    ruleFiles[renderedName] ??= row.filePath;
    ruleRaws.push(
      renderedName === row.ruleName
        ? raw
        : { ...raw, name: renderedName },
    );
    let group = citedByGroups.get(row.moduleCitationPath);
    if (!group) {
      group = {
        citationPath: row.moduleCitationPath,
        filePath: row.filePath,
        jurisdiction: row.jurisdiction,
        rules: [],
      };
      citedByGroups.set(row.moduleCitationPath, group);
    }
    group.rules.push({
      renderedName,
      canonicalName: row.ruleName,
      rank: row.rank,
      atomKinds: row.atomKinds,
    });
    citedByRuleCount++;
  }
  const citedByFiles = [...citedByGroups.values()];

  // Single-file sections need no synthetic doc — serve the file
  // directly so file_path (GitHub link, sibling tests) stays real.
  if (sectionFile && descendantRuleCount === 0 && citedByRuleCount === 0) {
    return {
      encodingRootPath: citationPath,
      encoding: baseEncoding(
        `github:${sectionFile.filePath}`,
        citationPath,
        sectionFile.filePath,
        sectionFile.content,
      ),
      fileAnchors,
      ruleFiles,
      citedByFiles,
      citedByOverflow,
      citedByOverflowUnit,
    };
  }
  if (
    !sectionFile &&
    descendants.length === 1 &&
    ancestorRuleCount === 0 &&
    citedByRuleCount === 0
  ) {
    const only = descendants[0];
    return {
      encodingRootPath: citationPath,
      encoding: baseEncoding(
        `github:${only.filePath}`,
        only.citationPath,
        only.filePath,
        only.content,
      ),
      fileAnchors,
      ruleFiles,
      citedByFiles,
      citedByOverflow,
      citedByOverflowUnit,
    };
  }
  if (ruleRaws.length === 0) {
    return {
      ...emptyResult(null, citationPath),
      citedByFiles,
      citedByOverflow,
      citedByOverflowUnit,
    };
  }

  const bucketDir = sectionFile
    ? sectionFile.filePath.replace(/\.yaml$/, "")
    : (descendants[0] ?? citedBy[0] ?? ancestor)!.filePath
        .split("/")
        .slice(0, -1)
        .join("/");
  return {
    encodingRootPath: citationPath,
    encoding: baseEncoding(
      `github:merged:${citationPath}`,
      citationPath,
      bucketDir,
      mergedContent(citationPath, ruleRaws),
    ),
    fileAnchors,
    ruleFiles,
    citedByFiles,
    citedByOverflow,
    citedByOverflowUnit,
  };
}

/**
 * What a read of the encodings answered. A read that failed or took too
 * long throws: it doesn't say that there are no rules.
 */
async function answered<T extends { data: unknown; error: unknown }>(
  query: PromiseLike<T>,
): Promise<T> {
  const result = await withTimeout<T | null>(query, QUERY_TIMEOUT_MS, null);
  if (!sentRows(result)) {
    throw new DataUnavailableError("The rules did not load.", {
      cause: result?.error,
    });
  }
  return result;
}

/** The filter for the files below a path. The look-up and the question
 *  before it share it, so they never disagree. */
function isBelow(citationPath: string): string {
  return `citation_path.like.${orValue(`${citationPath}/*`)}`;
}

/**
 * One range scan over the mirror: the section's own file plus every
 * descendant, ordered root-first then by path.
 */
async function listMirrorFiles(citationPath: string): Promise<SectionFile[]> {
  const result = await answered(
    supabaseEncodings
      .from("rulespec_files")
      .select("citation_path, file_path, raw_yaml")
      .or(
        `citation_path.eq.${orValue(citationPath)},${isBelow(citationPath)}`,
      )
      // Order in the database, before the limit — without this the
      // limit selects an arbitrary subset on sections with more
      // files than the cap, and can drop the section root itself.
      .order("citation_path", { ascending: true })
      .limit(MAX_SECTION_FILES),
  );
  const rows = (result.data ?? []) as Array<{
    citation_path: string;
    file_path: string;
    raw_yaml: string | null;
  }>;
  return withoutGatedRows(rows, (row) => row.citation_path)
    .filter((row) => row.raw_yaml && row.raw_yaml.trim().length > 0)
    .map((row) => ({
      citationPath: row.citation_path,
      filePath: row.file_path,
      content: row.raw_yaml as string,
    }))
    .sort((a, b) => a.citationPath.localeCompare(b.citationPath));
}

interface CitedByLookup {
  files: SectionFile[];
  /** Matching files the legacy mirror lookup did not fetch. */
  overflow: number;
}

interface RuleCitationLookup {
  rows: RuleCitationRecord[];
  overflow: number;
  /** The materialized table could not be read, so use the file fallback. */
  needsFallback: boolean;
}

const RULE_CITATIONS_UNAVAILABLE: RuleCitationLookup = {
  rows: [],
  overflow: 0,
  needsFallback: true,
};

interface RuleCitationQueryResult {
  data: unknown;
  error: unknown;
  count: number | null;
}

/**
 * Materialized reverse lookup at rule granularity. The exact count is
 * computed before the 120-row limit, so overflow always describes
 * omitted rules rather than modules. A missing table, timeout, or
 * transient error returns an empty result marked for the whole-file
 * compatibility lookup below.
 */
async function listRuleCitations(
  citationPath: string,
): Promise<RuleCitationLookup> {
  try {
    // A gated family's module must not surface as a citing rule on a
    // public provision's page. Excluded in the query so the exact
    // count — and therefore the reported overflow — describes only
    // rules the reader may actually show.
    const query = excludeGatedRows(
      supabaseEncodings
        .from("rule_citations")
        .select(
          "module_citation_path, file_path, rule_name, jurisdiction, is_module_source, atom_kinds, rank, rule_yaml",
          { count: "exact" },
        ),
      "module_citation_path",
    )
      .eq("citation_path", citationPath)
      .order("rank", { ascending: true })
      .order("module_citation_path", { ascending: true })
      .order("rule_name", { ascending: true })
      .limit(MAX_CITED_RULES);
    const result = await withTimeout<
      RuleCitationQueryResult | RuleCitationLookup
    >(
      query as unknown as PromiseLike<RuleCitationQueryResult>,
      QUERY_TIMEOUT_MS,
      RULE_CITATIONS_UNAVAILABLE,
    );
    if ("needsFallback" in result) return result;
    if (!sentRows(result)) return RULE_CITATIONS_UNAVAILABLE;
    const sourceRows = (result.data ?? []) as Array<{
      module_citation_path: string;
      file_path: string;
      rule_name: string;
      jurisdiction: string | null;
      is_module_source: boolean;
      atom_kinds: unknown;
      rank: number;
      rule_yaml: string;
    }>;
    const rows = withoutGatedRows(
      sourceRows,
      (row) => row.module_citation_path,
    ).map<RuleCitationRecord>((row) => ({
      moduleCitationPath: row.module_citation_path,
      filePath: row.file_path,
      jurisdiction:
        row.jurisdiction || row.module_citation_path.split("/")[0] || "",
      ruleName: row.rule_name,
      isModuleSource: row.is_module_source,
      atomKinds: Array.isArray(row.atom_kinds)
        ? row.atom_kinds.filter(
            (kind): kind is string => typeof kind === "string",
          )
        : [],
      rank: (
        row.rank === 0 || row.rank === 1 || row.rank === 2
          ? row.rank
          : 3
      ) as RuleCitationRecord["rank"],
      ruleYaml: row.rule_yaml,
    }));
    const count = typeof result.count === "number" ? result.count : rows.length;
    return {
      rows,
      overflow: Math.max(0, count - sourceRows.length),
      needsFallback: false,
    };
  } catch {
    return RULE_CITATIONS_UNAVAILABLE;
  }
}

/**
 * Compatibility lookup used only while ``rule_citations`` is absent or
 * unreadable. It fetches bounded whole files through the existing
 * search-aid array so rolling out the additive migration cannot regress
 * reader pages. When it fails too, nothing says which rules cite the
 * provision, so it throws.
 */
async function listCitedByFiles(citationPath: string): Promise<CitedByLookup> {
  const result = await answered(
    excludeGatedRows(
      supabaseEncodings
        .from("rulespec_files")
        .select("citation_path, file_path, raw_yaml", { count: "exact" }),
    )
      .contains("value_citation_paths", [citationPath])
      .order("citation_path", { ascending: true })
      .limit(MAX_CITED_BY_MODULES),
  );
  const rows = (result.data ?? []) as Array<{
    citation_path: string;
    file_path: string;
    raw_yaml: string | null;
  }>;
  const files = withoutGatedRows(rows, (row) => row.citation_path)
    .filter((row) => row.raw_yaml && row.raw_yaml.trim().length > 0)
    .map((row) => ({
      citationPath: row.citation_path,
      filePath: row.file_path,
      content: row.raw_yaml as string,
    }))
    .sort((a, b) => a.citationPath.localeCompare(b.citationPath));
  const count = typeof result.count === "number" ? result.count : rows.length;
  return { files, overflow: Math.max(0, count - rows.length) };
}

function citationRowsFromFiles(
  citationPath: string,
  files: SectionFile[],
): RuleCitationRecord[] {
  const rows = files.flatMap((file) =>
    ruleCitationRows(
      parseRuleSpec(file.content),
      file.citationPath,
      file.filePath,
      "",
      file.citationPath.split("/")[0] ?? "",
    )
      .filter((row) => row.citation_path === citationPath)
      .map((row) => ({
        moduleCitationPath: row.module_citation_path,
        filePath: row.file_path,
        jurisdiction: row.jurisdiction,
        ruleName: row.rule_name,
        isModuleSource: row.is_module_source,
        atomKinds: row.atom_kinds,
        rank: row.rank,
        ruleYaml: row.rule_yaml,
      })),
  );
  return rows.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.moduleCitationPath.localeCompare(b.moduleCitationPath) ||
      a.ruleName.localeCompare(b.ruleName),
  );
}

function excludePathMatchedRows(
  citedBy: RuleCitationRecord[],
  pathMatched: SectionFile[],
): RuleCitationRecord[] {
  const seen = new Set(pathMatched.map((file) => file.filePath));
  return citedBy.filter((row) => !seen.has(row.filePath));
}

/**
 * Nearest ANCESTOR rulespec file for a request deeper than the
 * encoded granularity: one `in.()` probe over the ancestor chain
 * (never above jurisdiction/bucket/title), deepest hit wins. This is
 * how a paragraph page under a section-granular module (7 CFR
 * 273.10(e)(2)(ii)(A) under regulations/7-cfr/273/10.yaml) still
 * finds its encoding.
 */
async function findAncestorFile(
  citationPath: string,
): Promise<SectionFile | null> {
  const segments = citationPath.split("/");
  const ancestors: string[] = [];
  for (let depth = segments.length - 1; depth >= 3; depth--) {
    ancestors.push(segments.slice(0, depth).join("/"));
  }
  if (ancestors.length === 0) return null;
  const result = await answered(
    supabaseEncodings
      .from("rulespec_files")
      .select("citation_path, file_path, raw_yaml")
      .in("citation_path", ancestors.map(inListValue))
      .order("citation_path", { ascending: false })
      .limit(ancestors.length),
  );
  const rows = (result.data ?? []) as Array<{
    citation_path: string;
    file_path: string;
    raw_yaml: string | null;
  }>;
  const best = withoutGatedRows(rows, (row) => row.citation_path)
    .filter((row) => row.raw_yaml && row.raw_yaml.trim().length > 0)
    .sort((a, b) => b.citation_path.length - a.citation_path.length)[0];
  return best
    ? {
        citationPath: best.citation_path,
        filePath: best.file_path,
        content: best.raw_yaml as string,
      }
    : null;
}

/**
 * Whether the index says that it holds nothing for a provision under any of
 * its paths: no file at, below or above one of them, and no rule that cites
 * one. Then every look-up below would come back empty. Only a plain answer
 * to both reads says so. After anything else (an error, a part of a list, no
 * answer in time, too many paths to ask at once) the page looks up as if it
 * had not asked.
 */
export async function indexHoldsNothing(citationPaths: string[]): Promise<boolean> {
  const readable = citationPaths.filter((path) => !isGatedCitationPath(path));
  if (readable.length === 0) return true;
  const atOrAbove = new Set(readable);
  for (const path of readable) {
    const segments = path.split("/");
    for (let depth = segments.length - 1; depth >= 3; depth--) {
      atOrAbove.add(segments.slice(0, depth).join("/"));
    }
  }
  const files = [
    `citation_path.in.(${[...atOrAbove].map(orValue).join(",")})`,
    ...readable.map(isBelow),
  ].join(",");
  if (encodeURIComponent(files).length > MAX_QUESTION_LENGTH) return false;
  // Both reads end with the wait for them. One that stayed open would later
  // count as a time-out, and two of those stop every read for a while.
  const waiting = new AbortController();
  const answers = await Promise.all([
    withTimeout(
      supabaseEncodings
        .from("rulespec_files")
        .select("citation_path")
        .or(files)
        .limit(1)
        .abortSignal(waiting.signal),
      QUESTION_TIMEOUT_MS,
      null,
    ),
    withTimeout(
      supabaseEncodings
        .from("rule_citations")
        .select("citation_path")
        .in("citation_path", readable.map(inListValue))
        .limit(1)
        .abortSignal(waiting.signal),
      QUESTION_TIMEOUT_MS,
      null,
    ),
  ]);
  waiting.abort();
  return answers.every(
    (answer) => answer?.status === 200 && sentRows(answer) && answer.data.length === 0,
  );
}

/** `indexed: false` (the index holds nothing) goes straight to the stored
 *  run. `github` lets a miss go on to the rulespec-* repo. */
export async function getSectionEncoding(
  rootId: string,
  citationPath: string,
  { indexed = true, github = false }: { indexed?: boolean; github?: boolean } = {},
): Promise<SectionEncoding> {
  // A provision in a family the app registers ``app_visibility =
  // "experimental"`` is refused outright — mirror rows, cited-by rows,
  // ancestor probe, and the legacy ``encoding_runs``/GitHub fallback
  // alike. The GitHub readers have refused it since
  // ``ruleSpecReadLocation``; the mirror is the same encoding served
  // from a different store, so it answers the same way.
  if (isGatedCitationPath(citationPath)) {
    return emptyResult(null, citationPath);
  }
  if (!indexed) return storedEncoding(rootId, citationPath, github);
  const [mirror, indexedCitations] = await Promise.all([
    listMirrorFiles(citationPath),
    listRuleCitations(citationPath),
  ]);
  let citedBy = indexedCitations.rows;
  let citedByOverflow = indexedCitations.overflow;
  let citedByOverflowUnit: CitedByOverflowUnit = "rules";
  if (indexedCitations.needsFallback) {
    const fileLookup = await listCitedByFiles(citationPath);
    citedBy = citationRowsFromFiles(citationPath, fileLookup.files);
    citedByOverflow = fileLookup.overflow;
    citedByOverflowUnit = "modules";
  }
  if (mirror.length > 0) {
    const sectionFile =
      mirror.find((file) => file.citationPath === citationPath) ?? null;
    const descendants = mirror.filter(
      (file) => file.citationPath !== citationPath,
    );
    // No exact file at this path means it may be a deep page whose
    // remaining rules live in an ancestor module — probe for it so
    // subsection-granular files don't shadow the section file's rules.
    const ancestor = sectionFile ? null : await findAncestorFile(citationPath);
    const citedByOnly = excludePathMatchedRows(
      citedBy,
      ancestor ? [...mirror, ancestor] : mirror,
    );
    return assembleSection(
      citationPath,
      sectionFile,
      descendants,
      ancestor,
      citedByOnly,
      citedByOverflow,
      citedByOverflowUnit,
    );
  }
  // Nothing at or below the request: the request may be DEEPER than
  // the encoded file. Serve the nearest ancestor module; the page
  // layer re-joins its rules by source citation.
  const ancestor = await findAncestorFile(citationPath);
  if (ancestor) {
    const citedByOnly = excludePathMatchedRows(citedBy, [ancestor]);
    if (citedByOnly.length > 0 || citedByOverflow > 0) {
      return assembleSection(
        citationPath,
        null,
        [],
        ancestor,
        citedByOnly,
        citedByOverflow,
        citedByOverflowUnit,
      );
    }
    return assembleSection(ancestor.citationPath, ancestor, []);
  }

  // A successful path scan can legitimately be empty when all
  // encodings for the provision are homed in policy buckets.
  if (citedBy.length > 0 || citedByOverflow > 0) {
    return assembleSection(
      citationPath,
      null,
      [],
      null,
      citedBy,
      citedByOverflow,
      citedByOverflowUnit,
    );
  }

  // Mirror miss. The mirror's answer is the authoritative "nothing encoded
  // here" for the live-synced repos, and that is most corpus pages, so the
  // repo listing is never asked. What is left is the legacy path by the
  // provision's id, which a synthesized root doesn't have.
  return storedEncoding(rootId, citationPath, github);
}

async function storedEncoding(
  rootId: string,
  citationPath: string,
  github: boolean,
): Promise<SectionEncoding> {
  const primary = rootId.startsWith(SYNTHETIC_ROOT_PREFIX)
    ? null
    : await getRuleEncoding(rootId, { github });
  return emptyResult(primary, citationPath);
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

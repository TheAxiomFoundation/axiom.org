"use client";

import { useEffect, useMemo, useState } from "react";
import {
  encodingAncestorCitationPath,
  isGitHubEncoding,
} from "@/lib/axiom-utils";
import type { EncodingRunScores, RuleEncodingData } from "@/lib/supabase";
import { ruleSpecBlobUrl, ruleSpecRawFileUrl } from "@/lib/axiom/repo-map";
import {
  dumpRuleYaml,
  parseRuleSpec,
  parseRuleSpecTests,
  type RuleSpecDoc,
  type RuleSpecRule,
  type RuleSpecTestCase,
} from "@/lib/axiom/rulespec/doc";
import { cachedRawFetch } from "@/lib/axiom/rulespec/raw-cache";
import {
  findEncodedDescendants,
  type EncodedFile,
} from "@/lib/axiom/rulespec/repo-listing";
import { RulesUnavailable } from "@/components/unavailable/rules-unavailable";
import { ExpandableCode } from "./expandable-code";

/**
 * Rich RuleSpec encoding view. Replaces the older "raw YAML in a
 * Prism block" treatment: parses the document into rules/versions/
 * tests and renders each as its own card with badges, an effective-
 * dated formula list, and (when available) a sibling test file
 * fetched from the repo.
 *
 * Identifier highlighting is best-effort and intentionally local:
 * tokens in a formula that match another rule's ``name`` in the same
 * file resolve to in-page anchors. Cross-file resolution belongs in a
 * future global identifier index, not here.
 */
export function RuleSpecTab({
  encoding,
  loading,
  jurisdiction,
  citationPath,
  isRepealed,
  showSummary = true,
  ruleGroups,
  includeUngrouped = true,
  showHeader = true,
  textAnchors,
  graphLinkForRule,
  builderLinkForRule,
  unavailable = false,
}: {
  encoding: RuleEncodingData | null;
  loading: boolean;
  /** The encoding could not be read, so nothing says that there is none. */
  unavailable?: boolean;
  jurisdiction: string;
  /** Citation path for the rule being viewed. When ``encoding`` is
   *  null, used to look up related RuleSpec files below this citation
   *  path in the rules repo. These files are encodings, not proof that
   *  the source corpus has materialized child provisions. */
  citationPath?: string | null;
  isRepealed?: boolean;
  /** The module summary is usually a verbatim source excerpt; hide
   *  it on surfaces that already render the full source text. */
  showSummary?: boolean;
  /** Optional document-ordered grouping of rule cards (v2 section
   *  reader): each group renders under a subsection header. Rules
   *  not named in any group trail under "Other". */
  ruleGroups?: Array<{ label: string; ruleNames: string[] }>;
  /** When false, rules outside ruleGroups are omitted instead of
   *  trailing under "Other" — used by the rail's follow-scroll mode,
   *  which shows only the active subsection's rules. */
  includeUngrouped?: boolean;
  /** When false, the "Shown source" header and score block are
   *  omitted — the rail's per-node view shows only rule cards. */
  showHeader?: boolean;
  /** rule name → in-page text anchor; when present a rule card links
   *  back to the subsection of the source text it implements. */
  textAnchors?: Record<string, string>;
  /** rule name → graph-viewer deep link (the rule's legal ID as
   *  focus); when it returns a URL the card shows a "graph" link. */
  graphLinkForRule?: (ruleName: string) => string | null;
  /** rule name → dashboard-builder deep link (use as output). */
  builderLinkForRule?: (ruleName: string) => string | null;
}) {
  const tests = useRuleSpecTests(encoding, jurisdiction);
  const { descendants, failed: descendantsFailed } = useEncodedDescendants(
    encoding ? null : citationPath ?? null
  );
  const doc = useMemo(
    () => (encoding?.rulespec_content ? parseRuleSpec(encoding.rulespec_content) : null),
    [encoding?.rulespec_content]
  );

  // Deep links from search results land on #rule-<name>. The encoding
  // loads after first paint, so the browser's native hash scroll finds
  // nothing — re-run it once the rule cards exist, with a brief
  // highlight so the reader sees which rule the link meant.
  const [handledHash, setHandledHash] = useState<string | null>(null);
  useEffect(() => {
    if (loading || !doc) return;
    const hash = decodeURIComponent(window.location.hash);
    if (!hash.startsWith("#rule-") || hash === handledHash) return;
    const el = document.getElementById(hash.slice(1));
    if (!el) return;
    setHandledHash(hash);
    el.scrollIntoView({ block: "center" });
    el.style.outline = "2px solid var(--color-accent)";
    el.style.outlineOffset = "3px";
    const timer = setTimeout(() => {
      el.style.outline = "";
      el.style.outlineOffset = "";
    }, 2000);
    return () => clearTimeout(timer);
  }, [loading, doc, handledHash]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-[var(--color-ink-muted)]">
        Loading encoding data...
      </div>
    );
  }

  if (!encoding && (unavailable || descendantsFailed)) {
    return <RulesUnavailable />;
  }

  if (!encoding) {
    return (
      <div className="py-10 text-center">
        <div
          className="text-base text-[var(--color-ink-secondary)] mb-2"
          style={{ fontFamily: "var(--f-serif)" }}
        >
          {descendants.length > 0
            ? "Available RuleSpec encodings"
            : isRepealed
              ? "Repealed provision"
              : "Not yet encoded"}
        </div>
        <p className="text-sm text-[var(--color-ink-muted)] leading-relaxed">
          {descendants.length > 0
            ? `This source provision is partially encoded. No RuleSpec file exists for the exact provision, but ${descendants.length} related RuleSpec ${descendants.length === 1 ? "file is" : "files are"} available.`
            : isRepealed
              ? "No active RuleSpec encoding is shown for this repealed provision."
            : "This rule has not been encoded into RuleSpec format yet."}
        </p>
        {descendants.length > 0 && (
          <RelatedEncodingList descendants={descendants} />
        )}
      </div>
    );
  }

  const isGitHub = isGitHubEncoding(encoding);
  const gitHubUrl = ruleSpecBlobUrl(jurisdiction, encoding.file_path);
  const sourceDescription = isGitHub
    ? "Displaying the canonical repository encoding."
    : "Displaying the latest stored encoding run. It may differ from the repository file.";
  const ancestorPath = encodingAncestorCitationPath(
    encoding.file_path,
    citationPath
  );
  const scores = encoding.final_scores;

  const localNames = new Set(
    doc?.rules.filter(isExecutableRule).map((r) => r.name) ?? []
  );
  const testsByRule = groupTestsByRule(tests, localNames);

  const docHasContent =
    !!doc && (doc.rules.length > 0 || !!doc.module.summary);

  return (
    <div className="space-y-8">
      {showHeader && (
        <SourceHeader
          filePath={encoding.file_path}
          description={sourceDescription}
          gitHubUrl={gitHubUrl}
          isGitHub={isGitHub}
          ancestorPath={ancestorPath}
        />
      )}

      {showHeader && scores && !isGitHub && <ScoresBlock scores={scores} />}

      {docHasContent ? (
        <>
          {showSummary && doc!.module.summary && (
            <Summary text={doc!.module.summary} />
          )}
          {doc!.rules.length > 0 &&
            (ruleGroups && ruleGroups.length > 0 ? (
              <GroupedRules
                rules={doc!.rules}
                groups={ruleGroups}
                testsByRule={testsByRule}
                includeUngrouped={includeUngrouped}
                textAnchors={textAnchors}
                graphLinkForRule={graphLinkForRule}
                builderLinkForRule={builderLinkForRule}
              />
            ) : (
              <div className="space-y-6">
                <div className="eyebrow">Rules</div>
                {doc!.rules.map((rule) => (
                  <RuleCard
                    key={rule.name}
                    rule={rule}
                    tests={testsByRule.get(rule.name) ?? []}
                    textAnchor={textAnchors?.[rule.name]}
                    graphHref={graphLinkForRule?.(rule.name) ?? null}
                    builderHref={builderLinkForRule?.(rule.name) ?? null}
                  />
                ))}
              </div>
            ))}
          {doc!.parseErrors.length > 0 && (
            <ParseErrorsBlock errors={doc!.parseErrors} />
          )}
        </>
      ) : (
        // Couldn't parse it as RuleSpec — show the raw YAML so a
        // reviewer can still inspect what's in the repo.
        encoding.rulespec_content && (
          <div>
            <div className="eyebrow mb-3">RuleSpec encoding</div>
            <ExpandableCode
              code={encoding.rulespec_content}
              language="yaml"
              label={encoding.file_path}
            />
            {doc?.parseErrors.length ? (
              <ParseErrorsBlock errors={doc.parseErrors} />
            ) : null}
          </div>
        )
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// Sub-components
// ----------------------------------------------------------------------------

/**
 * Rule cards grouped to mirror the source document's subsection
 * order. Groups render in the given order; any parsed rule not named
 * in a group trails under "Other" so nothing silently disappears.
 */
function GroupedRules({
  rules,
  groups,
  testsByRule,
  includeUngrouped = true,
  textAnchors,
  graphLinkForRule,
  builderLinkForRule,
}: {
  rules: RuleSpecRule[];
  groups: Array<{ label: string; ruleNames: string[] }>;
  testsByRule: Map<string, RuleSpecTestCase[]>;
  includeUngrouped?: boolean;
  textAnchors?: Record<string, string>;
  graphLinkForRule?: (ruleName: string) => string | null;
  builderLinkForRule?: (ruleName: string) => string | null;
}) {
  const byName = new Map(rules.map((rule) => [rule.name, rule]));
  const grouped = new Set(groups.flatMap((group) => group.ruleNames));
  const leftovers = includeUngrouped
    ? rules.filter((rule) => !grouped.has(rule.name))
    : [];
  const sections = [
    ...groups
      .map((group) => ({
        label: group.label,
        rules: group.ruleNames
          .map((name) => byName.get(name))
          .filter((rule): rule is RuleSpecRule => Boolean(rule)),
      }))
      .filter((group) => group.rules.length > 0),
    ...(leftovers.length > 0 ? [{ label: "Other", rules: leftovers }] : []),
  ];

  if (sections.length === 0) {
    return (
      <p className="text-sm text-[var(--color-ink-muted)] leading-relaxed">
        No rules are tied directly to this part of the section.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      {sections.map((section) => (
        <section key={section.label} className="space-y-4">
          {section.label && (
            <div className="border-b border-[var(--color-rule)] pb-1.5">
              <span
                className="text-sm text-[var(--color-ink)]"
                style={{ fontFamily: "var(--f-serif)" }}
              >
                {section.label}
              </span>
            </div>
          )}
          {section.rules.map((rule) => (
            <RuleCard
              key={rule.name}
              rule={rule}
              tests={testsByRule.get(rule.name) ?? []}
              textAnchor={textAnchors?.[rule.name]}
              graphHref={graphLinkForRule?.(rule.name) ?? null}
              builderHref={builderLinkForRule?.(rule.name) ?? null}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function SourceHeader({
  filePath,
  description,
  gitHubUrl,
  isGitHub,
  ancestorPath,
}: {
  filePath: string;
  description: string;
  gitHubUrl: string | null;
  isGitHub: boolean;
  ancestorPath?: string | null;
}) {
  return (
    <div>
      <div className="eyebrow mb-3">Shown source</div>
      <code className="block font-mono text-xs text-[var(--color-accent)] break-all">
        {filePath}
      </code>
      <p className="mt-2 text-xs text-[var(--color-ink-muted)] leading-relaxed">
        {description}
      </p>
      {ancestorPath && (
        <p
          data-testid="encoding-ancestor-note"
          className="mt-2 text-xs text-[var(--color-ink-muted)] leading-relaxed"
        >
          This encoding covers the parent provision{" "}
          <a
            href={`/${ancestorPath}`}
            className="font-mono text-[var(--color-accent)] no-underline hover:underline"
          >
            {ancestorPath}
          </a>
          ; no dedicated encoding exists for this exact provision yet.
        </p>
      )}
      {gitHubUrl && (
        <a
          href={gitHubUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 font-mono text-xs text-[var(--color-accent)] no-underline hover:underline focus-visible:underline"
        >
          <GitHubMark />
          {isGitHub ? "View on GitHub" : "View canonical repo file"}
        </a>
      )}
    </div>
  );
}

function ScoresBlock({ scores }: { scores: EncodingRunScores }) {
  return (
    <div>
      <div className="eyebrow mb-3">Scores</div>
      <ul className="space-y-2">
        {(Object.entries(scores) as [string, number][]).map(([key, value]) => (
          <li key={key} className="flex items-center gap-3 text-xs">
            <span className="w-20 shrink-0 font-mono uppercase tracking-wider text-[var(--color-ink-muted)]">
              {key}
            </span>
            <span
              role="progressbar"
              aria-label={`${key} score`}
              aria-valuenow={value}
              aria-valuemin={0}
              aria-valuemax={100}
              className="flex-1 h-1.5 bg-[var(--color-rule-subtle)] rounded overflow-hidden"
            >
              <span
                className="block h-full bg-[var(--color-accent)]"
                style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
              />
            </span>
            <span className="w-8 text-right font-mono tabular-nums text-[var(--color-ink)]">
              {value}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Summary({ text }: { text: string }) {
  return (
    <section>
      <div className="eyebrow mb-3">Summary</div>
      <p
        className="text-sm leading-relaxed text-[var(--color-ink-secondary)] whitespace-pre-line"
        style={{ fontFamily: "var(--f-serif)" }}
      >
        {text}
      </p>
    </section>
  );
}

function RuleCard({
  rule,
  tests,
  textAnchor,
  graphHref = null,
  builderHref = null,
}: {
  rule: RuleSpecRule;
  tests: RuleSpecTestCase[];
  /** In-page anchor of the source-text subsection this rule
   *  implements — renders a back-link into the reading column. */
  textAnchor?: string;
  /** Graph-viewer deep link focused on this rule's node. */
  graphHref?: string | null;
  /** Builder deep link with this rule preselected as an output. */
  builderHref?: string | null;
}) {
  const anchor = `rule-${rule.name}`;
  const yamlBlock = useMemo(() => dumpRuleYaml(rule), [rule]);
  const meta = ruleMeta(rule);
  const title = ruleTitle(rule);
  return (
    <article
      id={anchor}
      className="border border-[var(--color-rule)] rounded-md bg-[var(--color-paper-elevated)] p-4 scroll-mt-8"
    >
      <header className="mb-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="m-0 font-mono text-sm font-semibold text-[var(--color-ink)] break-all">
              {title}
            </h3>
            {/* The technical id repeats the title verbatim for plain
                derived/parameter rules — only show it when it adds
                information (relation-kind rules with derived titles). */}
            {title !== rule.name && (
              <code className="mt-1 block font-mono text-[11px] text-[var(--color-ink-muted)] break-all">
                #{rule.name}
              </code>
            )}
          </div>
          <div className="flex flex-col items-end gap-1">
            {rule.kind && (
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--color-ink-muted)]">
                {humanizeKind(rule.kind)}
              </span>
            )}
            {textAnchor && (
              <a
                href={`#${textAnchor}`}
                title="Jump to this subsection in the text"
                className="font-mono text-[10px] text-[var(--color-accent)] no-underline hover:underline"
              >
                ({textAnchor}) in text ↖
              </a>
            )}
            {graphHref && (
              <a
                href={graphHref}
                target="_blank"
                rel="noopener noreferrer"
                title="View this rule's node and dependencies in the program graph"
                data-testid="rule-graph-link"
                className="font-mono text-[10px] text-[var(--color-accent)] no-underline hover:underline"
              >
                graph ↗
              </a>
            )}
            {builderHref && (
              <a
                href={builderHref}
                target="_blank"
                rel="noopener noreferrer"
                title="Use this rule as a calculator output in the builder"
                data-testid="rule-builder-link"
                className="font-mono text-[10px] text-[var(--color-accent)] no-underline hover:underline"
              >
                use in builder ↗
              </a>
            )}
          </div>
        </div>
        {meta.length > 0 && (
          <dl className="mt-3 grid grid-cols-1 gap-1.5 text-[11px]">
            {meta.map(({ label, value, href }) => (
              <div key={label} className="flex gap-2 min-w-0">
                <dt className="w-20 shrink-0 font-mono uppercase tracking-wider text-[var(--color-ink-muted)]">
                  {label}
                </dt>
                <dd className="m-0 min-w-0 font-mono text-[var(--color-ink-secondary)] break-all">
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-accent)] no-underline hover:underline"
                    >
                      {value}
                    </a>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </header>
      <ExpandableCode
        code={yamlBlock}
        language="yaml"
        label={rule.name}
      />
      {tests.length > 0 && <TestsBlock tests={tests} />}
    </article>
  );
}

function TestsBlock({ tests }: { tests: RuleSpecTestCase[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-[var(--color-ink-muted)] cursor-pointer bg-transparent p-0 border-0 hover:text-[var(--color-accent)]"
        aria-expanded={open}
      >
        <span aria-hidden="true">{open ? "▼" : "▶"}</span>
        Tests
        <span className="text-[var(--color-ink-muted)] normal-case tracking-normal">
          ({tests.length})
        </span>
      </button>
      {open && (
        <ul className="mt-3 space-y-3">
          {tests.map((t) => (
            <TestCase key={t.name} test={t} />
          ))}
        </ul>
      )}
    </div>
  );
}

function TestCase({ test }: { test: RuleSpecTestCase }) {
  return (
    <li className="border border-[var(--color-rule)] rounded p-3 bg-[var(--color-paper)]">
      <div className="font-mono text-xs text-[var(--color-ink)] mb-2">
        {test.name}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
        <KeyValueTable label="input" data={test.input} />
        <KeyValueTable label="output" data={test.output} />
      </div>
    </li>
  );
}

function KeyValueTable({
  label,
  data,
}: {
  label: string;
  data: Record<string, unknown>;
}) {
  const entries = Object.entries(data);
  if (entries.length === 0) {
    return (
      <div>
        <div className="eyebrow mb-1.5">{label}</div>
        <p className="text-[var(--color-ink-muted)] italic">∅</p>
      </div>
    );
  }
  return (
    <div>
      <div className="eyebrow mb-1.5">{label}</div>
      <dl className="space-y-1 m-0">
        {entries.map(([k, v]) => (
          <div key={k} className="flex gap-2 font-mono">
            <dt className="text-[var(--color-ink-muted)]">{k}</dt>
            <dd className="m-0 text-[var(--color-ink)] break-all">
              {formatScalar(v)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ParseErrorsBlock({ errors }: { errors: string[] }) {
  return (
    <section
      role="alert"
      className="border border-[var(--color-rule)] rounded p-3 bg-[var(--color-paper-elevated)]"
    >
      <div className="eyebrow mb-2">Parse warnings</div>
      <ul className="m-0 pl-5 list-disc text-xs text-[var(--color-ink-secondary)] space-y-1">
        {errors.map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
    </section>
  );
}

function GitHubMark() {
  return (
    <svg
      className="w-3.5 h-3.5"
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

export function formatScalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

export function ownerRuleFor(
  test: RuleSpecTestCase,
  localNames: Set<string>
): string | null {
  for (const key of Object.keys(test.output)) {
    if (localNames.has(key)) return key;
  }
  return null;
}

export function groupTestsByRule(
  tests: RuleSpecTestCase[],
  localNames: Set<string>
): Map<string, RuleSpecTestCase[]> {
  const out = new Map<string, RuleSpecTestCase[]>();
  for (const t of tests) {
    const owner = ownerRuleFor(t, localNames);
    if (!owner) continue;
    const list = out.get(owner) ?? [];
    list.push(t);
    out.set(owner, list);
  }
  return out;
}

function isExecutableRule(rule: RuleSpecRule): boolean {
  return rule.kind !== "source_relation" && rule.kind !== "data_relation";
}

function ruleTitle(rule: RuleSpecRule): string {
  if (rule.kind === "source_relation" && rule.source_relation) {
    const type = humanizeKind(rule.source_relation.type ?? "source_relation");
    const target = compactRulePath(rule.source_relation.target);
    return target ? `${type} ${target}` : type;
  }
  if (rule.kind === "data_relation") {
    const predicate = compactRulePath(rule.data_relation?.predicate);
    return predicate ? `Data relation ${predicate}` : `Data relation ${rule.name}`;
  }
  return rule.name;
}

function humanizeKind(kind: string): string {
  return kind
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function compactRulePath(path: string | null | undefined): string | null {
  if (!path) return null;
  const hash = path.split("#").pop();
  if (hash && hash !== path) return hash;
  return path.split("/").filter(Boolean).pop() ?? path;
}

function ruleMeta(
  rule: RuleSpecRule
): Array<{ label: string; value: string; href?: string }> {
  const meta: Array<{ label: string; value: string; href?: string }> = [];
  if (rule.source) {
    meta.push({
      label: "source",
      value: rule.source,
      href: rule.source_url ?? undefined,
    });
  }
  if (rule.source_span && rule.source_span !== rule.source) {
    meta.push({ label: "span", value: rule.source_span });
  }
  if (rule.kind === "source_relation" && rule.source_relation) {
    if (rule.source_relation.target) {
      meta.push({ label: "target", value: rule.source_relation.target });
    }
    if (rule.source_relation.value) {
      meta.push({ label: "value", value: rule.source_relation.value });
    }
    if (rule.source_relation.authority) {
      meta.push({ label: "authority", value: rule.source_relation.authority });
    }
  }
  if (rule.kind === "data_relation" && rule.data_relation) {
    if (rule.data_relation.predicate) {
      meta.push({ label: "predicate", value: rule.data_relation.predicate });
    }
    if (rule.data_relation.arity != null) {
      meta.push({ label: "arity", value: String(rule.data_relation.arity) });
    }
  }
  return meta;
}

// ----------------------------------------------------------------------------
// Test fetching
// ----------------------------------------------------------------------------

/**
 * Fetch the sibling ``*.test.yaml`` from the same path in the
 * jurisdiction's ``rulespec-*`` repo. We only attempt this when the
 * encoding came from GitHub (canonical repo state); for stored
 * Encoder-run encodings the file path may not correspond to anything
 * checked in yet, so we'd be probing for something that isn't there.
 */
function useRuleSpecTests(
  encoding: RuleEncodingData | null,
  jurisdiction: string
): RuleSpecTestCase[] {
  const [tests, setTests] = useState<RuleSpecTestCase[]>([]);

  useEffect(() => {
    setTests([]);
    if (!encoding || !isGitHubEncoding(encoding)) return;
    const testPath = encoding.file_path.replace(/\.yaml$/, ".test.yaml");
    if (testPath === encoding.file_path) return;
    const url = ruleSpecRawFileUrl(jurisdiction, testPath);
    if (!url) return;
    let cancelled = false;
    /* v8 ignore start -- network fetch */
    cachedRawFetch(url)
      .then((res) => (res.ok ? res.body : null))
      .then((body) => {
        if (cancelled || !body) return;
        setTests(parseRuleSpecTests(body));
      })
      .catch(() => {});
    /* v8 ignore stop */
    return () => {
      cancelled = true;
    };
  }, [encoding, jurisdiction]);

  return tests;
}

/**
 * Look up RuleSpec files below ``citationPath`` in the rulespec-* repo.
 * Skipped when the rule itself has an encoding. These are related
 * repository files, not necessarily materialized source-tree children.
 */
function useEncodedDescendants(citationPath: string | null): {
  descendants: EncodedFile[];
  failed: boolean;
} {
  const [descendants, setDescendants] = useState<EncodedFile[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setDescendants([]);
    setFailed(false);
    if (!citationPath) return;
    let cancelled = false;
    /* v8 ignore start -- network fetch */
    findEncodedDescendants(citationPath)
      .then((found) => {
        if (cancelled) return;
        setDescendants(found);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    /* v8 ignore stop */
    return () => {
      cancelled = true;
    };
  }, [citationPath]);
  return { descendants, failed };
}

function RelatedEncodingList({
  descendants,
}: {
  descendants: EncodedFile[];
}) {
  return (
    <ul className="mt-5 m-0 p-0 list-none text-left max-w-[320px] mx-auto space-y-1">
      {descendants.map((d) => (
        <li key={d.citationPath}>
          <a
            href={`/${d.citationPath}`}
            className="block px-3 py-2 rounded no-underline hover:bg-[var(--color-paper-elevated)] focus-visible:bg-[var(--color-paper-elevated)]"
          >
            <span className="block font-mono text-xs text-[var(--color-accent)] break-all">
              {d.citationPath}
            </span>
            <span className="mt-1 block font-mono text-[10px] text-[var(--color-ink-muted)] break-all">
              {d.filePath}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

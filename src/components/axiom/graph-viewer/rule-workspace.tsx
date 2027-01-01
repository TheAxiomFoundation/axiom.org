"use client";

import type { KnownError } from "@/lib/axiom/runtime/known-errors";
import { CANT_CALCULATE, plainRefusal } from "@/lib/axiom/runtime/run-refusals";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, BookOpen, CircleAlert, GitBranch, LoaderCircle, Network, Play, Search, X } from "lucide-react";
import { axiomAppUrlForCitation, humanizeCitation, humanizeRuleName, humanizeSource, readableLawTarget } from "./citations";
import type { ProgramGraph, RuleNode } from "./types";
import { MemberCountBreakdown } from "./member-count-breakdown";
import { declaredParameterValue, recordedTableRow, type ExplanationRun } from "./result-explanation";
import { RecordedFormula } from "./recorded-formula";
import { ParameterTableView } from "./parameter-table";
import { arrive, EMPTY_TRAIL, loadTrail, locationHref, pushStep, replaceStep, RULE_LIST, saveTrail, type Trail, type TrailLocation } from "./workspace-trail";
import { rememberRule } from "./library-state";
import { CitationNavigationContext, RuleBody } from "@/components/axiom/rule-body";
import { peekReader, readReader } from "./reader-cache";
import { NodeMetadata } from "./node-metadata";
import { RuleSpecPreview } from "./rulespec-preview";
import type { WorkspaceSource } from "@/lib/axiom/workspace-source";

export type WorkspaceView = "read" | "structure" | "run" | "map";
type Entry = { legalId: string; name: string; kind: string; dtype?: string | null; unit?: string | null };

export function neighborhood(graph: ProgramGraph, id: string) {
  const rule = graph.rules.find((item) => item.legalId === id);
  const dependencies = [...new Set([...(rule?.ruleDeps ?? []), ...(rule?.inputDeps ?? []), ...(rule?.relationDeps ?? [])])];
  const consumers = graph.rules.filter((item) =>
    [...item.ruleDeps, ...item.inputDeps, ...item.relationDeps].includes(id));
  return { rule, dependencies, consumers };
}

// Both readers belong to the scope in which they mounted. A different
// file or program gets its own workspace and its own saved trail.
function listenWithinScope(restore: (params: URLSearchParams) => void) {
  const scope = new URLSearchParams(window.location.search);
  const onPop = () => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("compose") !== scope.get("compose") || params.get("program") !== scope.get("program")) return;
    restore(params);
  };
  window.addEventListener("popstate", onPop);
  return () => window.removeEventListener("popstate", onPop);
}

function SourceReader({ rule, id, consumers }: { rule?: RuleNode; id: string; consumers: RuleNode[] }) {
  const target = readableLawTarget({ legalId: id, ruleSource: rule?.source ?? null, citation: rule?.source ?? null, curatedCitation: rule?.source ?? null, isQuestion: !rule, consumers });
  const [reference, setReference] = useState<string | null>(() => new URLSearchParams(window.location.search).get("source"));
  useEffect(() => listenWithinScope((params) => setReference(params.get("source"))), []);
  const referenceHref = (path: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("source", path);
    url.searchParams.set("view", "read");
    url.hash = "";
    return `${url.pathname}${url.search}`;
  };
  const openReference = (path: string) => {
    window.history.pushState(window.history.state, "", referenceHref(path));
    setPending(true);
    setReference(path);
  };
  const href = reference ? `/${reference.replace(/^\/+/, "")}` : target ? axiomAppUrlForCitation(target.fileLegalId, target.citation) : null;
  const root = rule?.fileLegalId ?? id.split("#")[0];
  const sourceUrl = href ? `/api/axiom/source${href}` : null;
  const encodingUrl = `/api/axiom/rulespec?root=${encodeURIComponent(root)}`;
  const cachedSource = sourceUrl ? peekReader(sourceUrl) as WorkspaceSource | undefined : null;
  const cachedEncoding = peekReader(encodingUrl) as { content: string } | undefined;
  const [source, setSource] = useState<WorkspaceSource | null>(cachedSource ?? null);
  const [definition, setDefinition] = useState<string | null>(cachedEncoding?.content ?? null);
  const [error, setError] = useState(false);
  const [definitionError, setDefinitionError] = useState(false);
  const [pending, setPending] = useState(!cachedEncoding || (sourceUrl !== null && !cachedSource));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setPending(!peekReader(encodingUrl) || (sourceUrl !== null && !peekReader(sourceUrl)));
    setError(false);
    setDefinitionError(false);
    void Promise.allSettled([
      sourceUrl ? readReader(sourceUrl) : Promise.resolve(null),
      reference ? Promise.resolve(null) : readReader(encodingUrl),
    ]).then(([law, encoding]) => {
      if (cancelled) return;
      setSource(law.status === "fulfilled" ? law.value as WorkspaceSource | null : null);
      setError(law.status === "rejected");
      const content = encoding.status === "fulfilled" ? (encoding.value as { content?: unknown })?.content : undefined;
      setDefinition(typeof content === "string" ? content : null);
      setDefinitionError(typeof content !== "string");
      setPending(false);
    });
    return () => { cancelled = true; };
  }, [sourceUrl, encodingUrl, attempt, reference]);
  if (pending) return <section className="workspace-reader-loading" role="status" aria-label="Loading rule">
    <LoaderCircle size={26} aria-hidden="true" /><span>Loading rule…</span>
  </section>;
  return <section className="workspace-reader" aria-label="Source provision">
    {href ? <>
      <div className="workspace-source-toolbar">{reference && <button onClick={() => window.history.back()}><ArrowLeft size={14} /> Back</button>}<span>{source?.heading ?? "Source provision"}</span>{source?.officialUrl && <a href={source.officialUrl} target="_blank" rel="noreferrer">Official source <ArrowRight size={14} /></a>}</div>
      {error ? <p role="alert">Could not load this provision. <button onClick={() => setAttempt((value) => value + 1)}>Try again</button>.</p> : !source ? <p className="workspace-source-loading" role="status"><LoaderCircle size={18} aria-hidden="true" />Loading source provision…</p> : <>
        {source.origin === "official-live" && <p className="workspace-source-date">Current official source text; may differ from the version used for encoding.</p>}
        {source.effectiveDate && <p className="workspace-source-date">Effective {source.effectiveDate}</p>}
        {source.blocks.length > 1 && <nav className="workspace-source-sections" aria-label="Source subsections">{source.blocks.filter((block) => block.heading).map((block) => <a key={block.anchor} href={`#source-${block.anchor}`}>{block.heading}</a>)}</nav>}
        <CitationNavigationContext.Provider value={{ href: referenceHref, open: openReference }}><article className="workspace-source-text">{source.blocks.map((block) => <section key={block.anchor} id={`source-${block.anchor}`} data-focused={source.focusAnchor === block.anchor || undefined}>
          {block.heading && <h2>{block.heading}</h2>}
          <RuleBody body={block.body} refs={block.refs} citationPath={block.citationPath} />
        </section>)}{!source.blocks.length && <p>No provision text is available for this source.</p>}</article></CitationNavigationContext.Provider>
        {source.truncated && <p role="status">This provision is partially loaded. Open the source to explore further subsections.</p>}
      </>}
    </> : <p>No source provision is available for this item in the loaded graph.</p>}
    {!reference && (definitionError ? <p role="alert">Could not load this node’s definition. <button onClick={() => setAttempt(value => value + 1)}>Try again</button></p> : definition !== null && <RuleSpecPreview content={definition} nodeId={id} />)}
  </section>;
}

export function RuleWorkspace({ graph, rootTarget, selectedId, onSelect, view, onViewChange, scopeLabel, truncated, runReady, runChecking = false, runCheckFailed = false, onRetryRunCheck, scenario, graphControls, onOverview, valueOf, hasRun, resultCleared = false, showRunResult = false, stale, renderInput, onRun, running, members = [], run = null, explanationTrail = [], onExplanationTrailChange, roles, knownErrors, runUnavailableReason = null, runUnavailableIssue = null, headerSlot = null, subjectExtras = null, conflictsPanel = null, runError = null, programNote = null, graphNote = null }: {
  graph: ProgramGraph; rootTarget?: string; selectedId: string; onSelect: (id: string) => void;
  view: WorkspaceView; onViewChange: (view: WorkspaceView) => void;
  scopeLabel: string; truncated: boolean; runReady: boolean; scenario: ReactNode;
  /** Whether this scope can run is still being checked. A link that asks
   *  for Run waits on the answer rather than reading "not yet" as "no". */
  runChecking?: boolean;
  /** The check could not answer (a timeout, an outage): Run stays and
   *  offers to ask again; only a refusal sends a link to the graph. */
  runCheckFailed?: boolean; onRetryRunCheck?: () => void;
  graphControls?: ReactNode;
  explanationTrail?: string[]; onExplanationTrailChange?: (trail: string[]) => void;
  renderInput?: (id: string, member?: string | null) => ReactNode;
  onRun?: () => void; running?: boolean;
  members?: string[]; run?: ExplanationRun | null;
  /** Explicit relation roles, when the scope states them. */
  roles?: Record<string, string[]>;
  /** Why this scope cannot run (the runtime's or the gate's own words);
   *  shown wherever the Run affordance would otherwise just vanish. */
  runUnavailableReason?: string | null;
  /** The public issue about it, linked after the reason. */
  runUnavailableIssue?: string | null;
  /** The app header's slot for the view tabs: given, the tabs render
   *  there, so the header and the tabs are one row. */
  headerSlot?: HTMLElement | null;
  /** Extra marks beside the rule's citation (source-conflict badge). */
  subjectExtras?: ReactNode;
  /** The selected rule's known source conflicts, shown in Read and
   *  Relationships (the graph view's inspector carries its own). */
  conflictsPanel?: ReactNode;
  knownErrors?: KnownError[];
  /** The last run's error, shown beside Run scenario: the graph stage's
   *  copy is hidden outside Graph. */
  runError?: ReactNode;
  /** What the program gives no answer for, and why, on every view. */
  programNote?: ReactNode;
  /** What the graph as a whole leaves out, on the views that show it. */
  graphNote?: string | null;
  onOverview?: () => void;
  valueOf: (id: string) => unknown; hasRun: boolean; showRunResult?: boolean; stale: boolean;
  /** A run has cleared the last result and brought none. */
  resultCleared?: boolean;
}) {
  const [activeDependency, setActiveDependency] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // Every step — a new rule, view, or explanation drill-down — is a
  // browser history entry (workspace-trail.ts), so the browser's back and
  // forward walk exactly what the Back button walks, and both survive a
  // reload. The URL is written here and only here: a navigation that
  // rewrote the URL in place first made the entry it left point at where
  // it went.
  const storageKey = rootTarget ?? (typeof window === "undefined" ? "app" : new URLSearchParams(window.location.search).get("program") ?? "app");
  const [trail, setTrail] = useState<Trail>(EMPTY_TRAIL);
  const trailRef = useRef(trail);
  const commitTrail = (next: Trail) => {
    trailRef.current = next;
    setTrail(next);
    saveTrail(storageKey, next);
  };
  const previousLocation = useRef<TrailLocation>({ id: selectedId, view, trail: explanationTrail });
  const explanationKey = JSON.stringify(explanationTrail);
  // Only the user's own input makes a step: a move that follows a
  // click, tap or key within moments. The graph settling on load (the
  // opening pick, then a linked selection) or a run landing seconds
  // later moves the selection too; those replace the current entry
  // instead of stacking entries the user never visited.
  const lastInputAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const mark = () => { lastInputAt.current = performance.now(); };
    const kinds = ["pointerdown", "keydown", "click"] as const;
    for (const kind of kinds) window.addEventListener(kind, mark, true);
    return () => {
      for (const kind of kinds) window.removeEventListener(kind, mark, true);
    };
  }, []);
  useEffect(() => {
    const next = { id: selectedId, view, trail: explanationTrail };
    const previous = previousLocation.current;
    if (previous.id === next.id && previous.view === next.view && JSON.stringify(previous.trail) === explanationKey) return;
    previousLocation.current = next;
    const byUser = performance.now() - lastInputAt.current < 1500;
    lastInputAt.current = Number.NEGATIVE_INFINITY;
    const entry = { ...next, url: locationHref(next, window.location.href) };
    // Leaving a run the engine now refuses is a correction, not a step:
    // recording it would bounce Back straight into the refused view. A
    // step out while the check is still out is the user's own.
    const correction = previous.view === "run" && next.view === "map" && !runReady && !runChecking && !runCheckFailed && previous.id === next.id;
    if (!byUser || correction) {
      window.history.replaceState(window.history.state, "", entry.url);
      commitTrail(replaceStep(trailRef.current, entry));
      return;
    }
    window.history.pushState(window.history.state, "", entry.url);
    commitTrail(pushStep(trailRef.current, entry));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, view, explanationKey]);
  const back = () => {
    if (!trail.past.length) { onOverview?.(); return; }
    window.history.back();
  };
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setNavigatorOpen(false);
    requestAnimationFrame(() => searchButtonRef.current?.focus());
  };
  const entries = useMemo(() => new Map<string, Entry>([
    ...graph.rules.map((rule) => [rule.legalId, { ...rule, kind: rule.kind === "parameter" ? "Parameter" : "Rule" }] as const),
    ...graph.inputs.map((input) => [input.legalId, { ...input, kind: "Input" }] as const),
    ...graph.relations.map((relation) => [relation.legalId, { ...relation, kind: "Relation" }] as const),
  ]), [graph]);
  const navigationRef = useRef({ onSelect, onViewChange, onExplanationTrailChange, runReady, runChecking, runCheckFailed });
  navigationRef.current = { onSelect, onViewChange, onExplanationTrailChange, runReady, runChecking, runCheckFailed };
  useEffect(() => {
    // Arriving on an entry (load, reload, back, forward): take the
    // trail's location for it without recording a new step. An entry
    // the trail doesn't know (a fresh link) starts a fresh trail there.
    const restore = (fromStorage: boolean) => {
      const { trail: arrived, entry } = arrive(fromStorage ? loadTrail(storageKey) : trailRef.current, window.location.href);
      const params = new URLSearchParams(window.location.search);
      const selection = entry?.id ?? params.get("selection");
      const requested = entry?.view ?? params.get("view");
      // A link asking for Run lands there even while the runtime is still
      // checking the scope (Run shows the check); only a scope that cannot
      // run falls back to the graph, here or once the check refuses.
      const { runReady: ready, runChecking: checking, runCheckFailed: unanswered } = navigationRef.current;
      const mode = requested === "run" && !ready && !checking && !unanswered ? "map" : requested;
      const current = previousLocation.current;
      const target: TrailLocation = {
        id: selection && entries.has(selection) ? selection : current.id,
        view: mode === "read" || mode === "structure" || mode === "run" || mode === "map" ? mode : current.view,
        trail: entry?.trail ?? current.trail,
      };
      previousLocation.current = target;
      lastInputAt.current = Number.NEGATIVE_INFINITY;
      commitTrail(entry ? arrived : { past: [], current: { ...target, url: window.location.href }, future: [] });
      if (target.id !== current.id) navigationRef.current.onSelect(target.id);
      if (target.view !== current.view) navigationRef.current.onViewChange(target.view);
      if (JSON.stringify(target.trail) !== JSON.stringify(current.trail)) navigationRef.current.onExplanationTrailChange?.(target.trail);
    };
    restore(true);
    return listenWithinScope(() => restore(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);
  const changeView = (mode: WorkspaceView) => {
    if (mode === view) return;
    onViewChange(mode);
  };
  const { rule, dependencies, consumers } = useMemo(() => neighborhood(graph, selectedId), [graph, selectedId]);
  useEffect(() => {
    const entry = entries.get(selectedId);
    if (rootTarget && entry) rememberRule({ target: rootTarget, selection: selectedId, title: humanizeRuleName(entry.name), view: view === "run" ? "structure" : view });
  }, [rootTarget, selectedId, view, entries]);
  const label = (id: string) => humanizeRuleName(entries.get(id)?.name ?? id.split("#").pop() ?? id);
  const navigate = (id: string) => {
    if (id === selectedId || !entries.has(id)) return;
    onSelect(id);
    setNavigatorOpen(false);
  };
  const formatValue = (raw: unknown): string => {
    if (raw === undefined || raw === null) return "Not reported";
    if (typeof raw === "boolean") return raw ? "True" : "False";
    if (typeof raw === "object") return Object.entries(raw).map(([entity, result]) => `${humanizeRuleName(entity)}: ${formatValue(result)}`).join(" · ");
    return String(raw);
  };
  const value = (id: string) => {
    const raw = valueOf(id);
    // A table the run's index doesn't single out (one row per member, or
    // no recorded index) is still declared law, not a missing result.
    const table = graph.rules.find((item) => item.legalId === id)?.table;
    return (raw === undefined || raw === null) && table ? `Table · ${table.rowCount} rows` : formatValue(raw);
  };
  const results = [...entries.values()].filter((entry) => `${label(entry.legalId)} ${entry.legalId}`.toLowerCase().includes(query.toLowerCase()));
  const roots = [...new Set([...graph.terminalOutputs, ...graph.ownOutputs])].filter((id) => entries.has(id));
  const refusal = runUnavailableReason ? plainRefusal(runUnavailableReason) : null;
  const canOpenRun = runReady || ((view === "run" || hasRun || resultCleared) && (runChecking || runCheckFailed));
  const runCatalogStatus = runChecking
    ? <p className="workspace-run-checking" role="status"><LoaderCircle size={18} aria-hidden="true" />Checking whether this scope can run…</p>
    : runCheckFailed
      ? <p className="workspace-run-unanswered" role="status">The runtime could not check whether this scope can run.{onRetryRunCheck && <> <button type="button" className="status-retry" onClick={onRetryRunCheck}>Try again</button></>}</p>
      : null;
  const views = <nav className="workspace-views" aria-label="Workspace views">
      {([ ["map", "Graph", Network], ["read", "Read", BookOpen], ["structure", "Relationships", GitBranch], ["run", "Run", Play] ] as const).filter(([mode]) => mode !== "run" || canOpenRun).map(([mode, title, Icon]) =>
        <button key={mode} className="workspace-view-tab" aria-current={view === mode ? "page" : undefined} onClick={() => changeView(mode)}><Icon size={15} aria-hidden="true" />{title}</button>)}
      <div className="workspace-nav-finder" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeSearch(); } }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setNavigatorOpen(false); }}>
        {navigatorOpen ? <>
          <label className="workspace-nav-search-field"><Search size={16} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a rule…" aria-label="Search this scope" /><button type="button" aria-label="Close rule search" onClick={closeSearch}><X size={16} /></button></label>
          <section className="workspace-search-popover" aria-label="Find a rule in this scope">
            <div className="workspace-search-results">{(query ? results.map((entry) => entry.legalId) : roots).slice(0, 50).map((id) => <button key={id} aria-label={`${label(id)} ${entries.get(id)?.kind}`} onClick={() => { navigate(id); closeSearch(); }}><span>{label(id)}</span><small>{entries.get(id)?.kind}</small></button>)}</div>
            {query && <p>{results.length} matches{results.length > 50 ? " · Showing the first 50; refine your search" : ""}</p>}
          </section>
        </> : <button ref={searchButtonRef} className="workspace-nav-search" onClick={() => setNavigatorOpen(true)} aria-expanded={false}><Search size={15} /> Find a rule</button>}
      </div>
    </nav>;
  return <div className="rule-workspace">
    {headerSlot ? createPortal(views, headerSlot) : views}
    {/* A result that stays on the page keeps its note, also after a refused run. */}
    {(runReady || hasRun) && !!knownErrors?.length && <div className="workspace-known-errors">{[...new Set(knownErrors.map(({ file }) => file))].map((file) => (
      <div key={file} className="workspace-run-unavailable" role="status">
        <div>{knownErrors.filter((error) => error.file === file).map(({ text, issue, about }, i) => (
          <p key={`${file} ${issue}`}>{i === 0 && <><strong>Known error.</strong> {file !== rootTarget && <>In {humanizeCitation(file)}: </>}</>}{text} <a href={issue} target="_blank" rel="noreferrer" aria-label={about && `See the issue on GitHub about ${about}`}>See the issue on GitHub ↗</a></p>
        ))}</div>
      </div>
    ))}</div>}
    <div className="workspace-subject">
      <button className="workspace-back" disabled={!trail.past.length && !onOverview} aria-label={trail.past.at(-1)?.id === RULE_LIST ? "Back to the list of rules" : trail.past.at(-1)?.view !== undefined && trail.past.at(-1)?.view !== view ? "Back to previous view" : trail.past.length ? "Back to previous rule" : onOverview ? "Back to library" : "Back to previous rule"} title="Back" onClick={back}><ArrowLeft size={16} /></button>
      <div className="workspace-subject-text"><h1 tabIndex={-1}>{label(selectedId)}</h1>
        <div className="workspace-citation"><span>{rule?.source ? humanizeSource(rule.source) : "Source not specified"}</span>
          {truncated && <small className="workspace-partial" title="This graph is partial; more relationships may exist.">Partial graph</small>}
          {!runReady && refusal && <details className="workspace-run-unavailable" role="status"><summary><CircleAlert size={13} aria-hidden="true" />Run unavailable</summary><div className="workspace-run-unavailable-reason"><span><strong>Run unavailable.</strong> {refusal.text}{refusal.details && " You can read the rules here and see how they connect."}{runUnavailableIssue && <> <a href={runUnavailableIssue} target="_blank" rel="noreferrer">See the issue on GitHub ↗</a></>}</span>{refusal.details && <details><summary>Technical details</summary><p>{refusal.details}</p></details>}</div></details>}
          {subjectExtras}
        </div>
        {view === "run" && showRunResult && runCatalogStatus}
      </div>
      {graphControls}
    </div>
    {view !== "run" && view !== "structure" && hasRun && stale && <p className="workspace-stale" role="status">Inputs have changed since the last run. Run again to update the results.</p>}
    {view === "read" && conflictsPanel}
    {programNote}
    {graphNote && (view === "map" || view === "structure") && <p className="workspace-footnote" role="note">{graphNote}</p>}
    {view === "read" && <SourceReader key={selectedId} rule={rule} id={selectedId} consumers={consumers} />}
    {view === "structure" && <section className="workspace-structure" aria-label="Immediate dependencies">
      <div className="workspace-section-heading"><h2>Direct relationships</h2>{onRun && runReady && <div className="workspace-run-actions">{hasRun && stale && <span className="workspace-stale-inline" role="status">Inputs changed · run again to update</span>}<button className={`workspace-button${hasRun && stale && !running ? " workspace-run-needed" : ""}`} disabled={running} onClick={onRun}>{running ? "Running…" : hasRun ? "Run again" : "Run scenario"}</button></div>}</div>
      {/* Shown even once a refusal folds Run scenario away (a rollback 404
          clears run readiness): the graph stage's copy is hidden here. */}
      {onRun && runError && <p className="run-error" role="alert">{runError}</p>}
      <RelationshipDiagram activeId={activeDependency}><div className={`workspace-neighborhood ${dependencies.length ? "has-dependencies" : ""} ${consumers.length ? "has-consumers" : ""}`} key={selectedId}>
        <NeighborColumn title="Built from" ids={dependencies} entries={entries} label={label} onSelect={navigate} hasRun={hasRun} value={value} activeId={activeDependency} onHighlight={setActiveDependency} renderInput={renderInput} empty="No dependencies recorded in this scope." />
        <div className="workspace-anchor" data-relationship-anchor><span className="relationship-caption">Selected rule</span><h3>{label(selectedId)}</h3>
          {rule?.table
            ? <ParameterTableView table={rule.table} unit={rule.unit} selectedKey={hasRun && run ? recordedTableRow(graph, run, selectedId)?.key : null} stale={stale} />
            : <SelectedNodeResult name={label(selectedId)} value={valueOf(selectedId) ?? declaredParameterValue(graph, selectedId)} parameter={rule?.kind === "parameter"} hasRun={hasRun} stale={stale} running={running} entity={rule?.entity} unit={rule?.unit} />}
          {renderInput?.(selectedId)}
          {rule?.formula ? <section className="relationship-formula"><h4>How these values combine</h4><RecordedFormula formula={rule.formula} dependencies={dependencies} entries={entries} valueOf={valueOf} hasRun={hasRun} onSelect={navigate} activeId={activeDependency} onHighlight={setActiveDependency} /></section> : !rule?.table && <p className="relationship-caption">No formula is available for this item.</p>}
          <button onClick={() => changeView("read")}>Read this rule <ArrowRight size={14} /></button></div>
        <NeighborColumn title="Used by" ids={consumers.map((item) => item.legalId)} entries={entries} label={label} onSelect={navigate} hasRun={hasRun} value={value} activeId={activeDependency} onHighlight={setActiveDependency} empty="No consumers recorded in this scope." />
      </div></RelationshipDiagram>
      {conflictsPanel}
      <NodeMetadata key={selectedId} id={selectedId} entry={rule ?? graph.inputs.find(item => item.legalId === selectedId) ?? graph.relations.find(item => item.legalId === selectedId) ?? {}} />
      <MemberCountBreakdown graph={graph} selectedId={selectedId} members={members} run={run} stale={stale} renderInput={renderInput} valueOf={valueOf} onSelect={navigate} roles={roles} />
      {truncated && <p className="workspace-footnote">This graph is partial; additional relationships may exist.</p>}
    </section>}
    {view === "run" && <section className="workspace-run" aria-label="Scenario workspace">
      <div className="workspace-section-heading"><h2>Scenario</h2></div>
      {runReady ? scenario : !showRunResult && (runCatalogStatus ?? <p role="status">{refusal?.text ?? CANT_CALCULATE} You can still read and explore its rules.</p>)}
    </section>}
  </div>;
}

function SelectedNodeResult({ name, value, hasRun, stale, running, entity, unit, parameter }: {
  name: string; value: unknown; parameter?: boolean; hasRun: boolean; stale: boolean; running?: boolean; entity?: string | null; unit?: string | null;
}) {
  if (!hasRun && !running && !(parameter && value !== undefined && value !== null)) return null;
  const format = (raw: unknown): string => raw === null || raw === undefined ? "Not reported" : typeof raw === "boolean" ? raw ? "True" : "False" : String(raw);
  const instances = value !== null && typeof value === "object" ? Object.entries(value) : null;
  return <section className="relationship-result" aria-label={`Result for ${name}`} aria-live="polite">
    <div className="relationship-result-heading"><span>{parameter ? "Parameter value" : stale ? "Previous result" : "Result"}</span>{entity && <small>{humanizeRuleName(entity.replace(/([a-z])([A-Z])/g, "$1 $2"))}</small>}</div>
    {running ? <p className="relationship-result-status">Calculating…</p> : instances ? <dl className="relationship-result-instances">{instances.map(([id, result]) => <div key={id}><dt>{humanizeRuleName(id)}</dt><dd>{format(result)}{unit && ` ${unit}`}</dd></div>)}</dl> : <strong className={`relationship-result-value ${value === undefined || value === null ? "is-missing" : ""}`}>{format(value)}{unit && value !== undefined && value !== null && <small>{unit}</small>}</strong>}
  </section>;
}

function NeighborColumn({ title, ids, entries, label, onSelect, hasRun, value, empty, activeId, onHighlight, renderInput }: {
  title: string; ids: string[]; entries: Map<string, Entry>; label: (id: string) => string; onSelect: (id: string) => void; hasRun: boolean; value: (id: string) => string; empty: string; activeId: string | null; onHighlight: (id: string | null) => void; renderInput?: (id: string) => ReactNode;
}) {
  const [limit, setLimit] = useState(6);
  return <div className="workspace-neighbors" data-relationship-side={title === "Built from" ? "left" : "right"}><h3>{title}</h3>{ids.slice(0, limit).map((id) => <Fragment key={id}><button data-neighbor-id={id} className={activeId === id ? "is-highlighted" : undefined} onMouseEnter={() => onHighlight(id)} onMouseLeave={() => onHighlight(null)} onFocus={() => onHighlight(id)} onBlur={() => onHighlight(null)} aria-label={`${entries.get(id)?.kind ?? "Outside loaded scope"} ${label(id)}${hasRun ? ` ${value(id)}` : ""}`} disabled={!entries.has(id)} onClick={() => onSelect(id)}><small>{entries.get(id)?.kind ?? "Outside loaded scope"}{entries.get(id)?.dtype ? ` · ${entries.get(id)?.dtype}` : ""}</small><span>{label(id)}</span>{hasRun && <strong>{value(id)}</strong>}<ArrowRight size={14} aria-hidden="true" /></button>{renderInput?.(id)}</Fragment>)}{!ids.length && <p>{empty}</p>}{ids.length > limit && <button className="workspace-more" onClick={() => setLimit((current) => current + 12)}>Show {Math.min(12, ids.length - limit)} more · {ids.length - limit} hidden</button>}</div>;
}

function RelationshipDiagram({ children, activeId }: { children: ReactNode; activeId: string | null }) {
  const container = useRef<HTMLDivElement>(null);
  const markerId = useId();
  const [paths, setPaths] = useState<{ id: string; d: string }[]>([]);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => {
      const bounds = el.getBoundingClientRect();
      const anchor = el.querySelector("[data-relationship-anchor]")?.getBoundingClientRect();
      if (!anchor) return;
      const cy = anchor.top + anchor.height / 2 - bounds.top;
      setPaths([...el.querySelectorAll<HTMLElement>("[data-neighbor-id]")].map((row) => {
        const r = row.getBoundingClientRect();
        const left = row.closest("[data-relationship-side]")?.getAttribute("data-relationship-side") === "left";
        const startX = (left ? r.right : anchor.right) - bounds.left;
        const endX = (left ? anchor.left : r.left) - bounds.left;
        const startY = left ? r.top + r.height / 2 - bounds.top : cy;
        const endY = left ? cy : r.top + r.height / 2 - bounds.top;
        const mid = (startX + endX) / 2;
        return { id: row.dataset.neighborId!, d: `M ${startX} ${startY} H ${mid} V ${endY} H ${endX}` };
      }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children]);
  return <div className="relationship-diagram" ref={container}><svg className="relationship-wires" aria-hidden="true"><defs><marker id={markerId} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L8 4 L0 8" fill="currentColor" /></marker></defs>{paths.map((path, index) => <path key={`${path.id}-${index}`} d={path.d} className={activeId === path.id ? "is-highlighted" : undefined} markerEnd={`url(#${markerId})`} />)}</svg>{children}</div>;
}

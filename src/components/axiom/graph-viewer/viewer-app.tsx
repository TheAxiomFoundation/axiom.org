"use client";
import { isCalendarDay, type Facts, type FactValue } from "@/lib/axiom/runtime/facts";
import { DateAnswer } from "./date-answer";
import type { KnownError } from "@/lib/axiom/runtime/known-errors";
import { NodeMetadata } from "./node-metadata";

import { HouseholdComposer, type InputFocus } from "./household-composer";
import { inputsFeeding } from "./feeding-inputs";
import { ConventionNote, RelationRoles } from "./relation-roles";
import { RelationTuples } from "./relation-tuples";
import { flattenRoles, instanceKindsOf, kindStem, MAX_KIND_INSTANCES, reconcileRoles, rolesForRun, type InstanceAnswers, type RelationDecl, type RoleMembership } from "@/lib/axiom/runtime/relation-roles";
import { missingAtRunPeriod, monthInWords, parseRunPeriod, runPeriodCoverageRule, RUNTIME_DEFAULT_MONTH } from "@/lib/axiom/runtime/run-period";
import { ResultExplanation, hasReportableValue, cardValue, EvidenceConflict, inputAwareEvidence, recordedEvidence, recordedTableRow } from "./result-explanation";
import { ParameterTableView } from "./parameter-table";
import { GraphLoading } from "./graph-loading";
import { RuleChoice } from "./rule-choice";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  InputEditContext,
  InteractiveRuleGraph,
  initialCollapse,
  type IrgNodeData,
} from "./InteractiveRuleGraph";

import {
  axiomAppUrlForCitation,
  fileLegalIdOf,
  humanizeCitation,
  humanizeRuleName,
  humanizeSource,
  readableLawTarget,
} from "./citations";
import { InspectorMiniGraph } from "./inspector-mini-graph";
import "./styles.css";
import "./graph-styles.css";
import "./plane.css";
import "./workspace.css";
import { RuleWorkspace, type WorkspaceView } from "./rule-workspace";
import { CorpusLibrary } from "./corpus-library";
import { rememberRunCapability, type RecentRule } from "./library-state";
import {
  countriesFromPrograms,
  PREFERRED_DEFAULT_PROGRAM_KEY,
  countryLabel,
  countryOf,
  defaultOutputsForProgram,
  displayNameForProgram,
  fetchAllPrograms,
  fetchComposedGraph,
  fetchRootCatalog,
  fetchRootInputs,
  fetchInputMeta,
  resultsStopBeforeBenefit,
  stopsBeforeBenefit,
  fetchProgramGraph,
  programKey,
  programRefFromSummary,
  toLoadFailure,
  type LoadFailure,
  type InputMeta as RuntimeInputMeta,
  type RootInputSlot,
} from "./api";
import { LoadFailureNotice } from "./load-failure";
import type { Country, DashboardSpec, LegalId, ParameterRule, ProgramGraph, ProgramRef, ProgramSummary, RuleNode, TraceNode } from "./types";
import {
  addressedNode,
  composeRootOutput,
  filterStandaloneRules,
  focusedComposeRule,
  leadRuleFor,
  tiedRootOutputs,
} from "./compose-filter";
import { loadTrail, pickStep, saveTrail } from "./workspace-trail";
import { ABOUT_ENTRIES, ANSWER_CONTRADICTS, buildRunRequestBody, classifyRunRefusal, mergeRunBatches, missingInputMessage, otherMonthMessage, PROGRAM_CHANGED, PROGRAM_NEEDS_MORE, scenarioKey, stoppedAtOneRule, stoppedAtZeroMessage, TOO_MANY_ANSWERS, traceRootIds, TRACE_BATCH_SIZE, UNANSWERED_FACTS, unansweredPlaceholderMessage, type RunPayload } from "./run-request";
import { entryHelp } from "@/lib/axiom/runtime/entries";
import { PLACEHOLDER_INPUTS } from "@/lib/axiom/runtime/placeholder-inputs";
import { contradictsItself } from "@/lib/axiom/runtime/withheld";
import { WithheldNotes } from "@/components/axiom/withheld-notes";
import { trackAxiomEvent } from "@/lib/analytics";
import {
  DEFAULT_LAUNCHER_MODE,
  type LauncherMode,
} from "./launcher-mode";
import { loadCorpusModules } from "@/lib/axiom/corpus-live";
import type { CorpusModule } from "@/lib/axiom/corpus-field";

/** Why a run waits: the Month field holds part of a month. */
const RUN_PERIOD_INCOMPLETE = "Type a whole month as YYYY-MM in the Month field to run.";

/** The errors that void a whole answer. The visitor can reload the program. */
const VOID_ANSWERS: ReadonlySet<string> = new Set([PROGRAM_CHANGED, PROGRAM_NEEDS_MORE, ANSWER_CONTRADICTS]);

type ViewerProps = {
  /** The landing field mounts the viewer in place over the zoomed
   *  field — its Back-to-overview replays the host's own history
   *  journey instead of navigating. Omitted on standalone routes. */
  onBackToOverview?: () => void;
};

export function GraphViewerApp(props: ViewerProps = {}) {
  // A different scope starts like a fresh link. Unmounting the old viewer
  // also retires its pending reads, answers and results.
  const [visit, setVisit] = useState(0);
  const reopen = useCallback(() => setVisit((previous) => previous + 1), []);
  return <ViewerScope key={visit} {...props} fromHistory={visit > 0} reopen={reopen} />;
}

function ViewerScope({ onBackToOverview, fromHistory, reopen }: ViewerProps & {
  fromHistory: boolean;
  reopen: () => void;
}) {
  const restoring = useRef(fromHistory);
  const openedAt = useRef(window.location.pathname);
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("map");
  const [graphMounted, setGraphMounted] = useState(false);
  useEffect(() => { if (workspaceView === "map") setGraphMounted(true); }, [workspaceView]);
  const [allPrograms, setAllPrograms] = useState<ProgramSummary[]>([]);
  // The launcher's corpus: every subtree the mirror serves (live,
  // with the committed snapshot as ballast) — the picker searches
  // this; there is no program registry on that screen.
  const [corpusModules, setCorpusModules] = useState<CorpusModule[] | null>(
    null,
  );
  // Every new visit starts on the map; switching views stays local to this visit.
  const [launcherMode, setLauncherMode] = useState<LauncherMode>(() =>
    DEFAULT_LAUNCHER_MODE,
  );
  const pickLauncherMode = (mode: LauncherMode) => {
    setLauncherMode(mode);
  };
  const [country, setCountry] = useState<Country>(() => initialCountry());
  const [program, setProgram] = useState<ProgramRef | null>(null);
  const [graph, setGraph] = useState<ProgramGraph | null>(null);
  const [selectedOutputs, setSelectedOutputs] = useState<LegalId[]>([]);
  const surveyRef = useRef(false);
  const [error, setError] = useState<LoadFailure | null>(null);
  // Retries made since the last successful load; paces the Retry button.
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [programsLoading, setProgramsLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [outputSearch, setOutputSearch] = useState("");
  // ── The Plane: scenario → run → execution overlay ──
  // Only the visitor's answers, keyed by the input's bare name.
  const [scenario, setScenario] = useState<Facts>({});
  // Additional household members (person_2, …) for Person-entity
  // answers. The flat scenario IS person_1 — the inspector, samples,
  // and canvas flows keep writing it untouched; each extra member
  // carries its own Person-level answers and rides the compose
  // request as `people`.
  const [extraMembers, setExtraMembers] = useState<string[]>([]);
  const [memberScenario, setMemberScenario] = useState<Record<string, Facts>>({});
  // Relation roles, keyed by the declaring rule's legal id: who belongs
  // to each Person–unit relation the composed scope declares. Kept across
  // roots (the §151 relations recur under §32, §63(c), §25B); only the
  // current closure's relations ever travel.
  const [relationRoles, setRelationRoles] = useState<RoleMembership>({});
  // Per-request instances (payments, …) by entity kind, in scenario order:
  // `{ Payment: ["payment_1", "payment_2"] }`. Each key's answers live in
  // memberScenario beside the people's; a run sends only the kinds the
  // current scope allocates (household.instances, axiom-api#268).
  const [instanceItems, setInstanceItems] = useState<Record<string, string[]>>({});
  // The current root's relation catalog: "explicit" scopes must state
  // roles; "convention" scopes bind everyone to their one relation.
  const [rootRelations, setRootRelations] = useState<{
    relations: RelationDecl[];
    mode: "explicit" | "convention";
  }>({ relations: [], mode: "convention" });
  // The per-request kinds the current scope allocates, and the scenario's
  // instances of each (only those kinds travel in a run).
  const scopeInstanceKinds = useMemo(
    () => (rootRelations.mode === "explicit" ? instanceKindsOf(rootRelations.relations) : []),
    [rootRelations],
  );
  const scopeInstanceKeys = useMemo(
    () => Object.fromEntries(scopeInstanceKinds.map((kind) => [kind, instanceItems[kind] ?? []])) as Record<string, string[]>,
    [scopeInstanceKinds, instanceItems],
  );
  const [running, setRunning] = useState(false);
  const [lastRunError, setRunError] = useState<string | null>(null);
  // The run that a line belongs to, and the entries it went by.
  const [raised, setRaised] = useState({ run: 0, entries: "" });
  // Post-run edits mark the sheet stale until the NEXT explicit run
  // (edits never fire the engine by themselves).
  const [resultsStale, setResultsStale] = useState(false);
  const ranScenarioKey = useRef<string | null>(null);
  // A run has cleared the last result and brought none, or none yet. The way
  // to run again stays where that result was.
  const [resultCleared, setResultCleared] = useState(false);
  // Once the visitor has reloaded a changed program, this visit reads it past
  // every kept copy.
  const readAnew = useRef(false);
  // The month a composed run computes ("YYYY-MM"), from `period=` in the
  // URL or the run panel's month field. Null leaves the runtime's own
  // default month, which predates rules that take effect later.
  const [runPeriod, setRunPeriod] = useState<string | null>(() => parseRunPeriod(initialParam("period")));
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (restoring.current && parseRunPeriod(url.searchParams.get("period")) === runPeriod) return;
    if (url.searchParams.get("period") === runPeriod) return;
    if (runPeriod) url.searchParams.set("period", runPeriod);
    else url.searchParams.delete("period");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [runPeriod]);
  // The month field's own text. A browser that renders type="month" as a
  // plain text box passes each keystroke ("2027-0") through onChange; only
  // a whole month (or a blank field) becomes the run's month, and the text
  // follows the run's month only when that changes from elsewhere.
  const [runPeriodText, setRunPeriodText] = useState<string>(() => parseRunPeriod(initialParam("period")) ?? "");
  useEffect(() => {
    setRunPeriodText((text) => (parseRunPeriod(text) === runPeriod ? text : (runPeriod ?? "")));
  }, [runPeriod]);
  // Chromium's month picker reports a partly filled field as value "" with
  // validity.badInput: an unfinished entry, not a clear.
  const [runPeriodPartial, setRunPeriodPartial] = useState(false);
  const runPeriodTextIncomplete = runPeriodPartial || (runPeriodText.trim() !== "" && parseRunPeriod(runPeriodText) === null);
  const readRunPeriodField = (field: HTMLInputElement) => {
    const text = field.value;
    const partial = field.validity?.badInput === true;
    setRunPeriodText(text);
    setRunPeriodPartial(partial);
    const month = parseRunPeriod(text);
    if (!partial && (month || text.trim() === "")) setRunPeriod(month);
  };
  // A picker that mounts again (after a tab switch) has lost its partial
  // segments: the stale flag would mark the blank field invalid and hold
  // Run. The field shows the run's month again instead. While the field is
  // away the flag stands, so Relationships still waits for a whole month.
  const runPeriodNow = useRef({ period: runPeriod, partial: runPeriodPartial });
  runPeriodNow.current = { period: runPeriod, partial: runPeriodPartial };
  const runPeriodFieldRef = useCallback((field: HTMLInputElement | null) => {
    if (!field || !runPeriodNow.current.partial) return;
    setRunPeriodPartial(false);
    setRunPeriodText(runPeriodNow.current.period ?? "");
  }, []);
  // The guard's message clears once the field holds a whole month or none.
  useEffect(() => {
    if (!runPeriodTextIncomplete) setRunError((current) => (current === RUN_PERIOD_INCOMPLETE ? null : current));
  }, [runPeriodTextIncomplete]);
  const [inspected, setInspected] = useState<IrgNodeData | null>(null);
  // The run the open card was picked on: the value it carries is that run's.
  const [inspectedRun, setInspectedRun] = useState<unknown>(null);
  // The inspector shares the exec panel's scroll with the results
  // section — bring it into view when a node is picked, or its card
  // opens below the fold.
  const execPanelRef = useRef<HTMLElement | null>(null);
  const inspectorSectionRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!inspected) {
      // Closing the node card leaves just the results — read them
      // from the top, not from wherever the card had scrolled to.
      execPanelRef.current?.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    // Instant, not the page's smooth scroll-behavior — the canvas
    // fly-to runs at the same moment and cancels an animated scroll
    // midway.
    inspectorSectionRef.current?.scrollIntoView({
      block: "nearest",
      behavior: "instant",
    });
  }, [inspected]);
  // The rule lens: "how does this rule work?" — a trail of focused
  // rules over the map. Entering saves the map's output selection;
  // the trail's crumbs step back; leaving restores the map exactly.
  const [lensTrail, setLensTrail] = useState<string[]>([]);
  // The fold state is shared by the canvas and the navigator tree.
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const foldedInitialized = useRef<string | null>(null);
  const [flyTarget, setFlyTarget] = useState<{
    legalId: string;
    nonce: number;
    immediate?: boolean;
    readable?: boolean;
  } | null>(null);
  // immediate: the canvas layout is at rest (a plain card click) — no
  // relayout is coming, so the flight starts without the settle hold.
  // soft: a relayout IS coming, but it's a small unfold — glide
  // through its commit instead of hard-cutting.
  const flyTo = (legalId: string, immediate = false, soft = false, readable = false) =>
    setFlyTarget((current) => ({
      legalId,
      nonce: (current?.nonce ?? 0) + 1,
      immediate,
      soft,
      readable,
    }));
  const savedSelection = useRef<{
    outputs: LegalId[];
    folded: Set<string>;
  } | null>(null);
  // A restored view must come back exactly as it was — the dissect
  // effect consumes this instead of re-collapsing the restored graph.
  const restoreFoldedRef = useRef<Set<string> | null>(null);
  const openLens = (legalId: string) => {
    // Isolation keeps the right sidebar: the inspector shows the
    // isolated rule (and carries the trail + Used-by navigation).
    inspectRule(legalId);
    setLensTrail((trail) => {
      if (trail.length === 0)
        savedSelection.current = {
          outputs: selectedOutputs,
          folded: new Set(folded),
        };
      if (trail[trail.length - 1] === legalId) return trail;
      return [...trail, legalId];
    });
    setSelectedOutputs([legalId]);
  };
  const jumpLens = (index: number) => {
    // Side effects OUTSIDE the updater — React may invoke updaters
    // twice (StrictMode), and nested setState there inverts ordering.
    const next = lensTrail.slice(0, index + 1);
    const target = next[next.length - 1];
    setLensTrail(next);
    setSelectedOutputs([target]);
    inspectRule(target);
  };
  // The relationship diagram selects an already expanded graph node. Do
  // not mutate folds here: that rebuilds the canvas during the camera flight.
  const flyFromIndex = (legalId: string) => {
    flyTo(legalId, true);
    if (walkInputById.has(legalId)) inspectInput(legalId);
    else inspectRule(legalId);
  };
  const inspectRule = (legalId: string) => {
    const rule = walkRuleById.get(legalId);
    if (!rule) return;
    trackNodeOpened("ruleRef");
    setInspected({
      kind: "ruleRef",
      label: rule.name,
      legalId,
      canExpand: false,
      isParameter: rule.kind === "parameter",
      isOutput: selectedSet.has(legalId),
      verdictCls: "",
      value: "",
      isExpanded: false,
      showValues: false,
      meta: {
        kindLine: `${rule.kind === "parameter" ? "Parameter" : "Step"}${
          rule.dtype ? ` · ${rule.dtype}` : ""
        }`,
        legalId,
      },
    });
  };
  const inspectNode = (id: string) => {
    if (walkRuleById.has(id)) inspectRule(id);
    else if (walkInputById.has(id)) inspectInput(id);
    else setInspected({ kind: "ruleRef", label: graph?.relations.find((item) => item.legalId === id)?.name ?? id, legalId: id, canExpand: false, isParameter: false, isOutput: false, verdictCls: "", value: "", isExpanded: false, showValues: false, meta: { kindLine: "Relation", legalId: id } });
  };
  const closeLens = () => {
    setLensTrail([]);
    if (savedSelection.current) {
      setSelectedOutputs(savedSelection.current.outputs);
      restoreFoldedRef.current = savedSelection.current.folded;
      setFolded(savedSelection.current.folded);
    }
    savedSelection.current = null;
    // "Back to the map" should show the map — reframe the restored graph.
    setFlyTarget((current) => ({
      legalId: "*",
      nonce: (current?.nonce ?? 0) + 1,
    }));
  };
  // Clicking makes this node the root of the visible dependency graph.
  const focusNode = (data: IrgNodeData) => {
    // The workspace records the step (URL + history) as the selection lands.
    setInspected(data);
    setInspectedRun(runResult);
    trackNodeOpened(data.kind);
    // The graph coordinates selection layout and camera as one transition.
  };
  const lensFocusId = lensTrail[lensTrail.length - 1] ?? null;
  // The sidebar is isolation's home — a pane click may clear the
  // card, but while isolated it comes straight back on the focus.
  useEffect(() => {
    if (lensFocusId && !inspected) inspectRule(lensFocusId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lensFocusId, inspected]);
  const [editingRunInputs, setEditingRunInputs] = useState(false);
  const [explanationTrail, setExplanationTrail] = useState<string[]>([]);
  const [runResult, setRunResult] = useState<(RunPayload & {
    /** Inputs without a default that rules this run left out read. */
    missingInputs?: string[];
    submittedFacts?: Record<string, unknown>;
    submittedInstances?: InstanceAnswers;
    submittedPersonIds?: Record<string, string>;
    /** The relation roles this run used, so a stale result is explained by
     *  the roles that produced it, not the ones being edited. */
    submittedRoles?: RoleMembership;
  }) | null>(null);
  // A fresh run leads with its results — snap the shared panel back to
  // the top even when a node card was open below.
  useEffect(() => {
    if (!runResult) return;
    execPanelRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [runResult]);
  // Deep-link params, consumed once: ?program=us-co/co-snap selects a
  // program as soon as the registry loads; ?focus=us:statutes/7/2017
  // pre-selects the rules whose fileLegalId sits at or under that
  // prefix, so an external link (e.g. an Axiom app section page) lands
  // on the subgraph for the provision the reader came from.
  const [requestedProgramKey, setRequestedProgramKey] = useState<
    string | null
  >(() => initialParam("program"));
  const pendingFocusRef = useRef<string | null>(initialParam("focus"));
  // A composed deep link's ?focus=<rule> names the opening card. The
  // compose load sets it and the opening flight consumes it once —
  // the summit is the graph's largest root regardless of selection,
  // so the flight has to be told.
  const openingRuleRef = useRef<string | null>(null);
  // The entry launcher: a cold arrival (no deep link) opens with
  // "what law do you want to run?" instead of a bare canvas. Picking
  // a program dissolves the launcher into the graph.
  const [launcherStep, setLauncherStep] = useState<"program" | "intent">(
    "program",
  );
  const [intentSearch, setIntentSearch] = useState("");
  const [intentSearchOpen, setIntentSearchOpen] = useState(false);
  // Which kind of piece: a computed rule (output path) or a raw
  // input (question path).
  const [intentKind, setIntentKind] = useState<"output" | "input">("input");
  const [intentInput, setIntentInput] = useState<{
    legalId: string;
    name: string;
  } | null>(null);
  const [scenarioGlow, setScenarioGlow] = useState(false);
  const [outputsOpen, setOutputsOpen] = useState(false);
  const [runPanelOpen, setRunPanelOpen] = useState(false);
  const [runBrowseSearch, setRunBrowseSearch] = useState("");
  // True for a beat after a run lands — drives the one-shot edge
  // flow sweep, after which the execution layer holds still.
  const [planeFresh, setPlaneFresh] = useState(false);
  const [selectedLevers, setSelectedLevers] = useState<string[] | null>(null);
  // The runtime's input registry: every settable input, its dtype
  // and default — the single source of truth for answer controls.
  // `options` and labels come from explicit enum metadata.
  const [inputSource, setInputSource] = useState<InputMeta | RootInputSource>({ dtypes: {}, defaults: {} });
  const [catalogInputSlots, setCatalogInputSlots] = useState<{ focus: string; slots: RootInputSlot[]; knownErrors?: KnownError[] } | null>(null);
  // Whose graph is on screen: a package key, `compose:<focus>`, or null.
  const shownGraph = useRef<string | null>(null);
  // A composed scope's catalog reads: the slots that wrote its defaults,
  // and the latest readiness read's inputs, which can only withdraw them.
  const rootReads = useRef<RootReads | null>(null);
  // Bumped by Retry buttons — re-fires the program load effect after
  // a transient graph/registry failure.
  const [reloadNonce, setReloadNonce] = useState(0);
  // Re-reads the root catalog alone (not the graph) when the server's
  // relation set has moved under a roles run.
  const [catalogNonce, setCatalogNonce] = useState(0);
  // Bumped by the load-failure Retry: re-reads the composed graph. Kept
  // apart from reloadNonce, which "Retry loading inputs" also bumps while a
  // graph is on screen.
  const [composeReloadNonce, setComposeReloadNonce] = useState(0);
  // The corrective run error a catalog re-read answers (a relation set that
  // moved), so a re-read that finds Run unavailable clears only that one.
  const correctiveRunErrorRef = useRef<string | null>(null);

  // The results sheet's quick-adjust strip pages through answered
  // inputs — a dozen answers must not balloon the sheet.
  const [adjustPage, setAdjustPage] = useState(0);
  // The law popup: the provision page at the node's level, embedded
  // read-only — the Plane is the only surface that navigates.
  const [lawPopup, setLawPopup] = useState<string | null>(null);
  // Anything that moves or resizes a tour-spotlit target asks an
  // active tour to re-resolve and refit its anchor (no-op without
  // one): overlays opening AND closing over their own triggers, the
  // launcher's controls growing through Field/List and scope flips,
  // and the inspector's mini-graph reshaping as neighbors are
  // clicked (its size tracks the dependency count).
  useEffect(() => {
    window.dispatchEvent(new Event("axiom:tour-rehighlight"));
  }, [lawPopup, launcherMode, inspected]);
  // Opening the run sheet is engaging, not touring — the sheet is
  // dense, interactive, and a tour card floating over it would cover
  // its own Run button. End any active tour.
  useEffect(() => {
    if (runPanelOpen) window.dispatchEvent(new Event("axiom:tour-end"));
  }, [runPanelOpen]);
  const graphJustLoaded = useRef(false);
  const surveyPendingRef = useRef(false);
  const pendingOpeningRef = useRef<string | null>(null);
  const [readyGraphKey, setReadyGraphKey] = useState<string | null>(null);
  // The scenario runner belongs to the "Run a scenario" journey only —
  // survey and rule journeys keep a quieter sidebar.
  const [scenarioMode, setScenarioMode] = useState(false);
  const [scenarioSetupOpen, setScenarioSetupOpen] = useState(false);
  const [launcher, setLauncher] = useState<"open" | "leaving" | "closed">(
    () =>
      typeof window !== "undefined" &&
      !new URL(window.location.href).searchParams.get("program") &&
      !new URL(window.location.href).searchParams.get("focus") &&
      !new URL(window.location.href).searchParams.get("compose")
        ? "open"
        : "closed",
  );
  // MUST mirror the state's initial value: a ?program= deep link
  // starts with the launcher closed, and the summit flight checks
  // this ref — a stale "open" here parks the opening flight behind a
  // launcher that will never dismiss.
  const launcherRef = useRef<"open" | "leaving" | "closed">(launcher);
  const dismissLauncher = () => {
    setLauncher("leaving");
    launcherRef.current = "leaving";
    window.setTimeout(() => {
      setLauncher("closed");
      launcherRef.current = "closed";
      // The opening flight waited for the fade — fire it now unless a
      // journey has claimed the camera in the meantime.
      const pending = pendingOpeningRef.current;
      if (pending) {
        pendingOpeningRef.current = null;
        flyTo(pending);
        inspectRule(pending);
      }
    }, 420);
  };
  const reopenJourney = () => {
    setLauncherStep(effectiveProgram ? "intent" : "program");
    setScenarioSetupOpen(false);
    setIntentSearch("");
    setIntentSearchOpen(false);
    setIntentKind("input");
    setIntentInput(null);
    setLauncher("open");
    launcherRef.current = "open";
  };
  const applySurvey = () => {
    pendingOpeningRef.current = null;
    surveyRef.current = true;

    setSelectedOutputs(
      outputRules
        .filter((rule) => !mainlandIds || mainlandIds.has(rule.legalId))
        .map((rule) => rule.legalId),
    );
    setFolded((current) => (current.size === 0 ? current : new Set()));
    const summit = summitOutput ?? relevantOutputRules[0]?.legalId ?? null;
    setFlyTarget((current) => ({
      legalId: summit ?? "*",
      nonce: (current?.nonce ?? 0) + 1,
    }));
    // Arriving at the summit, its story opens with it.
    if (summit) inspectRule(summit);
  };
  const beginSurvey = () => {
    dismissLauncher();
    setScenarioMode(false);
    // The whole law, literally: every result selected, everything
    // unfolded, camera on the summit. If the graph is still loading,
    // the survey applies the moment it lands — one intent, no interim
    // flight. Otherwise the heavy unfold waits for the launcher fade
    // so its one-time layout stall hits a still screen.
    if (outputRules.length === 0) {
      surveyPendingRef.current = true;
      return;
    }
    applySurvey();
  };
  const beginScenario = () => {
    dismissLauncher();
    setScenarioMode(true);
    setScenarioGlow(true);
    window.setTimeout(() => setScenarioGlow(false), 2600);
  };
  const beginRuleLens = (legalId: string) => {
    dismissLauncher();
    isolateAt(legalId);
  };
  const walkRuleById = useMemo(
    () => new Map((graph?.rules ?? []).map((rule) => [rule.legalId, rule])),
    [graph],
  );
  const walkInputById = useMemo(
    () => new Map((graph?.inputs ?? []).map((input) => [input.legalId, input])),
    [graph],
  );
  // How much law rolls up into a rule: the size of its dependency
  // closure — the measure that picks the headline of a run, the same
  // one composeRootOutput uses to pick the summit of the graph.
  const closureSizeOf = useMemo(
    () => (legalId: string) => {
      const seen = new Set<string>();
      const stack = [legalId];
      while (stack.length > 0) {
        const current = stack.pop()!;
        if (seen.has(current)) continue;
        seen.add(current);
        const rule = walkRuleById.get(current);
        if (rule) stack.push(...rule.ruleDeps);
      }
      return seen.size;
    },
    [walkRuleById],
  );
  // The summit: the terminal result with the deepest dependency
  // closure — the box the whole law rolls up into (Allotment,
  // Benefit). The easiest handhold for a first look. It is the same
  // pick that leads a composed selection — the canvas scopes to
  // selectedOutputs[0] while the header names the summit, so two
  // rankings would draw one rule under another's title.
  const summitOutput = useMemo(
    () =>
      graph && graph.terminalOutputs.length > 0
        ? composeRootOutput(graph)
        : null,
    [graph],
  );
  const consumersOf = (legalId: string) =>
    (graph?.rules ?? []).filter(
      (rule) =>
        rule.ruleDeps.includes(legalId) || rule.inputDeps.includes(legalId),
    );
  // The inspector re-renders often; scanning 1,700 rules for consumers
  // on every paint is real money — memoize per inspected node.
  const inspectedLegalId =
    inspected && "legalId" in inspected && inspected.legalId
      ? inspected.legalId
      : null;
  // ?compose=us:regulations/47-cfr/54/403[#rule] renders a graph composed
  // on demand from the encodings mirror — for law that is encoded but not
  // yet inside any compiled program package. Choosing a program or
  // country exits compose mode back to the package registry.
  const [composeFocus, setComposeFocus] = useState<string | null>(() =>
    initialParam("compose"),
  );
  // The workspace URL also records automatic selections. Keep the explicit
  // choices on the history entry so going back can distinguish the two.
  const [entrySelections, setEntrySelections] = useState<LegalId[]>(() =>
    fromHistory ? window.history.state?.axiomEntrySelections ?? linkEntrySelections() : linkEntrySelections(),
  );
  // Among tied rules the summit is only the first one listed, so a tied
  // file has no default rule: the rule on screen is the last one opened,
  // its card open or closed. An input's or a parameter's card doesn't
  // replace it. Every other view rests on its summit.
  const tiedIds = useMemo(() => composeFocus && graph ? tiedRootOutputs(graph) : [], [composeFocus, graph]);
  const rulesTie = tiedIds.length > 1;
  const [lastRuleId, setLastRuleId] = useState<LegalId | null>(null);
  if (inspectedLegalId && inspectedLegalId !== lastRuleId &&
    (walkRuleById.get(inspectedLegalId)?.kind === "derived" || tiedIds.includes(inspectedLegalId))) setLastRuleId(inspectedLegalId);
  const onScreenId = inspectedLegalId ?? (rulesTie ? lastRuleId : null);
  // The rule results, relationships and the camera lead with. A tied file
  // has none until the reader opens something.
  const leadRuleId = rulesTie ? lastRuleId : summitOutput;
  // Relations the lead rule's dependency closure reads: compose links a
  // relation reference as a rule dependency on its declaring node.
  const leadRelations = useMemo(() => {
    const found = new Set<string>();
    if (!leadRuleId) return found;
    const seen = new Set<string>();
    const stack = [leadRuleId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      const rule = walkRuleById.get(current);
      if (!rule) continue;
      if (rule.kind === "relation") found.add(current);
      stack.push(...rule.ruleDeps, ...(rule.relationDeps ?? []));
    }
    return found;
  }, [leadRuleId, walkRuleById]);
  // The rule the workspace shows: its heading, and the rule the Run form
  // and the Run view's result lead with.
  const workspaceSelectedId =
    graph && graph.rules.length > 0
      ? onScreenId || summitOutput || graph.terminalOutputs[0] || graph.rules[0]!.legalId
      : null;
  const inspectedConsumers = useMemo(
    () => (inspectedLegalId ? consumersOf(inspectedLegalId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inspectedLegalId, graph],
  );
  // "Isolate" — the lens IS isolation: the canvas scopes to the rule,
  // dissected to its immediate structure; expand pills grow it down.
  const isolateAt = (legalId: string) => {
    pendingOpeningRef.current = null;
    setScenarioMode(false);
    openLens(legalId);
    flyTo(legalId);
  };
  // Selecting a node further upstream while isolated EXPANDS the
  // canvas: the new root's tree contains the current view, branches
  // already open stay open, and only the new territory arrives
  // folded. Navigation is selection — no modes, no arrows.
  const expandLensTo = (legalId: string) => {
    if (!graph) return;
    const nextTraces = buildStructureTraces(graph, [legalId]);
    const folds = new Set<string>();
    for (const id of initialCollapse(nextTraces, "always")) {
      if (!inScopeIds.has(id)) folds.add(id);
    }
    for (const id of folded) folds.add(id);
    restoreFoldedRef.current = folds;
    setLensTrail((trail) => {
      if (trail.length === 0)
        savedSelection.current = {
          outputs: selectedOutputs,
          folded: new Set(folded),
        };
      return [...trail, legalId];
    });
    setSelectedOutputs([legalId]);
    flyTo(legalId);
    inspectRule(legalId);
  };

  const intentMatches = useMemo(() => {
    // Search AND dropdown: an empty query browses the full list,
    // typing filters it.
    const query = intentSearch.trim().toLowerCase();
    if (!graph) return [];
    if (intentKind === "input") {
      const seen = new Set<string>();
      return graph.inputs
        .filter((input) => {
          if (seen.has(input.name)) return false;
          seen.add(input.name);
          return !query || input.name.toLowerCase().includes(query);
        })
        .map((input) => ({ legalId: input.legalId, name: input.name }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 60);
    }
    return graph.rules
      .filter(
        (rule) =>
          rule.kind === "derived" &&
          (!query || rule.name.toLowerCase().includes(query)),
      )
      .map((rule) => ({ legalId: rule.legalId, name: rule.name }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 60);
  }, [intentSearch, graph, intentKind]);

  // The chosen input's consumers — the paths it feeds.
  const intentInputConsumers = useMemo(() => {
    if (!intentInput || !graph) return [];
    return graph.rules
      .filter((rule) => rule.inputDeps.includes(intentInput.legalId))
      .slice(0, 8);
  }, [intentInput, graph]);
  const [graphControlsSlot, setGraphControlsSlot] = useState<HTMLElement | null>(
    null,
  );
  const runYear = rootInputYear(runPeriod);
  const baseInputMeta = useMemo(() => {
    if (!("slots" in inputSource)) return inputSource;
    const applied = withRuntimeInputs(inputSource.census, inputSource.slots, runYear);
    return { ...applied, unconfirmed: { ...applied.unconfirmed, ...inputSource.unconfirmed } };
  }, [inputSource, runYear]);
  const inputMeta = useMemo(() => catalogInputSlots?.focus === composeFocus
    ? withRunCatalog(baseInputMeta, catalogInputSlots.slots, runYear)
    : baseInputMeta, [baseInputMeta, catalogInputSlots, composeFocus, runYear]);
  // Compose can open on an own output when the graph lists no terminals.
  const defaultComposeRule = useMemo(() => composeFocus && graph && !rulesTie
    ? summitOutput ?? composeRootOutput(graph)
    : null, [composeFocus, graph, summitOutput, rulesTie]);
  const composedGraphRef = useRef<ProgramGraph | null>(null);
  const openComposedGraph = useCallback((composed: ProgramGraph, focus: LegalId, selections: LegalId[]) => {
    const { graph: filteredGraph } = filterStandaloneRules(composed, focus, ...selections);
    shownGraph.current = `compose:${focus}`;
    setGraph(filteredGraph);
    const rulesTie = tiedRootOutputs(filteredGraph).length > 1;
    const named = rulesTie ? addressedNode(filteredGraph, [initialParam("selection"), ...selections, focus]) : null;
    if (rulesTie && !named) {
      // The reader picks first (RuleChoice): nothing opens, and Back from
      // a pick leaves none of its view behind.
      setLastRuleId(null);
      setLensTrail([]);
      setInspected(null);
      setSelectedOutputs([]);
      setWorkspaceView("map");
      return;
    }
    const rulesById = new Map(filteredGraph.rules.map((rule) => [rule.legalId, rule]));
    // Prefer outputs with a real computation to draw; fall back to
    // everything the focus file declares (a parameter-only section
    // still renders its nodes).
    const own = filteredGraph.ownOutputs.filter((id) => rulesById.has(id));
    const derived = own.filter((id) => {
      const rule = rulesById.get(id);
      return rule?.kind === "derived" && rule.formula?.trim();
    });
    // Root-first: the terminal root with the largest closure leads the
    // selection, and the opening flight lands on it.
    const root = composeRootOutput(filteredGraph);
    const picked = (derived.length > 0 ? derived : own).slice(0, 24);
    const ordered = root ? [root, ...picked.filter((id) => id !== root)] : picked;
    // The canvas starts at the lead rule; the card opens on the named node.
    const focused = named ? leadRuleFor(filteredGraph, named) : focusedComposeRule(filteredGraph, pendingFocusRef.current);
    setLastRuleId(focused);
    if (focused) {
      pendingFocusRef.current = null;
      openingRuleRef.current = named ?? focused;
    }
    graphJustLoaded.current = true;
    setSelectedOutputs(focused ? [focused, ...ordered.filter((id) => id !== focused)] : ordered);
  }, []);
  const entrySelectionsRef = useRef(entrySelections);
  entrySelectionsRef.current = entrySelections;
  useEffect(() => {
    if (!fromHistory && initialParam("compose")) {
      window.history.replaceState({ ...window.history.state, axiomEntrySelections: entrySelectionsRef.current }, "");
    }
  }, [fromHistory]);
  useEffect(() => {
    const restore = () => {
      // Back can also lead to another page of the site.
      if (window.location.pathname !== openedAt.current) return;
      const target = initialParam("compose");
      if (target !== composeFocus) return reopen();
      if (!composeFocus) {
        const key = initialParam("program");
        const active = requestedProgramKey ?? (program && launcher === "closed" ? programKey(program) : null);
        const overviewChanged = !key && (initialParam("focus") || launcher === "closed" || initialCountry() !== country);
        if (key !== active || overviewChanged) reopen();
        return;
      }
      const restored: LegalId[] = window.history.state?.axiomEntrySelections ?? linkEntrySelections();
      if (restored.length === entrySelections.length && restored.every((id, i) => id === entrySelections[i])) return;
      pendingFocusRef.current = initialParam("selection") ?? initialParam("focus");
      entrySelectionsRef.current = restored;
      setEntrySelections(restored);
      // The historical selection can retain a standalone rule that the
      // current entry hid. Re-filter the loaded scope and keep its catalog.
      if (composedGraphRef.current) openComposedGraph(composedGraphRef.current, composeFocus, restored);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [composeFocus, entrySelections, openComposedGraph, reopen, requestedProgramKey, program, launcher, country]);
  const ruleChoices = useMemo(
    () => (composeFocus && graph && rulesTie && !addressedNode(graph, [...entrySelections, composeFocus]) ? tiedIds : []),
    [composeFocus, graph, entrySelections, rulesTie, tiedIds],
  );
  const focusPicked = useRef(false);
  // A pick is a history entry of its own, written as a link naming the
  // rule: Back returns to the list, and the address opens the rule.
  const chooseRule = (id: LegalId) => {
    if (!composeFocus || !composedGraphRef.current) return;
    const url = new URL(window.location.href);
    const requested = url.searchParams.get("view");
    const view = requested === "read" || requested === "structure" || requested === "run" ? requested : "map";
    url.searchParams.set("selection", id);
    const trailKey = fileLegalIdOf(composeFocus);
    saveTrail(trailKey, pickStep(loadTrail(trailKey), window.location.href, { id, view, trail: [], url: url.toString() }));
    focusPicked.current = true;
    window.history.pushState({ ...window.history.state, axiomEntrySelections: [id] }, "", url.toString());
    setEntrySelections([id]);
    openComposedGraph(composedGraphRef.current, composeFocus, [id]);
  };
  const chosenRuleId =
    composeFocus && onScreenId && (
      onScreenId !== defaultComposeRule ||
      onScreenId === composeFocus ||
      entrySelections.includes(onScreenId)
    )
      ? onScreenId
      : null;
  // The computed rule Run answers: the lead of a tied file, else the chosen
  // one. Program views and automatic selections have none.
  const askedRule = walkRuleById.get((rulesTie ? leadRuleId : chosenRuleId) ?? "");
  const askedRuleId = askedRule?.kind === "derived" ? askedRule.legalId : null;
  // The rule a run has to answer for. A file link that chooses none opens
  // on the leading rule, which counts, though its Run form stays whole.
  const answerRuleId = askedRuleId ?? (walkRuleById.get(defaultComposeRule ?? "")?.kind === "derived" ? defaultComposeRule : null);
  // Run can narrow to the inputs connected to the asked rule.
  const inputFocus = useMemo<InputFocus | null>(() => {
    if (!graph || !askedRuleId) return null;
    const names = inputsFeeding(graph, askedRuleId);
    const rule = walkRuleById.get(askedRuleId);
    if (!names || !rule) return null;
    return { id: askedRuleId, label: humanizeRuleName(rule.name), names };
  }, [graph, askedRuleId, walkRuleById]);
  const [composedFiles, setComposedFiles] = useState<LegalId[]>([]);
  const [composedTruncated, setComposedTruncated] = useState(false);
  // A successful input catalog enables Run. A refusal leaves the graph
  // browseable. Null means the runtime has yet to confirm either outcome.
  const [composeRunReady, setComposeRunReady] = useState<boolean | null>(
    null,
  );
  // Pending and unanswered checks have their own messages and keep Run open.
  const [runCheckFailed, setRunCheckFailed] = useState(false);
  const [runCatalogPending, setRunCatalogPending] = useState(() =>
    Boolean(initialParam("compose")),
  );
  // 422 refusal for the composed root (compile_failed /
  // closure_incomplete): the API's own message, surfaced as a styled
  // state in the run panel — never a silent failure.
  const [runBlocked, setRunBlocked] = useState<string | null>(null);
  // A different month asks a different question: a refusal at the old
  // month no longer stands.
  useEffect(() => {
    setRunBlocked(null);
  }, [runPeriod]);
  // The capability probe's refusal, in the gate's or runtime's own words.
  const [runUnavailableReason, setRunUnavailableReason] = useState<string | null>(null);
  // The public issue that refusal names, for a file whose runs are paused.
  const [runUnavailableIssue, setRunUnavailableIssue] = useState<string | null>(null);

  // Load the full program registry once; countries and the per-country program
  // list are derived from it, so a newly compiled program appears here with no
  // code change.
  useEffect(() => {
    let cancelled = false;
    setProgramsLoading(true);
    fetchAllPrograms()
      .then((programs) => {
        if (!cancelled)
          setAllPrograms(
            programs.filter(
              (item) =>
                !HIDDEN_COUNTRIES.has(countryOf(item.jurisdiction)) &&
                !HIDDEN_PROGRAMS.has(programKey(item)),
            ),
          );
      })
      .catch((err) => {
        if (!cancelled) setError(reportLoadFailure(err));
      })
      .finally(() => {
        if (!cancelled) setProgramsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The picker's corpus loads only when the launcher is actually up —
  // a ?program= / ?compose= deep link never pays for it.
  useEffect(() => {
    if (launcher === "closed") return;
    let cancelled = false;
    loadCorpusModules({ country }).then(({ modules }) => {
      if (!cancelled) setCorpusModules(modules);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launcher, country]);

  // The launcher's single verb: pick a node → its subgraph opens.
  // Compose mode for exactly that root, the URL rewritten to the
  // canonical ?compose= deep link (replaceState — the viewer never
  // grows its own history entries).
  const enterComposeMode = (target: string, recent?: RecentRule) => {
    restoring.current = false;
    setWorkspaceView("map");
    setGraphMounted(false);
    // A backdrop program may have parked an opening flight while the
    // launcher was up — that summit belongs to the OLD graph.
    pendingOpeningRef.current = null;
    // An inbound ?focus= belonged to the arrival view; it must not lead a
    // later composed view that happens to carry the rule (the URL loses
    // the param below, so the selection must lose it too).
    pendingFocusRef.current = null;
    setProgram(null);
    setGraph(null);
    composedGraphRef.current = null;
    shownGraph.current = null;
    setSelectedOutputs([]);
    setComposedFiles([]);
    setComposedTruncated(false);
    setReadyGraphKey(null);
    const selections = recent ? [recent.selection] : [];
    setEntrySelections(selections);
    setComposeFocus(target);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("compose", target);
      url.searchParams.delete("program");
      url.searchParams.delete("focus");
      url.searchParams.delete("selection");
      url.searchParams.delete("view");
      if (recent) {
        url.searchParams.set("selection", recent.selection);
        url.searchParams.set("view", "map");
      }
      window.history.replaceState({ axiomEntrySelections: selections }, "", url.toString());
    }
    dismissLauncher();
  };

  // ── Back to the overview ──
  // /app IS the launcher's own route: "back to the overview" reopens
  // the field launcher in place, deep-link params stripped so reload
  // lands on the launcher too. (The graph state resets; the backdrop
  // program re-defaults exactly like a cold arrival.)
  const exitToLauncher = () => {
    restoring.current = false;
    setWorkspaceView("map");
    setGraphMounted(false);
    pendingOpeningRef.current = null;
    pendingFocusRef.current = null;
    setProgram(null);
    setGraph(null);
    composedGraphRef.current = null;
    shownGraph.current = null;
    setSelectedOutputs([]);
    setEntrySelections([]);
    setComposeFocus(null);
    setComposedFiles([]);
    setComposedTruncated(false);
    setComposeRunReady(null);
    setRunBlocked(null);
    setRunPeriodText("");
    setRunPeriodPartial(false);
    setRunResult(null);
    setResultCleared(false);
    setRunError(null);
    setRunPanelOpen(false);
    setRequestedProgramKey(null);
    setLensTrail([]);
    setInspected(null);
    setError(null);
    // The run month belongs to composed runs; the overview has none.
    setRunPeriod(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("period");
      url.searchParams.delete("compose");
      url.searchParams.delete("program");
      url.searchParams.delete("focus");
      url.searchParams.delete("selection");
      url.searchParams.delete("view");
      window.history.replaceState({}, "", url.toString());
    }
    // Preserve the current visit’s view when returning from a graph.
    setLauncher("open");
    launcherRef.current = "open";
  };

  // One control, two behaviors: the landing's in-place overlay pops
  // its own history entry (the host passed the handler); everywhere
  // else — /app and standalone /axiom/graph — the overview is the
  // graph's own field launcher, reopened in place. The /axiom corpus
  // landing is deliberately not a destination from the graph app.
  const backToOverview = () => {
    if (onBackToOverview) {
      onBackToOverview();
      return;
    }
    exitToLauncher();
  };

  const composedProgram = useMemo<ProgramRef | null>(() => {
    if (!composeFocus) return null;
    return {
      jurisdiction: composeFocus.split(":")[0] ?? "us",
      programId: "composed",
      displayName: composeFocus.split("#")[0] ?? composeFocus,
    };
  }, [composeFocus]);
  const effectiveProgram = program ?? composedProgram;
  const selectedPackageKey = program ? programKey(program) : null;
  const packageGraphReady = selectedPackageKey !== null && shownGraph.current === selectedPackageKey;
  const trackNodeOpened = (kind: string) =>
    trackAxiomEvent("axiom_graph_node_opened", {
      node_kind: kind,
      program_id: effectiveProgram?.programId ?? null,
    });
  const trackRun = (outcome: "ok" | "error" | "refused") =>
    trackAxiomEvent("axiom_run_executed", {
      program_id: effectiveProgram?.programId ?? "composed",
      jurisdiction: effectiveProgram?.jurisdiction ?? "unknown",
      outcome,
      surface: "graph",
    });

  // Placeholder samples for a few common inputs; anything else uses
  // the registry default. Samples are placeholders, never answers.
  const CURATED_SAMPLES: Record<string, number> = {
    household_size: 2,
    member_age: 40,
    employee_wages_received: 1200,
    snap_gross_monthly_earned_income: 1200,
    household_shelter_costs_incurred: 901,
  };
  // Every input the runtime can ingest, with its control type — the
  // registry is the truth; the graph supplies canvas identity.
  const inputCatalog = useMemo(() => {
    const seen = new Set<string>();
    const catalog: Array<{
      name: string;
      legalId: string;
      fileLegalId: string;
      entity: string | null;
      isBool: boolean;
      sample: number | boolean;
    }> = [];
    for (const input of graph?.inputs ?? []) {
      if (seen.has(input.name)) continue;
      if (!(input.name in inputMeta.dtypes)) continue;
      seen.add(input.name);
      const isBool = inputMeta.dtypes[input.name] === "bool";
      catalog.push({
        name: input.name,
        legalId: input.legalId,
        fileLegalId: input.fileLegalId,
        entity: input.entity ?? null,
        isBool,
        sample: isBool
          ? Boolean(inputMeta.defaults[input.name])
          : (CURATED_SAMPLES[input.name] ??
            (typeof inputMeta.defaults[input.name] === "number"
              ? (inputMeta.defaults[input.name] as number)
              : 0)),
      });
    }
    return catalog;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, inputMeta]);
  // The picker's computation outline: the law's own dependency tree —
  // rules as branches, answerable questions as leaves. The graph is a
  // DAG, so a shared input appears under EVERY branch that consumes
  // it; the structure carries the fan-out that any flat partition
  // hides. Linear pass-through rules collapse so chains read as one
  // hop.
  const inputOutline = useMemo<OutlineNode[]>(() => {
    if (!graph) return [];
    const ruleById = new Map(graph.rules.map((rule) => [rule.legalId, rule]));
    const catalogByName = new Map(inputCatalog.map((row) => [row.name, row]));
    const leafById = new Map(
      graph.inputs
        .filter((input) => !ruleById.has(input.legalId))
        .map((input) => [input.legalId, input]),
    );
    // Cross-module seams bridge by NAME: a rule consumes the input
    // `earned_income` while the rule computing it lives in another
    // module under its own id. Bridged chains nest where they're
    // consumed instead of floating as extra roots; the seam input
    // stays answerable at the top of the bridged branch (a direct
    // answer short-circuits its sub-questions).
    const ruleIdByName = new Map(
      graph.rules.map((rule) => [rule.name, rule.legalId]),
    );
    const built = new Map<string, OutlineNode | null>();
    const build = (id: string, path: Set<string>): OutlineNode | null => {
      if (path.has(id)) return null;
      const cached = built.get(id);
      if (cached !== undefined) return cached;
      const rule = ruleById.get(id);
      if (!rule) return null;
      const nextPath = new Set(path).add(id);
      const inputs: OutlineInputRow[] = [];
      const seenInputs = new Set<string>();
      let children: OutlineNode[] = [];
      for (const dep of [...rule.ruleDeps, ...rule.inputDeps]) {
        if (ruleById.has(dep)) {
          const child = build(dep, nextPath);
          if (child) children.push(child);
        } else {
          const leaf = leafById.get(dep);
          if (!leaf) continue;
          // Bridge whether or not the seam is answerable — the chain
          // belongs under its consumer either way.
          const row = catalogByName.get(leaf.name);
          if (row && seenInputs.has(row.name)) continue;
          const bridged = ruleIdByName.get(leaf.name);
          if (bridged && bridged !== id && !nextPath.has(bridged)) {
            const child = build(bridged, nextPath);
            if (child) {
              if (row) {
                seenInputs.add(row.name);
                if (!child.inputs.some((r) => r.name === row.name)) {
                  children.push({
                    ...child,
                    inputs: [row, ...child.inputs],
                    count: child.count + 1,
                  });
                  continue;
                }
              }
              children.push(child);
              continue;
            }
          }
          if (row) {
            seenInputs.add(row.name);
            inputs.push(row);
          }
        }
      }
      inputs.sort((a, b) => humanize(a.name).localeCompare(humanize(b.name)));
      // A corridor — one child, no questions of its own — collapses:
      // the outer (closer-to-result) name stays, the contents hoist.
      if (inputs.length === 0 && children.length === 1) {
        const inner = children[0]!;
        inputs.push(...inner.inputs);
        children = inner.children;
      }
      const names = new Set<string>();
      collectOutlineInputNames({ inputs, children }, names);
      const node: OutlineNode | null =
        names.size > 0
          ? { id, label: humanize(rule.name), inputs, children, count: names.size }
          : null;
      built.set(id, node);
      return node;
    };
    const idConsumed = new Set<string>();
    const consumed = new Set<string>();
    for (const rule of graph.rules)
      for (const dep of [...rule.ruleDeps, ...rule.inputDeps]) {
        idConsumed.add(dep);
        consumed.add(dep);
        // A name-bridged chain is consumed too — it nests under its
        // consumer rather than surfacing as a root. Never by ITSELF:
        // a rule whose subtree consumes a seam input bearing its own
        // name (a prior-period self-reference) must stay a root.
        const leaf = leafById.get(dep);
        const bridged = leaf ? ruleIdByName.get(leaf.name) : undefined;
        if (bridged && bridged !== rule.legalId) consumed.add(bridged);
      }
    const rootsFrom = (unconsumed: Set<string>) =>
      graph.rules
        .filter((rule) => !unconsumed.has(rule.legalId))
        .map((rule) => build(rule.legalId, new Set()))
        .filter((node): node is OutlineNode => !!node)
        .sort((a, b) => b.count - a.count);
    const roots = rootsFrom(consumed);
    // Mutually-bridged chains can consume every root away; a picker
    // with rules but no tree is strictly worse than extra roots —
    // fall back to id-only consumption.
    const kept = roots.length > 0 ? roots : rootsFrom(idConsumed);
    // Whole-module serving drags in co-resident chains that feed no
    // computed output (import § 151 for one definition, receive its
    // senior-deduction machinery too). Answering those questions
    // cannot change any result — drop chains that touch no terminal
    // output. The systematic fix is upstream: compose should serve
    // the exercised closure, not whole files.
    const terminal = new Set(graph.terminalOutputs ?? []);
    if (terminal.size === 0) return kept;
    const touchesTerminal = (node: OutlineNode): boolean =>
      terminal.has(node.id) || node.children.some(touchesTerminal);
    return kept.filter(touchesTerminal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, inputCatalog]);
  // Explicit expand/collapse choices; anything unset falls back to
  // "roots open, branches closed" (search opens everything).
  const [outlineOpen, setOutlineOpen] = useState<Map<string, boolean>>(
    new Map(),
  );
  // The picker's view of the outline: pruned to what's addable and
  // matching, primary tree first, satellites folded. Memoized — the
  // DAG walk must not re-run on unrelated panel re-renders.
  const outlineView = useMemo<OutlineNode[]>(() => {
    const active = selectedLevers ?? [];
    const query = runBrowseSearch.trim().toLowerCase();
    const rowVisible = (row: OutlineInputRow) =>
      !active.includes(row.name) &&
      (!query || humanize(row.name).toLowerCase().includes(query));
    // Node identity is the whole game here: shared sub-computations
    // are the SAME object under each consumer (the builder caches by
    // id), so all structural passes run on the original outline —
    // cloning first would sever the sharing they detect. The
    // active/query filter applies at input-collection time instead.
    const pruned = inputOutline;
    if (pruned.length === 0) return [];
    // ── One MEANINGFUL home per node and per input ──
    // The fan-out is real, but repeating rows under every consumer
    // buries an 8-question law under 40 add-buttons, and "first
    // occurrence" is order trivia. Dominator placement, two passes:
    //   1. A shared SUB-COMPUTATION (a subtree consumed by several
    //      calcs) renders once, at the narrowest node all of its
    //      consumers sit beneath, internal structure intact.
    //   2. A shared INPUT then renders once, at the narrowest node
    //      all of its (now unique) consumers sit beneath.
    // Used everywhere → the law's root; scoped → inside its section.
    // Placement itself carries information.
    const commonPrefix = (paths: OutlineNode[][]): OutlineNode[] => {
      let prefix = paths[0] ?? [];
      for (const path of paths.slice(1)) {
        let i = 0;
        while (i < prefix.length && i < path.length && prefix[i] === path[i]) {
          i += 1;
        }
        prefix = prefix.slice(0, i);
      }
      return prefix;
    };
    // Pass 1: where does every node live? Unique parent → in place;
    // several distinct parents → the LCA of its occurrence trails.
    const nodeParents = new Map<OutlineNode, Set<OutlineNode>>();
    const nodeTrails = new Map<OutlineNode, OutlineNode[][]>();
    const record = (node: OutlineNode, trail: OutlineNode[]) => {
      const parents = nodeParents.get(node) ?? new Set<OutlineNode>();
      if (trail.length > 0) parents.add(trail[trail.length - 1]!);
      nodeParents.set(node, parents);
      const trails = nodeTrails.get(node) ?? [];
      trails.push(trail);
      nodeTrails.set(node, trails);
      node.children.forEach((child) => record(child, [...trail, node]));
    };
    pruned.forEach((root) => record(root, []));
    const homeOf = new Map<OutlineNode, OutlineNode | null>();
    for (const [node, parents] of nodeParents) {
      if (parents.size === 0) {
        homeOf.set(node, null);
      } else if (parents.size === 1) {
        homeOf.set(node, [...parents][0]!);
      } else {
        const prefix = commonPrefix(nodeTrails.get(node)!);
        homeOf.set(node, prefix.length > 0 ? prefix[prefix.length - 1]! : null);
      }
    }
    const childrenOf = new Map<OutlineNode | null, OutlineNode[]>();
    for (const [node, home] of homeOf) {
      const list = childrenOf.get(home) ?? [];
      list.push(node);
      childrenOf.set(home, list);
    }
    const topLevel = childrenOf.get(null) ?? [];
    // Pass 2: input homes over the deduplicated structure.
    const inputPaths = new Map<string, OutlineNode[][]>();
    const rowByName = new Map<string, OutlineInputRow>();
    const walkPlaced = (node: OutlineNode, trail: OutlineNode[]) => {
      const here = [...trail, node];
      for (const row of node.inputs) {
        if (!rowVisible(row)) continue;
        rowByName.set(row.name, row);
        const list = inputPaths.get(row.name) ?? [];
        list.push(here);
        inputPaths.set(row.name, list);
      }
      (childrenOf.get(node) ?? []).forEach((child) => walkPlaced(child, here));
    };
    topLevel.forEach((root) => walkPlaced(root, []));
    const inputHomes = new Map<OutlineNode, OutlineInputRow[]>();
    for (const [name, occurrences] of inputPaths) {
      const prefix = commonPrefix(occurrences);
      // Occurrences in different trees share no prefix — the primary
      // law takes law-wide questions.
      const home =
        prefix.length > 0 ? prefix[prefix.length - 1]! : topLevel[0]!;
      const list = inputHomes.get(home) ?? [];
      list.push(rowByName.get(name)!);
      inputHomes.set(home, list);
    }
    const rebuild = (node: OutlineNode): OutlineNode | null => {
      const inputs = (inputHomes.get(node) ?? []).sort((a, b) =>
        humanize(a.name).localeCompare(humanize(b.name)),
      );
      const children = (childrenOf.get(node) ?? [])
        .map(rebuild)
        .filter((child): child is OutlineNode => !!child);
      if (inputs.length === 0 && children.length === 0) return null;
      const names = new Set<string>();
      collectOutlineInputNames({ inputs, children }, names);
      return { ...node, inputs, children, count: names.size };
    };
    const placed = topLevel
      .map(rebuild)
      .filter((node): node is OutlineNode => !!node);
    if (placed.length === 0) return [];
    // One primary tree — the law that was opened — fully expanded;
    // renamed-seam satellite chains and unrelated co-modules tuck
    // under a single collapsed entry. File-level comparison: the
    // compose focus may carry a #rule fragment.
    const focusFile = composeFocus ? fileLegalIdOf(composeFocus) : null;
    const primaryIndex = focusFile
      ? Math.max(
          0,
          placed.findIndex((node) => fileLegalIdOf(node.id) === focusFile),
        )
      : 0;
    const rest = placed.filter((_, index) => index !== primaryIndex);
    return [
      placed[primaryIndex]!,
      ...(rest.length
        ? [
            {
              id: "__outline-other__",
              label: "Other definitions in this module",
              inputs: [],
              children: rest,
              count: rest.reduce((sum, n) => sum + n.count, 0),
            },
          ]
        : []),
    ];
  }, [inputOutline, selectedLevers, runBrowseSearch, composeFocus]);
  // What a run waits for, by name, with what belongs there. A file's run waits
  // only for what its form asks.
  const placeholders = useMemo(() => {
    const asked = new Set(inputCatalog.map(({ name }) => name));
    return Object.fromEntries(Object.entries(inputMeta.placeholders ?? {}).filter(([name]) => !composeFocus || asked.has(name)));
  }, [composeFocus, inputCatalog, inputMeta.placeholders]);
  // What a program asks beside its inputs, by name. A run doesn't wait for it.
  const questions = composeFocus ? undefined : inputMeta.questions;
  const showRunResult = Boolean((runResult || (resultCleared && running)) && !editingRunInputs);
  const unansweredFacts = Object.keys(questions ?? {}).length > 0 ? `${UNANSWERED_FACTS} or needs your answer` : UNANSWERED_FACTS;
  const reasons = runResult?.withheld ?? (composeFocus ? undefined : baseInputMeta.withheld);
  // A question or a reason from the service takes precedence. This is a
  // prompt only. The service decides whether to give an amount.
  const coloradoSnap = composeFocus ? composeFocus.startsWith("us-co:")
    : program?.jurisdiction === "us-co" && (program.programId === "co-snap" || program.programId === "snap");
  // After a joint application in an institution the day of release counts instead.
  const needsDay = (facts?: Record<string, unknown>) => coloradoSnap && inputMeta.dtypes.application_date === "date" &&
    facts?.initial_application_month === true && !facts.application_date &&
    facts.public_institution_joint_ssi_snap_application_before_release !== true;
  const namesDay = /\bapplication[ _]date\b/i;
  const dayReason = reasons?.find(({ reason }) => namesDay.test(reason));
  const dayPrompt = coloradoSnap && !namesDay.test(questions?.initial_application_month ?? "")
    ? dayReason?.reason ?? questions?.application_date ?? "The first month’s amount depends on the day you applied. Enter the application date."
    : undefined;
  // The Run form stays mounted behind the result. The result already
  // carries the service's sentence and the names of any withheld outputs.
  const formPrompt = needsDay(scenario) && !(showRunResult && workspaceView === "run") ? dayPrompt : undefined;
  // A first month can't start after the month that runs. Before 1900 is a year
  // typed with two digits, which a browser reads as 0026.
  const dayMonth = composeFocus ? runPeriod ?? RUNTIME_DEFAULT_MONTH : parseRunPeriod(baseInputMeta.defaultPeriod);
  const dayElsewhere = coloradoSnap && dayMonth !== null && scenario.initial_application_month === true &&
    scenario.public_institution_joint_ssi_snap_application_before_release !== true &&
    typeof scenario.application_date === "string" && (scenario.application_date.slice(0, 7) > dayMonth || scenario.application_date < "1900")
    ? otherMonthMessage(monthInWords(dayMonth)) : null;
  const scenarioFields = useMemo(() => {
    const catalogued = new Set(inputCatalog.map((input) => input.name));
    const hints = { ...questions, ...placeholders };
    if (formPrompt) hints.application_date = formPrompt;
    // Some package graphs omit inputs that the runtime still accepts.
    const dates = Object.keys(inputMeta.dtypes).filter(name => inputMeta.dtypes[name] === "date");
    return [
      ...inputCatalog,
      // The program asks for these answers even where no rule of the graph
      // reads the input, so the form takes them from the package's own lists.
      ...Array.from(new Set([...Object.keys(hints), ...dates]))
        .filter((name) => !catalogued.has(name))
        .map((name) => ({ name, sample: 0, entity: inputMeta.defaultEntities?.get(name) ?? null })),
    ].map((input) => ({
      name: input.name,
      label: inputMeta.presentation?.[input.name]?.label ?? input.name,
      category: inputMeta.presentation?.[input.name]?.category,
      order: inputMeta.presentation?.[input.name]?.order,
      hint: ownValue(hints, input.name) as string | undefined,
      help: composeFocus ? entryHelp(fileLegalIdOf(composeFocus), input.name) : inputMeta.help?.get(input.name),
      sample: input.sample,
      entity: input.entity,
    }));
  }, [inputCatalog, inputMeta.dtypes, inputMeta.presentation, inputMeta.defaultEntities, inputMeta.help, placeholders, questions, composeFocus, formPrompt]);

  const allScenarioFields = scenarioFields;
  useEffect(() => { setExplanationTrail([]); }, [composeFocus, selectedPackageKey]);

  // A run belongs to the file or program it was started on. Leaving that one
  // ends the run: its answer, error or refusal is dropped when it arrives,
  // and Run is free at once for what opened next.
  const visit = useRef(0);
  useLayoutEffect(() => () => {
    visit.current += 1;
    setRunning(false);
  }, [composeFocus, selectedPackageKey]);

  const programResetKey = selectedPackageKey ?? composedProgram?.programId;
  useEffect(() => {
    // A program switch is a clean slate: every piece of state that
    // names rules or inputs of the OLD program must go — a lingering
    // replay steps through a foreign graph, lens crumbs point at dead
    // rules, and "Edit inputs" would show another program's fields.
    setRunResult(null);
    setResultCleared(false);
    setRunError(null);
    setRunBlocked(null);
    setRunPanelOpen(false);
    setSelectedLevers(null);
    setScenario({});
    setExtraMembers([]);
    setMemberScenario({});
    setRelationRoles({});
    setInstanceItems({});
    setResultsStale(false);
    ranScenarioKey.current = null;
    readAnew.current = false;
    setInputSource({ dtypes: {}, defaults: {} });
    setLensTrail([]);
    savedSelection.current = null;
    restoreFoldedRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programResetKey]);

  useEffect(() => {
    // No presets: only values the user actually typed survive a
    // field-list change; samples are placeholders, never answers.
    setScenario((current) =>
      Object.fromEntries(
        allScenarioFields
          .filter((field) => Object.hasOwn(current, field.name))
          .map((field) => [field.name, current[field.name]!]),
      ),
    );
  }, [allScenarioFields]);

  // An input can start at a placeholder: no run goes out on it. On a file, each
  // added person and each item of a kind, such as a payment, answers for itself.
  const awaitedAnswers = Object.entries(placeholders).flatMap(([name, hint]) => {
    const entity = composeFocus ? inputCatalog.find((input) => input.name === name)?.entity : null;
    const own = { name, hint, answer: scenario[name] };
    const each = (keys: string[]) => keys.map((key) => ({ name, hint, of: humanize(key), answer: memberScenario[key]?.[name] }));
    if (entity && scopeInstanceKinds.includes(entity)) return each(scopeInstanceKeys[entity] ?? []);
    return entity === "Person" && extraMembers.length > 0 ? [{ ...own, of: "Person 1" }, ...each(extraMembers)] : [own];
  });
  const unansweredPlaceholder = unansweredPlaceholderMessage(awaitedAnswers);
  // The lines about the entries stand only beside the entries they were raised
  // for, however late an answer or the list of fields comes. Once those have
  // changed, only another run brings the line back.
  const entriesKey = scenarioKey({
    ...scenario,
    ...flattenMemberAnswers([...extraMembers, ...Object.values(scopeInstanceKeys).flat()], memberScenario),
  });
  const pastRunError = lastRunError !== null && ABOUT_ENTRIES.test(lastRunError) && raised.entries !== entriesKey;
  useEffect(() => { if (pastRunError) setRunError(null); }, [pastRunError]);
  const runError = pastRunError ? null : lastRunError;

  const runScenario = async () => {
    if (!effectiveProgram || running) return;
    // Package execution needs the selected package's graph. Composed
    // execution needs successful input-catalog compilation.
    if (composeFocus ? composeRunReady !== true : !packageGraphReady) return;
    // A run clears what the last one left, at once and also where it goes no
    // further: what is on screen always belongs to the last request.
    if (runResult) setResultCleared(true);
    setRunResult(null);
    setRunError(null);
    setRaised(({ run }) => ({ run: run + 1, entries: entriesKey }));
    setResultsStale(false);
    ranScenarioKey.current = null;
    // A Month field mid-entry names no month yet: a run now would compute
    // the last whole month, which the field no longer shows. Every Run
    // button lands here, Relationships' included.
    if (composeFocus && runPeriodTextIncomplete) {
      setRunError(RUN_PERIOD_INCOMPLETE);
      return;
    }
    const unready = unansweredPlaceholder ?? dayElsewhere;
    if (unready) {
      setRunError(unready);
      return;
    }
    // Executing a run outgrows the tour — end it rather than talking
    // over the results.
    window.dispatchEvent(new Event("axiom:tour-end"));
    setRunning(true);
    setRunError(null);
    const startedOn = visit.current;
    // Called after a wait, before the run touches the page or asks again.
    const stopIfLeft = () => {
      if (visit.current !== startedOn) throw new Error("the page moved on");
    };
    const runRoles =
      composeFocus && rootRelations.mode === "explicit"
        ? rolesForRun(rootRelations.relations, relationRoles, ["person_1", ...extraMembers], scopeInstanceKeys)
        : undefined;
    // Every kind the scope allocates travels, `{}` when the scenario has
    // none of it: the runtime then never stands flat facts in for one.
    const runInstances = composeFocus && scopeInstanceKinds.length > 0
      ? Object.fromEntries(scopeInstanceKinds.map((kind) => [
          kind,
          Object.fromEntries((scopeInstanceKeys[kind] ?? []).map((key) => [key, { ...memberScenario[key] }])),
        ]))
      : undefined;
    // What this run computes. The edit tracker syncs to it when its result
    // lands.
    const runKey = scenarioKey({
      ...scenario,
      ...flattenMemberAnswers([...extraMembers, ...Object.values(scopeInstanceKeys).flat()], memberScenario),
      ...flattenRoles(runRoles ?? {}),
    }, composeFocus ? runPeriod : null);
    try {
      // Trace the selected outputs plus their reachable rules so the
      // execution lights intermediate nodes, not just the results.
      // Derived rules only — asking the engine to trace a parameter
      // fails the whole run ("unknown derived output").
      const reachable = new Set<string>();
      const byId = new Map((graph?.rules ?? []).map((r) => [r.legalId, r]));
      const visited = new Set<string>();
      const walk = (id: string) => {
        if (visited.has(id) || reachable.size >= 2 * TRACE_BATCH_SIZE) return;
        visited.add(id);
        const rule = byId.get(id);
        if (!rule) return;
        if (rule.kind === "derived") reachable.add(id);
        for (const dep of rule.ruleDeps) walk(dep);
      };
      // Every run computes the outermost layer and everything in
      // between: trace from the graph's tops regardless of what the
      // canvas currently selects.
      const traceRoots = (graph ? traceRootIds(graph) : []).filter((id) =>
        walkRuleById.has(id),
      );
      // The rule the reader asks about first, so the cap never drops it.
      if (answerRuleId) walk(answerRuleId);
      for (const id of traceRoots) walk(id);
      // Compose mode speaks the run-by-root shape (`{ root, facts }`);
      // package programs keep their coordinates. Same envelope back.
      // Extra household members ride as `people` — empty records
      // still travel: an added person with no answers is a person.
      const people = Object.fromEntries(
        extraMembers.map((member) => [member, memberScenario[member] ?? {}]),
      );
      const requestBody = (variables: string[]): Record<string, unknown> =>
        buildRunRequestBody(
          composeFocus,
          effectiveProgram,
          scenario,
          variables,
          composeFocus ? people : undefined,
          runRoles,
          runInstances,
          composeFocus ? runPeriod : null,
        );
      // The last traced request's refusal for a rule with no version at
      // the run's month (recovery sheds the rule it names), and whether the
      // last request was refused for the month at all; whether any request so
      // far was, or was without naming a rule, and the advice for an entry
      // that stops a rule, including a zero denominator or missing table row.
      const refusal: { coverage: string | null; late: boolean; seen: boolean; unnamed: boolean; stopped: string | null } = { coverage: null, late: false, seen: false, unnamed: false, stopped: null };
      let sent = 0;
      const endsRecovery = new Set<unknown>();
      const tooManyRuns = "Too many runs in the last minute — wait a moment and run again.";
      // The root's own outputs. The request's root drops a focus's "#rule"
      // fragment, so for a focus on one rule `variables: []` asks for every
      // derived rule the file owns, helpers included: the rule's bare name
      // (the trace's form) asks for the root alone. A file focus's default
      // outputs are its root.
      const focusRule = composeFocus?.includes("#") ? byId.get(composeFocus) : undefined;
      const rootVariables = focusRule?.kind === "derived" ? [focusRule.legalId.split("#").pop() ?? focusRule.legalId] : [];
      // A request for exactly these names computes exactly the root,
      // whichever step sends it: its answer is the root check's. So is its
      // refusal, unless the step asks for a part of the names (see attempt).
      const asksForRoot = (variables: string[]) =>
        variables.length === rootVariables.length && variables.every((name, index) => name === rootVariables[index]);
      // The root check's answer once it computed. After a month refusal
      // recovery reuses it rather than asking again (a 429 on a repeat
      // would discard it); a run with no month refusal sends what it did.
      let rootAnswer: Response | null = null;
      let outputsOnly: Response | null = null;
      // Inputs without a default that a program's requests stopped at.
      const missingInputs = new Set<string>();
      // The refusal of a `part` of the names never ends the run as the root
      // check's does, also where the part is exactly the root.
      const attempt = async (variables: string[], part = false) => {
        stopIfLeft();
        refusal.coverage = null;
        refusal.late = false;
        const root = asksForRoot(variables);
        if (root && rootAnswer && refusal.seen) return rootAnswer.clone();
        const init = {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...requestBody(variables), ...(readAnew.current && !composeFocus && { fresh: true }) }),
          // A hung request must never strand the Run buttons disabled.
          signal: AbortSignal.timeout(30_000),
        };
        let response: Response;
        sent += 1;
        try {
          response = await fetch("/api/axiom/runtime/calculate", init);
        } catch (err) {
          stopIfLeft();
          endsRecovery.add(err);
          throw err;
        }
        stopIfLeft();
        // The root endpoint vanished mid-session (deploy rollback):
        // fold the affordance back away instead of error-looping.
        // With extra members aboard, a 404 more likely means the
        // upstream predates the `people` shape — keep the affordance
        // and say what to change.
        if (composeFocus && response.status === 404) {
          if (runRoles) {
            throw new Error(
              "This deployment doesn't accept relationship roles yet, so this scope can't run here.",
            );
          }
          if (extraMembers.length > 0) {
            throw new Error(
              "This deployment doesn't accept per-member answers yet — remove the added household members to run.",
            );
          }
          setComposeRunReady(false);
          throw new Error(
            "Running composed views isn't available on this deployment yet.",
          );
        }
        // The route could not reach what it needs (the runtime's relation
        // catalog, or the runtime itself): probing chunks would only repeat
        // the same upstream reads. Stop with the route's own words.
        if (composeFocus && response.status === 503) {
          let payload: { message?: string | null } = {};
          try {
            payload = await response.clone().json();
          } catch {
            // No body: the generic message below.
          }
          const error = new Error(payload.message ?? "The runtime is unavailable right now. Try again shortly.");
          endsRecovery.add(error);
          throw error;
        }
        // A rate limit ends recovery for programs as well as files.
        if (response.status === 429) {
          const error = new Error(tooManyRuns);
          endsRecovery.add(error);
          throw error;
        }
        if (response.status === 422) {
          // No request follows any of these: whether to ask again is the
          // visitor's choice.
          const refused = ((await response.clone().json().catch(() => null)) as { error?: string } | null)?.error;
          if (refused === "contradictory_answer") throw new Error(ANSWER_CONTRADICTS);
          if (refused === "too_many_answers") throw new Error(TOO_MANY_ANSWERS);
          if (refused === "withheld_output" && !composeFocus) throw new Error(PROGRAM_CHANGED);
          if (composeFocus) {
            // The engine declined this composed root (compile_failed /
            // closure_incomplete). Chunk probing can't help; surface
            // the API's own message as the run-blocked state.
            let payload: { error?: string; message?: string | null } = {};
            try {
              payload = await response.clone().json();
            } catch {
              // Anonymous refusal — the styled state still shows.
            }
            const oneRule = stoppedAtOneRule(payload.error, payload.message);
            if (payload.error === "runtime_error" || oneRule) refusal.stopped ??= stoppedAtZeroMessage(awaitedAnswers, payload.message) ?? oneRule;
            // EXCEPT runtime_error: usually one poisoned trace name
            // ("unknown derived output: …"), which chunk recovery can
            // shed — return non-ok instead of blocking the whole run.
            // If even the bare run refuses, the caller styles the
            // blocked state from this same payload.
            // A rule with no version at the run's month. A traced request
            // (or a rule focus's file outputs) also asks for rules in
            // branches the root skips, so its refusal goes to recovery. The
            // root check speaks for the root: its refusal is a run error the
            // user fixes with the Month field (Run and the field stay), not
            // a blocked scope.
            const missing = missingAtRunPeriod(payload.error, payload.message);
            refusal.late = missing !== null;
            if (missing) refusal.unnamed ||= payload.error === "withheld_output";
            if (missing && (part || !root)) {
              // An amount that isn't there yet stops a request as any other
              // failure does: recovery goes on without what reads it.
              if (missing === "rules") {
                refusal.coverage = payload.message ?? null;
                refusal.seen = true;
              }
              return response;
            }
            if (missing) {
              throw new Error(
                `${(payload.message ?? "").replace(/\.$/, "")}. Set the Month field to a month the rule covers and run again.`,
              );
            }
            // A refusal the user can fix by editing the household or its
            // roles is a run error, not a blocked scope: Run stays.
            if (!oneRule && classifyRunRefusal(payload.error) === "user_fixable") {
              // The server's relation set moved since the grid loaded:
              // re-read the catalog so the grid shows the relations a run
              // must answer (answers for relations still declared are kept).
              stopIfLeft();
              const message = payload.message ?? "The runtime refused this scenario as entered.";
              if (payload.error === "relation_roles_required" || payload.error === "unknown_relation") {
                correctiveRunErrorRef.current = message;
                setCatalogNonce((n) => n + 1);
              }
              const error = new Error(message);
              if (payload.error === "withheld_output") endsRecovery.add(error);
              throw error;
            }
            if (classifyRunRefusal(payload.error) === "scope_blocked") {
              const blocked = new Error(
                payload.message ??
                  "the engine declined this computation without a message.",
              );
              blocked.name = "RunBlockedError";
              throw blocked;
            }
            return response;
          }
          const payload = (await response.clone().json().catch(() => null)) as { error?: string; inputs?: string[] } | null;
          // A traced rule can read an input the answer itself doesn't
          // need: recovery sheds that rule, or stops at the bare run.
          if (payload?.error === "missing_input") {
            // This program's form has no field for it: the program has to be read anew.
            if (PLACEHOLDER_INPUTS.some(({ jurisdiction, programId, name }) =>
              jurisdiction === effectiveProgram.jurisdiction && programId === effectiveProgram.programId &&
              payload.inputs?.includes(name) && !scenarioFields.some((field) => field.name === name))) throw new Error(PROGRAM_NEEDS_MORE);
            for (const name of payload.inputs ?? []) missingInputs.add(name);
            return response;
          }
          // Certified serving refused the run (422 uncertified_node).
          // Probing chunks can't help — the ledger, not a bad name, is
          // the gate. Name what WE asked for; the API never names ids.
          throw new Error(
            `Some requested rules aren't certified for serving yet: ${
              variables.length > 0
                ? variables.join(", ")
                : "the program's default outputs"
            }`,
          );
        }
        // The root can wait for probes, and a trace can wait for the root
        // check. Even a clone of the fetch body shares its timeout.
        if (composeFocus && response.ok && (root || (!part && refusal.seen && !outputsOnly))) {
          try {
            response = new Response(await response.text(), response);
          } catch (err) {
            if (part) return response; // A probe uses only the status.
            throw err;
          }
          if (root) rootAnswer = response.clone();
        }
        return response;
      };
      // The runtime resolves variables by bare rule name (legalId
      // forms fail on some packages), so trace requests speak names.
      // Household-unit rules first: if the 96-variable cap bites, the
      // money chain wins over member-level detail. Entity-scoped rules
      // (Person, Asset) trace per instance on engines that support it;
      // older engines fail them and the chunk recovery sheds them.
      const isUnitScoped = (id: string) => {
        const entity = byId.get(id)?.entity;
        return entity == null || /household|unit/i.test(entity);
      };
      const ordered = [...reachable].sort(
        (a, b) => Number(b === answerRuleId) - Number(a === answerRuleId) || Number(isUnitScoped(b)) - Number(isUnitScoped(a)),
      );
      const allNames = [
        ...new Set(ordered.map((id) => id.split("#").pop() ?? id)),
      ];
      const bareNames = allNames.slice(0, TRACE_BATCH_SIZE);
      // Past the per-request cap, a second batch lights the rest (CO
      // SNAP traces 115 rules). Best effort: its failure never costs
      // the primary run.
      const overflowNames = allNames.slice(TRACE_BATCH_SIZE, 2 * TRACE_BATCH_SIZE);
      const tryVariables = async (variables: string[]) => {
        const result = await attempt(variables);
        return result.ok ? result : null;
      };
      // An untraced request answers or the run stops.
      const untraced = async (bare: Response) => {
        if (!bare.ok) {
          // Even outputs-only failed: the package itself can't run.
          if (bare.status === 422) {
            // A runtime_error refusal that survived even the bare run:
            // subtree-level after all — style it as the blocked state.
            let payload: { error?: string; inputs?: string[]; message?: string | null } = {};
            try {
              payload = await bare.json();
            } catch {
              // Anonymous refusal.
            }
            if (!composeFocus && payload.error === "missing_input") {
              throw new Error(missingInputMessage(payload.inputs ?? []));
            }
            // Another number helps, so the form stays open.
            if (refusal.stopped) throw new Error(refusal.stopped);
            const blocked = new Error(
              payload.message ??
                "the engine declined this computation without a message.",
            );
            blocked.name = "RunBlockedError";
            throw blocked;
          }
          throw new Error(
            bare.status === 502
              ? "The engine can't run this program right now — its compiled package is unavailable upstream."
              : `run failed (${bare.status})`,
          );
        }
        return bare;
      };
      // The root check, sent only after a month refusal: whether the root
      // itself computes at the run's month (it throws the run error if not).
      const runRootOutputs = async () => untraced(await attempt(rootVariables));
      // The outputs-only request: the root file's default outputs, no trace.
      // For a rule focus a month refusal there can be a helper's: the root
      // check decides, and says to set another month if it's the root's too.
      const runOutputsOnly = async () => {
        const bare = await attempt([]);
        if (!bare.ok && refusal.late) return runRootOutputs();
        return untraced(bare);
      };
      // One bad name fails the WHOLE trace. Try everything; on
      // failure, probe chunks under a bounded request budget and keep
      // the good ones — so the middle of the graph still lights up
      // instead of collapsing to outputs-only.
      let response = await tryVariables(bareNames);
      let names = bareNames;
      let probes = 0;
      if (!response && missingInputs.size > 0) {
        // Does the answer itself lack the fact? If so this stops here and
        // names it. If not, a few probes: each run must leave requests
        // for the next one.
        outputsOnly = await runOutputsOnly();
        probes = 5;
      }
      // The names that the root check computed, where a refusal names no rule:
      // probing leaves them out, and so can't lose them to a neighbour's refusal.
      let own: string[] = [];
      let named: string | null = null;
      if (!response && refusal.coverage) {
        // A traced rule has no version at the run's month. Only the root
        // check says whether the root computes at it (it throws the run
        // error if not); if the root does, drop each rule a refusal names,
        // within the probe budget, before probing chunks.
        named = runPeriodCoverageRule(refusal.coverage);
        outputsOnly = await runRootOutputs();
        if (!named) {
          const { outputs } = (await outputsOnly.clone().json()) as RunPayload;
          const computed = Object.keys(outputs).map((key) => key.split("#").pop());
          own = names.filter((name) => computed.includes(name));
        }
      }
      const reportsAnswer = (data: RunPayload) => answerRuleId !== null && reportsRule(data, answerRuleId);
      let kept: RunPayload | null = null;
      try {
        while (!response && named && probes < 9) {
          const rule = named.split("#").pop() ?? named;
          if (!names.includes(rule)) break;
          names = names.filter((name) => name !== rule);
          if (names.length === 0) break;
          probes += 1;
          response = await tryVariables(names);
          named = response ? null : runPeriodCoverageRule(refusal.coverage);
        }
        const others = names.filter((name) => !own.includes(name));
        if (!response && others.length > 0) {
          const good: string[] = [];
          const probe = async (chunk: string[], depth: number) => {
            if (chunk.length === 0 || probes >= 9) return;
            probes += 1;
            const result = await attempt(chunk, true);
            if (result.ok) {
              good.push(...chunk);
              return;
            }
            // One halving pass, then drop the poisoned few.
            if (depth >= 1 || chunk.length === 1) return;
            const mid = Math.ceil(chunk.length / 2);
            await probe(chunk.slice(0, mid), depth + 1);
            await probe(chunk.slice(mid), depth + 1);
          };
          const size = Math.ceil(others.length / 4);
          if (!refusal.unnamed) for (let i = 0; i < others.length; i += size) {
            await probe(others.slice(i, i + size), 0);
          }
          // Without a rule's name: halve each refused part, one after the other,
          // down to the one name that the refusal is about. At most 16 parts, so
          // that a second run in the same minute has its requests, and none
          // starts after 30 seconds. `late`: refused for the month.
          const refused = refusal.unnamed ? [{ part: others, late: true }] : [], until = Date.now() + 30_000;
          const passes = async (part: string[]) => {
            if (probes >= 16 || Date.now() > until) return false;
            probes += 1;
            const { ok } = await attempt(part, true);
            if (ok) good.push(...part);
            else refused.push({ part, late: refusal.late });
            return ok;
          };
          for (const { part, late } of refused) {
            const mid = Math.ceil(part.length / 2), first = part.slice(0, mid), rest = part.slice(mid);
            if (rest.length === 0) continue;
            // The month refuses the rest if it refused the whole and not the
            // first half. After any other failure the rest is asked for, too.
            if ((await passes(first)) && late) refused.push({ part: rest, late });
            else await passes(rest);
          }
          // In a large file the smallest chunk holds several names, so the one
          // that Run answers can fall with its neighbour: it's asked for alone.
          const asked = answerRuleId?.split("#").pop();
          if (refusal.stopped && !refusal.unnamed && size > 2 && asked && others.includes(asked) && !good.includes(asked) && (await attempt([asked], true)).ok) good.unshift(asked);
          // Only chunks that traced cleanly earn a traced request. With none,
          // the untraced answer below stands, asked once.
          if (good.length > 0) {
            try {
              response = await tryVariables([...own, ...good]);
            } catch (err) {
              // Programs keep their default outputs on a rate limit only
              // here, when combining the parts that already ran.
              if (composeFocus || !outputsOnly || !(err instanceof Error) || err.message !== tooManyRuns) throw err;
            }
          }
        }
      } catch (err) {
        stopIfLeft();
        const answer = outputsOnly ?? rootAnswer;
        if (!composeFocus || !answer || !endsRecovery.has(err)) throw err;
        // The rule the page opened on may differ from the one Run answers.
        // An unreadable answer can't stand in for the failure either.
        const data = (await answer.json().catch(() => null)) as RunPayload | null;
        if (!data?.outputs || !Array.isArray(data.trace) || !reportsAnswer(data)) throw err;
        kept = data;
        response = outputsOnly = answer;
      }
      // A probe refused for the month too: no trace stands for the run
      // until the root itself computes at it.
      if (refusal.seen && !outputsOnly) outputsOnly = await runRootOutputs();
      if (!response) response = outputsOnly ?? (await runOutputsOnly());
      stopIfLeft();
      let data = kept ?? ((await response.json()) as RunPayload);
      // At most 1 initial + 16 probes + 1 final + 2 outputs requests.
      // The extra single-rule check only runs on the shorter (9 probe) path.
      if (!kept && sent < 20 && overflowNames.length > 0) {
        let extra: Response | undefined;
        try {
          extra = await attempt(overflowNames);
          if (extra.ok) data = mergeRunBatches(data, (await extra.json()) as RunPayload);
        } catch (err) {
          // Rate limited or refused: the primary batch stands alone, unless
          // the refusal voids the whole answer.
          if (err instanceof Error && VOID_ANSWERS.has(err.message)) throw err;
          if (composeFocus) {
            // Only this final batch can be refused without blocking the file.
            const blocked = err instanceof Error && err.name === "RunBlockedError";
            if (!extra && !blocked && !endsRecovery.has(err)) throw err;
            if (!reportsAnswer(data)) throw err;
          }
        }
      }
      if (contradictsItself(null, data)) throw new Error(ANSWER_CONTRADICTS);
      // A changed or unavailable catalog can leave a submitted day out.
      // Don't attribute a result to a date the runtime never received.
      const droppedDay = data.dropped?.find(key => {
        const [owner, name] = key.split(":");
        return isCalendarDay(name ? memberScenario[owner]?.[name] : scenario[owner]);
      });
      if (droppedDay) {
        throw new Error(`The program couldn’t use the date for ${humanizeRuleName(droppedDay)}. Reload the page and try again.`);
      }
      // Recovery can keep other rules where the one that Run answers is stopped.
      if (refusal.stopped && !reportsAnswer(data)) throw new Error(refusal.stopped);
      stopIfLeft();
      // Scenario key → engine instance id: people by household order, and
      // per-request instances (payments) as the runtime echoed them.
      const allocatedIds = Object.values(
        ((data as { allocated_instances?: unknown }).allocated_instances ?? {}) as Record<string, Record<string, string>>,
      ).flatMap((byKey) => (byKey && typeof byKey === "object" ? Object.entries(byKey) : []))
        .filter((entry): entry is [string, string] => typeof entry[1] === "string");
      ranScenarioKey.current = runKey;
      setResultsStale(false);
      setResultCleared(false);
      const submittedFacts: Record<string, unknown> = { ...scenario };
      // Keep each person's day in the run record, using the same member
      // keys as a per-person trace. A later edit must leave this run alone.
      if (composeFocus && extraMembers.length) {
        for (const { name, entity } of inputCatalog) {
          if (entity !== "Person" || inputMeta.dtypes[name] !== "date") continue;
          const days = Object.entries({ person_1: scenario, ...people })
            .filter(([, answers]) => isCalendarDay(answers[name]))
            .map(([id, answers]) => [id, answers[name]]);
          if (days.length) submittedFacts[name] = Object.fromEntries(days);
        }
      }
      setRunResult({
        ...data,
        missingInputs: [...missingInputs],
        submittedFacts,
        submittedInstances: runInstances,
        submittedPersonIds: Object.fromEntries([...["person_1", ...extraMembers].map((id, index) => [id, `person:1:${index + 1}`]), ...allocatedIds]),
        ...(runRoles ? { submittedRoles: runRoles } : {}),
      });
      setEditingRunInputs(false);
      trackRun("ok");
    } catch (err) {
      if (visit.current !== startedOn) return;
      if (err instanceof Error && err.name === "RunBlockedError") {
        // A refusal, not a failure: the styled run-blocked state
        // carries the API's message; no generic error on top.
        setRunBlocked(err.message);
        setRunError(null);
        trackRun("refused");
      } else {
        const timedOut =
          err instanceof DOMException &&
          (err.name === "TimeoutError" || err.name === "AbortError");
        setRunError(
          timedOut
            ? "The run timed out — the engine didn't answer. Try again."
            : err instanceof Error
              ? err.message
              : "run failed",
        );
        trackRun("error");
      }
    } finally {
      if (visit.current === startedOn) setRunning(false);
    }
  };

  // Only reads: the household stays, and running it is the visitor's choice.
  const reloadProgram = () => {
    setRunError(null);
    readAnew.current = true;
    setReloadNonce((n) => n + 1);
  };
  const runErrorNote = runError && !composeFocus && VOID_ANSWERS.has(runError) ? (
    <>
      {runError}{" "}
      <button
        type="button"
        className="status-retry"
        disabled={running}
        onClick={(event) => {
          event.stopPropagation();
          reloadProgram();
        }}
      >
        Reload the program
      </button>
    </>
  ) : runError;

  const countries = useMemo(() => countriesFromPrograms(allPrograms), [allPrograms]);
  const programs = useMemo(
    () => allPrograms.filter((item) => countryOf(item.jurisdiction) === country),
    [allPrograms, country],
  );

  useEffect(() => {
    if (!restoring.current) syncCountryToUrl(country);
  }, [country]);

  // Escape closes the topmost surface — keyboard users must never be
  // trapped in a dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (lawPopup) setLawPopup(null);
      else if (runPanelOpen) setRunPanelOpen(false);
      else if (inspected) setInspected(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lawPopup, runPanelOpen, inspected]);


  // Deep links: the address bar always reproduces the current view —
  // ?program= is the selected law, ?focus= the lens-focused rule.
  // Copying the URL is sharing; no share button needed. An inbound
  // ?focus= (which scopes the outputs on load) is left in place until
  // the user opens and closes a lens — the scoped view it created
  // outlives the load, so the link should too.
  const lensSyncedToUrl = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (program && launcherRef.current === "closed" && !restoring.current) {
      // Only a CHOSEN program earns the URL — the backdrop default
      // behind the launcher must not become a deep link.
      url.searchParams.set("program", programKey(program));
    } else if (!program && !composeFocus && !requestedProgramKey) {
      // Never strip a deep link's ?program= before it resolves.
      url.searchParams.delete("program");
    }
    if (lensFocusId) {
      url.searchParams.set("focus", lensFocusId);
      lensSyncedToUrl.current = true;
    } else if (lensSyncedToUrl.current) {
      url.searchParams.delete("focus");
      lensSyncedToUrl.current = false;
    }
    if (url.toString() !== window.location.href) {
      // Keep the entry's state: it carries the workspace's steps.
      window.history.replaceState(window.history.state, "", url.toString());
    }
  }, [program, lensFocusId, composeFocus, requestedProgramKey, launcher]);

  // Keep the country/program selection valid as the registry loads or the
  // country changes: snap to an existing country, then default to its first
  // program when none is selected.
  useEffect(() => {
    // Compose mode owns the graph; don't auto-select a package program
    // underneath it.
    if (composeFocus) return;
    if (allPrograms.length === 0) return;
    // A ?program= deep link wins once, as soon as the registry can
    // resolve it; the country snaps to the program's.
    if (requestedProgramKey) {
      const requested = allPrograms.find(
        (item) => programKey(item) === requestedProgramKey,
      );
      setRequestedProgramKey(null);
      if (requested) {
        const requestedCountry = countryOf(requested.jurisdiction);
        if (requestedCountry !== country) setCountry(requestedCountry);
        setProgram(programRefFromSummary(requested));
        return;
      }
    }
    if (!countries.includes(country)) {
      // Unknown country (bad ?country= param, or a country that lost its last
      // program): prefer US, else the first available.
      setCountry(countries.includes("us") ? "us" : countries[0]);
      return;
    }
    const selectionValid =
      program != null &&
      countryOf(program.jurisdiction) === country &&
      programs.some((item) => programKey(item) === programKey(program));
    if (!selectionValid) {
      const preferred = programs.find(
        (item) => programKey(item) === PREFERRED_DEFAULT_PROGRAM_KEY,
      );
      const next = preferred ?? programs[0];
      setProgram(next ? programRefFromSummary(next) : null);
    }
  }, [allPrograms, countries, country, programs, program, requestedProgramKey, composeFocus]);

  useEffect(() => {
    if (!program) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    // A package's metadata applies at once unless another package's
    // graph is on screen. Then it waits for its own graph, which replaces
    // that package's registry, so nodes on screen never carry another
    // package's defaults.
    const owner = programKey(program);
    let meta: InputMeta | null = null;
    const fresh = readAnew.current;
    void fetchInputMeta(program, { fresh }).then((result) => {
      if (cancelled) return;
      // What a visitor has entered goes with the list of inputs, so one that
      // couldn't be read again doesn't replace the list on screen.
      if (fresh && Object.keys(result.dtypes).length === 0) return;
      meta = result;
      if (shownGraph.current === null || shownGraph.current === owner) setInputSource(result);
    });
    fetchProgramGraph(program, { fresh })
      .then((nextGraph) => {
        if (cancelled) return;
        graphJustLoaded.current = true;
        // The package on screen keeps its registry while retry metadata is
        // pending. A resolved response replaces it, even with empty maps.
        if (shownGraph.current !== owner) setInputSource(meta ?? { dtypes: {}, defaults: {} });
        shownGraph.current = owner;
        setGraph(nextGraph);
        setRetryAttempt(0);
        if (surveyPendingRef.current || !pendingFocusRef.current) {
          // The survey IS the default view: first render shows the
          // whole law (deep links with ?focus keep their scoped view).
          surveyPendingRef.current = false;
          surveyRef.current = true;
          setFolded((current) => (current.size === 0 ? current : new Set()));
          const consumed = new Set<string>();
          for (const rule of nextGraph.rules) {
            for (const dep of rule.ruleDeps) consumed.add(dep);
          }
          const mainland = connectedToOwnOutputs(nextGraph);
          setSelectedOutputs(
            rankOutputRules(nextGraph, { includeLeaves: false })
              .filter(
                (rule) =>
                  rule.kind !== "parameter" || consumed.has(rule.legalId),
              )
              .filter((rule) => !mainland || mainland.has(rule.legalId))
              .map((rule) => rule.legalId),
          );
          return;
        }
        setSelectedOutputs((current) => {
          const focus = pendingFocusRef.current;
          if (focus) {
            // "us:statutes/7/2017/a#rule_name" targets one rule;
            // without the fragment it's a file/section prefix.
            const matched = focus.includes("#")
              ? nextGraph.rules
                  .filter((rule) => rule.legalId === focus)
                  .map((rule) => rule.legalId)
              : nextGraph.rules
                  .filter(
                    (rule) =>
                      rule.fileLegalId === focus ||
                      rule.fileLegalId.startsWith(`${focus}/`),
                  )
                  .map((rule) => rule.legalId);
            if (matched.length > 0) {
              pendingFocusRef.current = null;
              return matched.slice(0, 24);
            }
          }
          const legalIds = new Set(nextGraph.rules.map((rule) => rule.legalId));
          const retained = current.filter((id) => legalIds.has(id));
          if (retained.length > 0) return retained;
          return defaultOutputsForProgram(nextGraph);
        });
      })
      .catch((err) => {
        if (!cancelled) setError(reportLoadFailure(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program, reloadNonce]);

  // Keep the slots so a new year can settle both reads without fetching again.
  const applyRootInputs = (slots: RootInputSlot[], checked: RootInputSlot[] | undefined) => {
    setInputSource((current) => {
      const census = "slots" in current ? current.census : current;
      return withdrawMovedDefaults({ census, slots, unconfirmed: {} }, slots, checked);
    });
  };

  // The inputs read failed, so the scope applies the first readiness read
  // that lists inputs: Graph and Run then type an input alike. From there it
  // is like any applied read: a later one only withdraws its defaults.
  const applyCatalogInstead = (reads: RootReads) => {
    const { firstListed, checked } = reads;
    if (!reads.inputsFailed || reads.applied !== undefined || firstListed === undefined) return;
    reads.applied = firstListed;
    applyRootInputs(firstListed, checked);
  };

  // Compose mode: fetch the on-demand graph for the focus legal id. The
  // server narrows ownOutputs to the focus rule when a #fragment is given.
  useEffect(() => {
    if (!composeFocus) return;
    const reads: RootReads = { requests: 0, latestSuccess: 0 };
    rootReads.current = reads;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchComposedGraph(composeFocus)
      .then((composed) => {
        if (cancelled) return;
        composedGraphRef.current = composed.graph;
        openComposedGraph(composed.graph, composeFocus, entrySelectionsRef.current);
        setRetryAttempt(0);
        setComposedFiles(composed.files);
        setComposedTruncated(composed.truncated);
        // No package registry backs a composed view; the graph's own
        // input census (name + sample) is the best available registry
        // for the run panel's controls.
        setInputSource(censusInputMeta(composed.graph.inputs));
        // Runtime metadata supplies input types, choices and presentation.
        // The independent readiness read starts earlier and either can finish first.
        fetchRootInputs(fileLegalIdOf(composeFocus))
          .then((slots) => {
            if (cancelled) return;
            reads.applied = slots;
            const checked = reads.checked;
            applyRootInputs(slots, checked);
          })
          .catch(() => {
            // The independent readiness probe controls Run.
            if (cancelled) return;
            reads.inputsFailed = true;
            applyCatalogInstead(reads);
          });
      })
      .catch((err) => {
        if (!cancelled) setError(reportLoadFailure(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      rootReads.current = null;
    };
    // composeReloadNonce: the failure notice's Retry. Without it Retry
    // cleared the notice and fetched nothing.
  }, [composeFocus, composeReloadNonce, openComposedGraph]);

  // Compilation capability is independent of whether an empty household can
  // produce a result. The input catalog compiles without executing a scenario.
  const catalogFocusRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    // A new scope starts clean; a re-read of the same scope (retry, or the
    // relation set moving on the server) keeps what the user stated.
    const focusChanged = catalogFocusRef.current !== composeFocus;
    catalogFocusRef.current = composeFocus;
    setRunBlocked(null);
    setRunUnavailableReason(null);
    setRunUnavailableIssue(null);
    setRunCatalogPending(Boolean(composeFocus));
    setRunCheckFailed(false);
    if (focusChanged) {
      setComposeRunReady(null);
      setCatalogInputSlots(null);
      setRootRelations({ relations: [], mode: "convention" });
      // Every scope starts with no roles stated (relation-roles.tsx).
      setRelationRoles({});
    }
    const reads = rootReads.current;
    if (!composeFocus || !reads) return;
    let cancelled = false;
    const root = fileLegalIdOf(composeFocus);
    const request = ++reads.requests;
    fetchRootCatalog(root)
      .then((catalog) => {
        // A same-scope retry can supersede relation and readiness updates.
        // Only a newer successful catalog can supersede default confirmation.
        if (rootReads.current === reads && request > reads.latestSuccess) {
          reads.latestSuccess = request;
          reads.checked = catalog.inputs;
          if (catalog.inputs.length > 0) reads.firstListed ??= catalog.inputs;
          const applied = reads.applied;
          if (applied !== undefined) {
            setInputSource((current) => withdrawMovedDefaults(current, applied, catalog.inputs));
          } else {
            applyCatalogInstead(reads);
          }
        }
        if (cancelled) return;
        setCatalogInputSlots({ focus: composeFocus, slots: catalog.inputs, knownErrors: catalog.knownErrors });
        setRootRelations({ relations: catalog.relations, mode: catalog.relationMembership });
        if (!focusChanged) setRelationRoles((current) => reconcileRoles(current, catalog.relations));
        rememberRunCapability(root, true);
        setComposeRunReady(true);
      })
      .catch((error) => {
        if (!cancelled && error instanceof Error && error.name === "RunUnavailableError") {
          rememberRunCapability(root, false);
          setComposeRunReady(false);
          setRunUnavailableReason(error.message);
          setRunUnavailableIssue((error as Error & { issue?: string }).issue ?? null);
          // Run is gone: the corrective run error that asked for this
          // re-read no longer applies, so "Run unavailable" stands alone. A
          // newer error (another run, the partial-month guard) stays.
          const corrective = correctiveRunErrorRef.current;
          correctiveRunErrorRef.current = null;
          if (corrective !== null) setRunError((current) => (current === corrective ? null : current));
          return;
        }
        // Unavailability is not evidence that the encoding cannot execute.
        // Leave it unknown so a transient outage does not poison the cache.
        if (!cancelled) {
          setComposeRunReady(null);
          setRunCheckFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setRunCatalogPending(false);
      });
    return () => { cancelled = true; };
  }, [composeFocus, reloadNonce, catalogNonce]);
  const runAffordanceReady = !runBlocked && (composeFocus ? composeRunReady === true : packageGraphReady);
  // Keep a linked Run open through a catalog check or a retryable failure.
  const runChecking = Boolean(composeFocus) && !runBlocked && composeRunReady !== false && runCatalogPending;
  const runCheckUnanswered = Boolean(composeFocus) && !runBlocked && composeRunReady === null && runCheckFailed && !runCatalogPending;
  useEffect(() => {
    if (workspaceView === "run" && (runBlocked || (composeFocus ? composeRunReady === false : Boolean(error) && !packageGraphReady))) {
      setWorkspaceView("map");
    }
  }, [workspaceView, runBlocked, composeFocus, composeRunReady, error, packageGraphReady]);

  const outputRules = useMemo(
    () => rankOutputRules(graph, { includeLeaves: composeFocus != null }),
    [graph, composeFocus],
  );
  // Standalone pieces stay off the whole-law survey (see
  // connectedToOwnOutputs); null means "no filter".
  const mainlandIds = useMemo(
    () => (graph ? connectedToOwnOutputs(graph) : null),
    [graph],
  );
  // A parameter nobody in this package consumes is table noise from
  // a bundled federal file (Alaska maximums inside New York) — it
  // earns no card of its own.
  const relevantOutputRules = useMemo(() => {
    const consumed = new Set<string>();
    for (const rule of graph?.rules ?? []) {
      for (const dep of rule.ruleDeps) consumed.add(dep);
    }
    return outputRules.filter(
      (rule) => rule.kind !== "parameter" || consumed.has(rule.legalId),
    );
  }, [outputRules, graph]);
  const filteredOutputRules = useMemo(() => {
    const query = outputSearch.trim().toLowerCase();
    if (!query) return outputRules;
    return outputRules.filter((rule) => {
      const haystack = [
        rule.name,
        humanize(rule.name),
        rule.legalId,
        rule.dtype,
        rule.kind,
        rule.source,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [outputRules, outputSearch]);
  const parameterRules = useMemo<ParameterRule[]>(
    () =>
      (graph?.rules ?? [])
        .filter((rule) => rule.kind === "parameter")
        .map((rule) => ({
          legalId: rule.legalId,
          name: rule.name,
          fileLegalId: rule.fileLegalId,
          source: rule.source,
          sourceUrl: rule.sourceUrl,
          unit: rule.unit,
          dtype: rule.dtype,
          formula: rule.formula,
          table: rule.table,
        })),
    [graph],
  );
  // In compose mode there is no registry program; a synthetic ref keeps
  // the header and dashboard spec coherent.

  const spec = useMemo<DashboardSpec | null>(
    () =>
      effectiveProgram
        ? {
            specVersion: "0.1",
            meta: {
              title: effectiveProgram.displayName ?? effectiveProgram.programId,
            },
            program: effectiveProgram,
            period: { kind: "month", start: "2026-01-01" },
            inputs: [],
            outputs: selectedOutputs.map((legalId) => ({
              id: legalId.split("#").pop() ?? legalId,
              legalId,
              label: labelForRule(graph, legalId),
            })),
          }
        : null,
    [graph, effectiveProgram, selectedOutputs],
  );

  const selectedSet = useMemo(() => new Set(selectedOutputs), [selectedOutputs]);
  const selectedOutputRules = useMemo(
    () =>
      selectedOutputs.map((legalId) => ({
        legalId,
        label: labelForRule(graph, legalId),
      })),
    [graph, selectedOutputs],
  );
  const runModeActive = runPanelOpen || Boolean(runResult) || resultCleared;
  // The Person-entity subset, stable across member edits — the
  // member-values map must not refilter the whole catalog (and
  // invalidate every canvas card) on each keystroke.
  const personCatalog = useMemo(
    () => inputCatalog.filter((input) => input.entity === "Person"),
    [inputCatalog],
  );
  // Inputs of a per-request kind (payments): answered per instance in the
  // household composer, never on a canvas card, whose flat answer the
  // runtime would not route to any instance.
  const instanceCatalog = useMemo(
    () => inputCatalog.filter((input) => input.entity && scopeInstanceKinds.includes(input.entity)),
    [inputCatalog, scopeInstanceKinds],
  );
  // The inspector keeps its own verified defaults. A date control is
  // always blank until answered, even if only the readiness read typed it.
  const editorMeta = (name: string) => inputMeta.dtypes[name] === "date" ? inputMeta : baseInputMeta;
  const inputEditValues = useMemo(() => {
    // Every registry input is genuinely settable (grafted onto its
    // owning entity server-side) — so every one gets a live field.
    // Only in run mode: while browsing the law, cards stay read-only.
    const values: Facts = {};
    if (!runModeActive) return values;
    for (const input of inputCatalog) {
      if (input.entity && scopeInstanceKinds.includes(input.entity)) continue;
      const fromScenario = scenario[input.name];
      if (inputMeta.dtypes[input.name] === "date") {
        values[input.name] = typeof fromScenario === "string" ? fromScenario : "";
      } else if (typeof fromScenario === "number" || typeof fromScenario === "boolean") {
        values[input.name] = fromScenario;
      } else if (input.isBool) {
        values[input.name] = Boolean(scenario[input.name] ?? false);
      } else {
        values[input.name] = Number.NaN;
      }
    }
    return values;
  }, [inputCatalog, inputMeta.dtypes, scenario, runModeActive, scopeInstanceKinds]);
  // What may be called an unanswered input's default, on a card and beside
  // a result: a sample never held for the run.
  const runDefaults = useMemo(
    () => Object.fromEntries(Object.entries(inputMeta.defaults).filter(([name]) => !isUnconfirmed(inputMeta, name))),
    [inputMeta],
  );
  const inputEditCtx = useMemo(
    () => ({
      answered: new Set([
        ...Object.keys(scenario),
        // A per-request input is answered once any instance answers it.
        ...instanceCatalog
          .filter((input) => (scopeInstanceKeys[input.entity!] ?? []).some((key) => memberScenario[key]?.[input.name] !== undefined))
          .map((input) => input.name),
      ]),
      values: inputEditValues,
      // Confirmed registry defaults, so an unanswered card can say WHICH
      // value held for the run — the default applies whether or not the
      // question was asked.
      defaults: Object.fromEntries(
        Object.entries(runDefaults).filter(
          (entry): entry is [string, FactValue] =>
            typeof entry[1] === "number" || typeof entry[1] === "boolean" || isCalendarDay(entry[1]),
        ),
      ),
      // Person-level cards show every member's answer (read-only
      // beyond Person 1 — the inspector and run panel edit members).
      memberValues:
        extraMembers.length > 0 || instanceCatalog.length > 0
          ? Object.fromEntries([
              ...(extraMembers.length > 0
                ? personCatalog.map((input) => [
                    input.name,
                    [
                      { label: "P1", value: scenario[input.name] ?? null },
                      ...extraMembers.map((member) => ({
                        label: `P${member.split("_")[1] ?? "?"}`,
                        value: memberScenario[member]?.[input.name] ?? null,
                      })),
                    ],
                  ] as const)
                : []),
              // Each payment's own answer, labelled by the instance.
              ...instanceCatalog.map((input) => [
                input.name,
                (scopeInstanceKeys[input.entity!] ?? []).map((key) => ({
                  label: humanize(key),
                  value: memberScenario[key]?.[input.name] ?? null,
                })),
              ] as const),
            ])
          : undefined,
      onChange: (name: string, value: FactValue) =>
        setScenario((current) => {
          if (value === "" || (typeof value === "number" && Number.isNaN(value))) {
            // Cleared on the card — stop sending it.
            const { [name]: _dropped, ...rest } = current;
            return rest;
          }
          return { ...current, [name]: value };
        }),
    }),
    [inputEditValues, scenario, runDefaults, personCatalog, extraMembers, memberScenario, instanceCatalog, scopeInstanceKeys],
  );

  const structureTraces = useMemo(
    () => buildStructureTraces(graph, selectedOutputs),
    [graph, selectedOutputs],
  );
  // What the canvas currently shows — search results inside it fly
  // in place; results outside re-scope to their rule.
  const inScopeIds = useMemo(() => {
    const scope = new Set<string>();
    const collect = (node: TraceNode) => {
      scope.add(node.legalId);
      for (const child of node.children ?? []) collect(child);
    };
    for (const id of selectedOutputs) {
      const root = structureTraces[id];
      if (root) collect(root);
    }
    return scope;
  }, [selectedOutputs, structureTraces]);
  // The headline result: one rule's own answer. A tied file's lead rule
  // comes first, then the best ranked for what the canvas shows: the
  // summit on the full graph, the rule a lens is rooted on inside it.
  // Intermediates stay on the canvas, where the execution layer already
  // paints them; the grid never repeats them. Shared with
  // the inspector, which skips re-printing a value that already sits
  // on a results cell in the same panel. Run outputs are keyed by the
  // rule's legal-id fragment, which is not always its display name —
  // so the headline carries the legalId and every consumer resolves
  // the rule through it.
  // Several files can hold a rule of one name.
  const rulesByFragment = useMemo(() => {
    const byFragment = new Map<string, LegalId[]>();
    for (const { legalId } of graph?.rules ?? []) {
      const fragment = legalId.split("#").pop() ?? "";
      byFragment.set(fragment, [...(byFragment.get(fragment) ?? []), legalId]);
    }
    return byFragment;
  }, [graph]);
  type ResultCandidate = { name: string; legalId: string | null; size: number; value?: unknown };
  const compareResultCandidates = useCallback((a: ResultCandidate, b: ResultCandidate) => {
    // Graph ranks its in-scope summit first, then other visible rules,
    // then the rest. A lens can change which outputs are in scope. In a
    // tied file the rule on screen goes before them all.
    const priority = (id: string | null) => rulesTie && id === leadRuleId ? -1 : id && inScopeIds.has(id) ? (id === summitOutput ? 0 : 1) : 2;
    return priority(a.legalId) - priority(b.legalId) || b.size - a.size || a.name.localeCompare(b.name);
  }, [inScopeIds, summitOutput, rulesTie, leadRuleId]);
  // The one rule a bare name is read as: the rule on screen, else the best
  // ranked. A namesake's result under that name would pass for its result.
  const ruleReadAs = useCallback((name: string): LegalId | undefined => {
    const [first, ...rest] = rulesByFragment.get(name) ?? [];
    if (!first || rest.length === 0) return first;
    const rank = (legalId: LegalId) => ({ name, legalId, size: closureSizeOf(legalId) });
    return [first, ...rest].sort((a, b) => Number(b === workspaceSelectedId) - Number(a === workspaceSelectedId) || compareResultCandidates(rank(a), rank(b)))[0];
  }, [rulesByFragment, workspaceSelectedId, closureSizeOf, compareResultCandidates]);
  // Recovery and the displayed result must agree on whose value this is.
  const reportsRule = useCallback((run: RunPayload, legalId: LegalId) =>
    !!graph && hasReportableValue(recordedEvidence(graph, run, legalId)?.value) &&
    ruleReadAs(legalId.split("#").at(-1)!) === legalId, [graph, ruleReadAs]);
  // The rules this run reported a value for as their own, best first.
  const reportedRules = useMemo(() => {
    if (!runResult || !graph) return [];
    return graph.rules
      .filter(({ legalId }) => reportsRule(runResult, legalId))
      .map(({ legalId }) => ({ name: legalId.split("#").at(-1)!, legalId, size: closureSizeOf(legalId) }))
      .sort(compareResultCandidates);
  }, [runResult, graph, closureSizeOf, compareResultCandidates, reportsRule]);
  // That rule, when this run has no answer for it: Graph and Run say so,
  // and both show the best answer there is.
  const unreportedId = runResult && answerRuleId && !reportedRules.some(({ legalId }) => legalId === answerRuleId) ? answerRuleId : null;
  const ranksRules = rulesTie || Boolean(unreportedId) || (answerRuleId !== null && answerRuleId === defaultComposeRule);
  const resultHeadline = useMemo<ResultCandidate | null>(() => {
    if (!runResult) return null;
    if (ranksRules && reportedRules[0]) return reportedRules[0];
    return Object.entries(runResult.outputs)
      .filter(([name]) => !name.includes(":"))
      .flatMap(([name, value]): ResultCandidate[] => {
        const legalId = ruleReadAs(name);
        if (!legalId || !graph) return [{ name, legalId: null, size: 0, value }];
        return !ranksRules && recordedEvidence(graph, runResult, legalId) ? [{ name, legalId, size: closureSizeOf(legalId) }] : [];
      })
      .sort(compareResultCandidates)[0] ?? null;
  }, [runResult, graph, ranksRules, reportedRules, ruleReadAs, closureSizeOf, compareResultCandidates]);

  const runExplanationRootId = answerRuleId && !unreportedId ? answerRuleId : resultHeadline?.legalId ?? null;
  const fallbackNote = unreportedId && <p className="workspace-result-fallback" role="note">This run reported no value for <strong>{labelForRule(graph, unreportedId)}</strong>{runExplanationRootId && <>, so this shows <strong>{labelForRule(graph, runExplanationRootId)}</strong></>}.</p>;

  // Take me there — wherever "there" is: in-scope results fly in
  // place; out-of-scope results leave the lens and re-root on the
  // rule itself.
  const goToSearchResult = (match: {
    legalId: string;
    kind: "rule" | "parameter" | "input";
    inScope: boolean;
  }) => {
    if (match.inScope) {
      flyFromIndex(match.legalId);
      if (match.kind === "input") inspectInput(match.legalId);
      return;
    }
    // Out of the current scope (a lens narrowed the canvas, or a
    // deep link scoped it): restore the whole tree, then land on the
    // match with its path pinned alight.
    setLensTrail([]);
    savedSelection.current = null;
    surveyRef.current = true;
    // A match on a standalone piece brings its whole island on stage —
    // the user asked for it by name.
    const stage =
      mainlandIds && graph && !mainlandIds.has(match.legalId)
        ? new Set([
            ...mainlandIds,
            ...(connectedComponent(graph, [match.legalId]) ?? []),
          ])
        : mainlandIds;
    setSelectedOutputs(
      outputRules
        .filter((rule) => !stage || stage.has(rule.legalId))
        .map((rule) => rule.legalId),
    );
    setFolded((current) => (current.size === 0 ? current : new Set()));
    flyTo(match.legalId);
    if (match.kind === "input") inspectInput(match.legalId);
    else inspectRule(match.legalId);
  };
  const inspectInput = (legalId: string) => {
    const input = walkInputById.get(legalId);
    if (!input) return;
    trackNodeOpened("input");
    setInspected({
      kind: "input",
      label: input.name,
      legalId,
      source: "default",
      canExpose: false,
      value: "",
      showValues: false,
      meta: { kindLine: "Question", legalId },
    });
  };

  // A fresh graph opens on the summit — the same box every other
  // entry lands on, so no flight ever retargets mid-air.
  useEffect(() => {
    if (!graphJustLoaded.current || selectedOutputs.length === 0) return;
    graphJustLoaded.current = false;
    // Honor explicit rule and input deep links before the default root.
    const linkedId = new URL(window.location.href).searchParams.get("selection");
    const linkedRule = linkedId && graph?.rules.some((rule) => rule.legalId === linkedId);
    const linkedInput = linkedId && graph?.inputs.some((input) => input.legalId === linkedId);
    const summit = openingRuleRef.current ?? (linkedId && (linkedRule || linkedInput) ? linkedId :
      summitOutput && selectedOutputs.includes(summitOutput)
        ? summitOutput
        : selectedOutputs[0]);
    openingRuleRef.current = null;
    if (launcherRef.current === "open") {
      // Never move the camera behind the launcher — it reads as a
      // random zoom through the backdrop. Fly when the fade ends.
      // (While it is LEAVING the pick already happened: fly now, with
      // fresh state — the dismiss timer's closure would be stale.)
      pendingOpeningRef.current = summit;
      return;
    }
    setFlyTarget((current) => ({
      legalId: summit,
      nonce: (current?.nonce ?? 0) + 1,
    }));
    // The opening card: whatever the flight lands on — the summit
    // when the graph names one, else the root-first selection.
    inspectNode(summit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOutputs, summitOutput]);

  // Dissect on program/selection/lens change; unfold the executed
  // path when a run lands.
  useEffect(() => {
    const key =
      Object.keys(structureTraces).sort().join("|") +
      "::" +
      // A lens shows the chain the user asked for — it folds only
      // when the subtree is genuinely large, same rule as the map.
      "auto";
    if (foldedInitialized.current !== key) {
      foldedInitialized.current = key;
      if (restoreFoldedRef.current) {
        // A lens just closed — bring back the exact fold
        // state the user left, not a fresh dissection.
        setFolded(restoreFoldedRef.current);
        restoreFoldedRef.current = null;
      } else if (surveyRef.current) {
        // A survey just selected everything — keep it unfolded
        // instead of re-dissecting the new selection. Identity-stable:
        // a fresh empty Set would trigger a second full relayout.
        surveyRef.current = false;
        setFolded((current) => (current.size === 0 ? current : new Set()));
      } else {
        setFolded(initialCollapse(structureTraces, "auto"));
      }
    }
  }, [structureTraces, lensTrail.length]);

  // Scenario edits coalesce for 700ms before anything heavy
  // rebuilds — typing collects into one update after a pause.
  const [debouncedScenario, setDebouncedScenario] = useState(scenario);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedScenario(scenario), 700);
    return () => window.clearTimeout(timer);
  }, [scenario]);

  // Explicit runs ONLY: editing answers never fires the engine. The
  // tracker follows edits silently; once a result is on screen, any
  // change to the values marks it STALE ("values changed — Run
  // again") until the next explicit Run consumes the edits.
  useEffect(() => {
    const key = scenarioKey({
      ...debouncedScenario,
      ...flattenMemberAnswers([...extraMembers, ...Object.values(scopeInstanceKeys).flat()], memberScenario),
      ...flattenRoles(
        composeFocus && rootRelations.mode === "explicit"
          ? rolesForRun(rootRelations.relations, relationRoles, ["person_1", ...extraMembers], scopeInstanceKeys)
          : {},
      ),
    }, composeFocus ? runPeriod : null);
    if (ranScenarioKey.current === null) return; // nothing ran yet
    setResultsStale(runResult !== null && key !== ranScenarioKey.current);
  }, [debouncedScenario, extraMembers, memberScenario, runResult, relationRoles, rootRelations, composeFocus, scopeInstanceKeys, runPeriod]);

  // Execution overlay: clone the structural traces and light them
  // with the run's computed values (each rule's own, see recordedEvidence)
  // and its submitted input values.
  const liveTraces = useMemo(() => {
    if (!runResult)
      return {
        traces: structureTraces,
        executed: new Set<string>(),
      };
    // The canvas and Relationships resolve the same immutable run evidence.
    // Draft edits may mark it stale, but cannot change a previous result.
    const inputValues = new Map<string, unknown>();
    const submittedInputs = new Set<string>();
    if (graph) for (const input of graph.inputs) {
      const evidence = recordedEvidence(graph, runResult, input.legalId);
      if (evidence?.value === undefined || evidence.value === null) continue;
      const answers = typeof evidence.value === "object" ? Object.values(evidence.value) : null;
      if (answers?.length === 0) continue;
      inputValues.set(input.legalId, answers
        ? answers.map((answer) => (typeof answer === "boolean" ? (answer ? "✓" : "✗") : String(answer ?? "—"))).join(" · ")
        : evidence.value);
      if (evidence.origin === "Submitted input") submittedInputs.add(input.legalId);
    }
    const executed = new Set<string>();
    const seen = new Map<TraceNode, TraceNode>();
    const light = (node: TraceNode): TraceNode => {
      const cached = seen.get(node);
      if (cached) return cached;
      const evidence = graph && node.dtype !== "input" ? recordedEvidence(graph, runResult, node.legalId) : undefined;
      const ranValue = evidence && cardValue(evidence);
      const inputValue =
        node.dtype === "input"
          ? inputValues.get(node.legalId)
          : undefined;
      if (ranValue !== undefined || inputValue !== undefined) {
        executed.add(node.legalId);
      }
      let value: unknown = ranValue ?? inputValue;
      // The engine traces no parameters: a table shows the row the
      // run's recorded index picked.
      if (value === undefined && node.ruleKind === "parameter" && graph) {
        value = recordedTableRow(graph, runResult, node.legalId)?.value;
      }
      const next: TraceNode = {
        ...node,
        value:
          // An unanswered input's node holds the law file's sample, which
          // the run never got: its card names the default, if there is one.
          value !== undefined ? (value as TraceNode["value"]) : node.dtype === "input" ? null : node.value,
        inputSource:
          node.dtype === "input" &&
          submittedInputs.has(node.legalId)
            ? "user"
            : node.inputSource,
      };
      seen.set(node, next);
      next.children = (node.children ?? []).map(light);
      return next;
    };
    return {
      traces: Object.fromEntries(
        Object.entries(structureTraces).map(([key, node]) => [
          key,
          light(node),
        ]),
      ),
      executed,
    };
  }, [structureTraces, runResult, graph]);

  useEffect(() => {
    if (!runResult) return;
    setPlaneFresh(true);
    // Land the way the graph opens: on the top computed node. The
    // value chips resize every card, so a relayout is coming — the
    // camera cuts inside its commit and the crossfade (plane-fresh
    // scene rule) folds teleport + cut into one perceived change.
    // But when a card is already open in the inspector the user is
    // mid-thought there — answering a question from the graph must
    // not yank the camera back to the summit.
    if (leadRuleId && !inspected) {
      setFlyTarget((current) => ({
        legalId: leadRuleId,
        nonce: (current?.nonce ?? 0) + 1,
      }));
      inspectRule(leadRuleId);
    }
    const timer = window.setTimeout(() => setPlaneFresh(false), 2600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runResult]);

  const effectiveExecuted = liveTraces.executed;


  useEffect(() => {
    if (!runResult) return;
    setFolded((current) => {
      let changed = false;
      const next = new Set(current);
      for (const id of liveTraces.executed) {
        if (next.delete(id)) changed = true;
      }
      return changed ? next : current;
    });
  }, [runResult, liveTraces.executed]);



  function toggleOutput(legalId: LegalId) {
    setSelectedOutputs((current) =>
      current.includes(legalId)
        ? current.filter((id) => id !== legalId)
        : [...current, legalId],
    );
  }

  const launchRun = () => {
    // Always closes the panel — even when the answer-edit auto-run is
    // already in flight (the first press used to be swallowed by a
    // disabled button while that run finished behind the panel).
    setRunPanelOpen(false);
    setScenarioMode(true);
    if (launcher !== "closed") dismissLauncher();
    if (!running) void runScenario();
  };

  // One scenario flow, two homes: the launcher's middle screen and
  // the sidebar panel render the same staged UI.
  const answeredCount = Object.keys(scenario).length + Object.values(memberScenario).reduce((count, answers) => count + Object.keys(answers).length, 0);
  const scenarioFlowUI = (() => {
    const programPeriod = !composeFocus && packageGraphReady ? parseRunPeriod(baseInputMeta.defaultPeriod) : null;
    return (
      <>
        <HouseholdComposer
          fields={allScenarioFields}
          focus={inputFocus}
          members={extraMembers}
          canAddPeople={Boolean(composeFocus)}
          running={running}
          relationships={!composeFocus ? undefined : rootRelations.mode === "explicit"
            ? <>
                <RelationRoles
                  relations={rootRelations.relations.filter(relation => !relation.instanceEntity)}
                  members={extraMembers}
                  roles={relationRoles}
                  running={running}
                  onChange={(relation, ids) => setRelationRoles(current => ({ ...current, [relation]: ids }))}
                  inUse={leadRelations}
                  usedBy={leadRuleId ? humanize(leadRuleId.split("#").pop() ?? leadRuleId) : undefined}
                />
                <RelationTuples
                  relations={rootRelations.relations}
                  instances={scopeInstanceKeys}
                  roles={relationRoles}
                  running={running}
                  onChange={(relation, keys) => setRelationRoles(current => ({ ...current, [relation]: keys }))}
                />
              </>
            : rootRelations.relations.length === 1 ? <ConventionNote relation={rootRelations.relations[0]} /> : undefined}
          collections={composeFocus ? scopeInstanceKinds.map(kind => ({
            entity: kind,
            items: scopeInstanceKeys[kind] ?? [],
            max: MAX_KIND_INSTANCES,
            onAdd: () => setInstanceItems(current => {
              const used = new Set(current[kind] ?? []);
              for (let index = 1; index <= MAX_KIND_INSTANCES; index++) {
                const key = `${kindStem(kind)}_${index}`;
                if (!used.has(key)) return { ...current, [kind]: [...(current[kind] ?? []), key] };
              }
              return current;
            }),
            onRemove: (key: string) => {
              setInstanceItems(current => ({ ...current, [kind]: (current[kind] ?? []).filter(id => id !== key) }));
              setRelationRoles(current => Object.fromEntries(Object.entries(current).map(([relation, ids]) => [relation, ids.filter(id => id !== key)])));
              setMemberScenario(current => {
                const { [key]: removed, ...rest } = current;
                return rest;
              });
            },
          })) : []}
          onAddPerson={() => setExtraMembers(current => {
            const used = new Set(current);
            for (let index = 2; index <= 12; index++) if (!used.has(`person_${index}`)) return [...current, `person_${index}`];
            return current;
          })}
          onRemovePerson={member => {
            setExtraMembers(current => current.filter(id => id !== member));
            setRelationRoles(current => Object.fromEntries(Object.entries(current).map(([relation, ids]) => [relation, ids.filter(id => id !== member)])));
            setMemberScenario(current => {
              const { [member]: removed, ...rest } = current;
              return rest;
            });
          }}
          renderControl={(field, member) => <AnswerControl
            name={field.name}
            value={member ? memberScenario[member]?.[field.name] : scenario[field.name]}
            meta={inputMeta}
            selectClassName="scenario-field-select"
            inputClassName="scenario-field-input"
            plainDefaults
            onChange={picked => {
              const next = picked ?? statedDefault(field.name, inputMeta);
              const update = (current: Facts) => {
                const result = { ...current };
                if (next === undefined) delete result[field.name]; else result[field.name] = next;
                return result;
              };
              if (member) setMemberScenario(current => ({...current, [member]: update(current[member] ?? {})}));
              else setScenario(update);
            }}
          />}
        />
        {inputCatalog.length === 0 && (graph?.inputs.length ?? 0) > 0 && <button type="button" className="status-retry" onClick={() => setReloadNonce(n => n + 1)}>Retry loading inputs</button>}
        <div className="run-actions">
          <p className="run-assumptions">
            {programPeriod && <span>This run is for {monthInWords(programPeriod)}. </span>}
            {answeredCount} {answeredCount === 1 ? "input" : "inputs"} answered · {unansweredFacts}
          </p>
          {composeFocus && (
            <div className="run-period">
              <label htmlFor="run-period-input" className="run-period-label">Month</label>
              <input
                ref={runPeriodFieldRef}
                id="run-period-input"
                type="month"
                className="run-period-input"
                value={runPeriodText}
                placeholder="YYYY-MM"
                aria-describedby="run-period-hint"
                aria-invalid={runPeriodTextIncomplete || undefined}
                // Locked while a run is in flight, like the household's
                // answers: a late result or refusal for the month it asked
                // about must not land on a month chosen after it left.
                disabled={running}
                onChange={(event) => readRunPeriodField(event.currentTarget)}
                // Emptying a partly filled native field leaves its value ""
                // unchanged, so React fires no change: read every input
                // and the field's state on leaving it.
                onInput={(event) => readRunPeriodField(event.currentTarget)}
                onBlur={(event) => readRunPeriodField(event.currentTarget)}
              />
              <span id="run-period-hint" className="run-period-hint">{runPeriodTextIncomplete ? "type a whole month as YYYY-MM to run" : runPeriod ? "the month this run computes" : `blank runs ${monthInWords(RUNTIME_DEFAULT_MONTH)}`}</span>
            </div>
          )}
          {/* In the bar, so it's in view after the click. Each run says it anew. */}
          {runError && <p key={raised.run} className="run-error" role="alert">{runErrorNote}</p>}
          <button
            type="button"
            className="run-button"
            disabled={running || (composeFocus !== null && runPeriodTextIncomplete)}
            onClick={() => launchRun()}
          >
            {running ? "Running…" : "Run scenario"}
          </button>
        </div>
      </>
    );
  })();

  const graphKey = composeFocus ?? selectedPackageKey ?? "workspace";
  const defaultsMatchScope = shownGraph.current === (composeFocus ? `compose:${composeFocus}` : graphKey);
  const runAgainActions = (
    <>
      <button
        type="button"
        className={`results-rerun ${resultsStale ? "is-stale" : ""}`}
        disabled={running || (!composeFocus && !packageGraphReady)}
        onClick={() => void runScenario()}
      >
        {running ? "Running…" : "Run again"}
      </button>
      <button
        type="button"
        className="results-edit-inputs"
        disabled={running}
        onClick={() => { setEditingRunInputs(true); setWorkspaceView("run"); document.querySelector(".workspace-run")?.scrollIntoView({ block: "start", behavior: "instant" }); }}
        title="Reopen the full input list to add or change answers"
      >
        Edit inputs
      </button>
    </>
  );
  // The reasons stand in the results while those are on screen, else above.
  const resultOnScreen = ruleChoices.length === 0 && Boolean(runResult) && (workspaceView === "map" || (workspaceView === "run" && showRunResult));
  const openingWorkspace = launcher !== "open" && !error && (
    (!graph && (programsLoading || Boolean(composeFocus))) || loading || (workspaceView === "map" && spec && Object.keys(structureTraces).length > 0 && readyGraphKey !== graphKey)
  );
  // The picked row is gone: focus the opened rule's heading, once the
  // canvas is ready and the page is no longer inert.
  useEffect(() => {
    if (!focusPicked.current || openingWorkspace) return;
    const heading = document.querySelector<HTMLElement>(".rule-workspace:not(.workspace-rule-choice) h1");
    if (!heading) return;
    focusPicked.current = false;
    heading.focus({ preventScroll: true });
  });

  return (
    <div className="graph-viewer-root has-workspace" data-workspace-view={workspaceView} data-run-stage={showRunResult ? "result" : "inputs"} data-graph-mounted={graphMounted}>
    <CorpusLibrary
      modules={corpusModules}
      active={launcher === "open"}
      mode={launcherMode}
      onModeChange={pickLauncherMode}
      onPick={enterComposeMode}
      country={country}
      countries={countries.map((id) => ({ id, label: countryLabel(id) }))}
      onCountryChange={(next) => {
        restoring.current = false;
        setCountry(next);
      }}
    />
    {openingWorkspace && <div className="workspace-opening"><GraphLoading /></div>}
    <main className="app-shell no-sidebar" data-opening={Boolean(openingWorkspace)} aria-hidden={openingWorkspace ? true : undefined} inert={Boolean(openingWorkspace)} hidden={launcher === "open"}>

      <section className="viewer-panel">
        {/* The picker and the field are the ways IN; inside a
            subgraph the canvas itself is the navigation — no program
            dropdown, no in-subtree search box. */}
        <div className="top-controls">
          <a className="workspace-brand" href="/" aria-label="Axiom home"><img src="/logos/axiom-foundation.svg" alt="Axiom Foundation" /></a>
          {/* The way back to the field overview: the frame's own slim
              row ABOVE the plane, flush with the plane's left edge —
              compose AND program views, every host (/axiom overlay,
              standalone /axiom/graph, /app). */}
          {launcher === "closed" && (!graph || loading || graph.rules.length === 0 || ruleChoices.length > 0) && (
            <button
              type="button"
              className="back-to-overview"
              data-testid="back-to-overview"
              onClick={backToOverview}
              title="Back to the corpus overview"
            >
              ← Overview
            </button>
          )}
          {graph && launcher === "closed" && <span className="workspace-breadcrumb-scope">{composeFocus ? humanizeCitation(fileLegalIdOf(composeFocus)) : effectiveProgram?.displayName ?? "Program"}</span>}
          {/* Composed views carry no header line at all — the graph
              is its own label. Program views keep their coordinates. */}
          {!composeFocus && countries.length > 1 && (
            <div className="program-switch" data-testid="program-switch">
              <select
                className="list-state-select"
                data-testid="country-switch"
                value={country}
                onChange={(event) => {
                  restoring.current = false;
                  setCountry(event.target.value);
                }}
                aria-label="Switch country"
              >
                {countries.map((option) => (
                  <option key={option} value={option}>
                    {countryLabel(option)}
                  </option>
                ))}
              </select>
              {programs.length > 1 && (
                <select
                  className="list-state-select"
                  data-testid="program-switch-select"
                  value={program ? programKey(program) : ""}
                  onChange={(event) => {
                    const next = programs.find(
                      (item) => programKey(item) === event.target.value,
                    );
                    if (next) {
                      restoring.current = false;
                      setProgram(programRefFromSummary(next));
                    }
                  }}
                  aria-label="Switch program"
                >
                  {programs.map((item) => (
                    <option key={programKey(item)} value={programKey(item)}>
                      {displayNameForProgram(item)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {!composeFocus && (
            <span className="top-meta">
              {programsLoading
                ? "Loading programs"
                : graph
                  ? `${(effectiveProgram?.jurisdiction ?? "").toUpperCase()} · ${graph.rules.length} rules`
                  : "Loading graph"}
            </span>
          )}
          {/* The primary action ends the row it belongs to. It sits
              IN the flex line with the graph's controls rather than
              floating over the canvas beside it — one band, one
              baseline, one gap, no negative offsets to keep in sync. */}
          {ruleChoices.length > 0 ? null : runResult && !running ? (
            // A live run owns the row's end — the pill replaces the
            // Run button until the execution layer is dismissed.
            <div
              className="exec-pill"
              role="status"
              title="The execution layer is live"
            >
              <span className="exec-pill-dot" aria-hidden />
              Live
              <button type="button" onClick={() => setRunResult(null)}>
                exit
              </button>
            </div>
          ) : runAffordanceReady ? (
            <button
              type="button"
              className={`run-toggle ${resultsStale ? "is-stale" : ""}`}
              data-tour="run-scenario"
              disabled={running}
              onClick={() => setWorkspaceView("run")}
              aria-expanded={runPanelOpen}
              title="Answer the scenario's questions and execute the law"
            >
              {running ? "Running…" : "Run a scenario"}
            </button>
          ) : null}
        </div>
        {graph && !loading && graph.rules.length > 0 && launcher === "closed" && ruleChoices.length === 0 && (
          <RuleWorkspace
            explanationTrail={explanationTrail}
            onExplanationTrailChange={setExplanationTrail}
            onOverview={backToOverview}
            key={composeFocus ?? (program ? programKey(program) : "workspace")}
            graph={graph}
            rootTarget={composeFocus ? fileLegalIdOf(composeFocus) : undefined}
            selectedId={workspaceSelectedId ?? graph.rules[0]!.legalId}
            onSelect={(id) => {
              inspectNode(id);
              // A long tie's canvas starts with 24 rules: add the one that
              // holds the node opened.
              if (rulesTie && !inScopeIds.has(id)) setSelectedOutputs([...new Set([leadRuleFor(graph, id), ...selectedOutputs])]);
            }}
            view={workspaceView}
            onViewChange={(view) => {
              if (view === workspaceView) return;
              if (view === "map") {
                const target = workspaceSelectedId ?? graph.rules[0]!.legalId;
                flyTo(target, true);
              }
              setWorkspaceView(view);
              setRunPanelOpen(false);
            }}
            scopeLabel={composeFocus ? humanizeCitation(fileLegalIdOf(composeFocus)) : effectiveProgram?.displayName ?? "Program"}
            truncated={composedTruncated}
            graphNote={!composeFocus && stopsBeforeBenefit(graph, baseInputMeta.benefitRule) ? "This graph stops before the final benefit." : null}
            runReady={runAffordanceReady}
            runChecking={runChecking}
            runCheckFailed={runCheckUnanswered}
            onRetryRunCheck={() => setCatalogNonce((n) => n + 1)}
            runUnavailableReason={runBlocked ?? runUnavailableReason}
            knownErrors={catalogInputSlots?.focus === composeFocus ? catalogInputSlots.knownErrors : undefined}
            runUnavailableIssue={runUnavailableIssue}
            onRun={() => void runScenario()}
            runError={runErrorNote}
            programNote={resultOnScreen ? null : <WithheldNotes groups={reasons} className="workspace-footnote" />}
            running={running}
            members={extraMembers}
            roles={composeFocus ? (runResult?.submittedRoles ?? (rootRelations.mode === "explicit" ? rolesForRun(rootRelations.relations, relationRoles, ["person_1", ...extraMembers], scopeInstanceKeys) : undefined)) : undefined}
            run={runResult}
            renderInput={(id, selectedMember) => {
              const input = graph.inputs.find(item => item.legalId === id);
              if (!input || !(input.name in inputMeta.dtypes)) return null;
              const name = input.name;
              const unconfirmed = isUnconfirmed(inputMeta, name);
              const fallback = unconfirmed ? undefined : ownValue(inputMeta.defaults, name);
              const options = ownValue(inputMeta.options, name) as number[] | undefined;
              const labels = ownValue(inputMeta.optionLabels, name) as Record<number, string> | undefined;
              const instanceKind = input.entity && scopeInstanceKinds.includes(input.entity) ? input.entity : null;
              const members = selectedMember !== undefined ? [selectedMember] : input.entity === "Person" ? [null, ...extraMembers] : instanceKind ? scopeInstanceKeys[instanceKind] ?? [] : [null];
              if (members.length === 0) return <p className="run-hint">No {humanize(kindStem(instanceKind ?? "item"))} instances in this scenario yet. Add one on the Run tab.</p>;
              return <div className="relationship-inputs">{members.map(member => {
                const draft = ownValue(member ? memberScenario[member] : scenario, name) as FactValue | undefined;
                // As in AnswerControl: a number answers a yes/no input too.
                const effective = draft === undefined ? fallback : inputMeta.dtypes[name] === "bool" ? Boolean(draft) : draft;
                const change = (next: FactValue | undefined) => {
                  const update = (current: Facts) => {
                    const result = { ...current };
                    if (next === undefined) delete result[name]; else result[name] = next;
                    return result;
                  };
                  if (member) setMemberScenario(current => ({ ...current, [member]: update(current[member] ?? {}) }));
                  else setScenario(update);
                };
                return <label key={member ?? "household"}><span>
                  {members.length > 1 ? member ? memberLabel(member) : "Person 1" : humanize(name)}
                  {name === "application_date" && formPrompt && <><br /><small className="run-hint">{formPrompt}</small></>}
                </span>
                  {inputMeta.dtypes[name] === "date" ? (
                    <DateAnswer value={draft} onChange={change} disabled={running} />
                  ) : inputMeta.dtypes[name] === "bool" ? <select disabled={running} value={effective === true ? "true" : effective === false ? "false" : ""} onChange={event => change(event.target.value === "" ? undefined : event.target.value === "true")}>
                    {(unconfirmed || typeof effective !== "boolean") && <option value="">—</option>}<option value="false">false</option><option value="true">true</option>
                  </select> : options ? <select disabled={running} value={typeof effective === "number" ? effective : ""} onChange={event => change(event.target.value === "" ? undefined : Number(event.target.value))}>
                    {(unconfirmed || typeof effective !== "number") && <option value="">—</option>}{options.map(option => <option key={option} value={option}>{labels?.[option] ?? String(option)}</option>)}
                  </select> : <input disabled={running} type="number" step="any" value={typeof effective === "number" ? effective : ""} onChange={event => change(event.target.value === "" ? undefined : event.target.valueAsNumber)} />}
                </label>;
              })}</div>;
            }}
            scenario={scenarioFlowUI}
            graphControls={<div className="graph-controls-slot" ref={setGraphControlsSlot} />}
            valueOf={(id) => graph ? inputAwareEvidence(graph, runResult, id, runDefaults) : undefined}
            hasRun={Boolean(runResult)}
            resultCleared={resultCleared}
            showRunResult={showRunResult}
            stale={resultsStale}
          />
        )}
        <div
          aria-hidden={workspaceView !== "map" && graphMounted ? true : undefined}
          inert={workspaceView !== "map" && graphMounted}
          className={`graph-stage ${runResult ? "plane-live" : ""} ${
            planeFresh ? "plane-fresh" : ""
          }`}
        >
          {running && ruleChoices.length === 0 && (
            <div className="run-spinner" role="status" aria-label="Computing">
              <span className="run-spinner-ring" />
              <span className="run-spinner-text">computing…</span>
            </div>
          )}
          {/* A failed run must be visible even with the panel closed —
              otherwise silence reads as success. Outside Graph this stage
              is hidden (and inert once visited): Relationships and Run
              show the error themselves. */}
          {runError && ruleChoices.length === 0 && workspaceView === "map" && !runPanelOpen && !running && (
            <div
              className="run-error run-error-floating"
              role="alert"
              onClick={() => setRunError(null)}
              title="Dismiss"
            >
              {runErrorNote}
            </div>
          )}
          {error && (
            <LoadFailureNotice
              failure={error}
              attempt={retryAttempt}
              onRetry={() => {
                setRetryAttempt((n) => n + 1);
                setError(null);
                setReloadNonce((n) => n + 1);
                setComposeReloadNonce((n) => n + 1);
              }}
            />
          )}

          {loading ? (
            <div className="loading-state" />
          ) : graph && graph.rules.length === 0 && !composeFocus ? (
            // The certified-serving API answers 200 with no rules when
            // a program's artifact exists but nothing in it is
            // certified yet — a real state, not a failure. Say so
            // instead of asking for an output selection that can't
            // exist.
            (() => {
              const summary = program
                ? allPrograms.find(
                    (item) => programKey(item) === programKey(program),
                  )
                : null;
              const awaiting = summary?.outputCount;
              return (
                <div className="empty-state" role="status">
                  Nothing certified yet for this program
                  {awaiting != null && (
                    <>
                      <br />— {awaiting} outputs are not in the certified ledger yet
                    </>
                  )}
                </div>
              );
            })()
          ) : composeFocus && ruleChoices.length > 0 ? (
            <RuleChoice
              key={composeFocus}
              file={fileLegalIdOf(composeFocus)}
              rules={ruleChoices.map((id) => walkRuleById.get(id)!)}
              onPick={chooseRule}
            />
          ) : workspaceView !== "map" && !graphMounted ? null : spec && Object.keys(structureTraces).length > 0 ? (
            <InputEditContext.Provider value={inputEditCtx}>
            <InteractiveRuleGraph
              key={composeFocus ?? (program ? programKey(program) : "workspace")}
              nodeScoped
              suppressLoadingIndicator
              onReady={() => setReadyGraphKey(graphKey)}
              spec={spec}
              traces={liveTraces.traces}
              showValues={Boolean(runResult)}
              executionActive={Boolean(runResult)}
              executedLegalIds={effectiveExecuted}
              dissect="auto"
              collapsed={folded}
              onCollapsedChange={setFolded}
              flyTo={flyTarget}
              onInspect={focusNode}
              pinnedLegalId={
                inspected && "legalId" in inspected && inspected.legalId
                  ? inspected.legalId
                  : null
              }
              hoverLegalId={null}
              onPaneClear={() => setInspected(null)}
              controlsSlot={graphControlsSlot}
              onLens={openLens}
              parameterRules={parameterRules}
              selectedOutputIds={selectedSet}
            />
            </InputEditContext.Provider>
          ) : error ? null : (
            <div className="empty-state">Select at least one output to render its computation graph.</div>
          )}
        </div>

        {/* One right-docked panel is the execution home: run results on
            top, the selected node's card below, sharing one scroll —
            nothing floats over the graph itself. */}
        {ruleChoices.length === 0 && ((workspaceView === "run" && showRunResult) || (workspaceView === "map" && (runResult || resultCleared || inspected))) && (
          <aside
            ref={execPanelRef}
            className="exec-panel"
            aria-label="Run results and node details"
          >
        {workspaceView === "run" && !runResult && <section className="results-sheet"><h2>Scenario result</h2><p>{running ? "Calculating…" : "Run your scenario to see the result here."}</p></section>}
        {workspaceView === "map" && !runResult && resultCleared && (
          <section className="results-sheet" role="status">
            <div className="results-head">
              <div>
                <span className="results-eyebrow">Scenario result</span>
                <strong>{effectiveProgram?.displayName ?? "Program"}</strong>
              </div>
              <button type="button" className="results-close" onClick={() => setResultCleared(false)} aria-label="Close">
                ×
              </button>
            </div>
            <p>{running ? "Calculating…" : "The last run gave no result."}</p>
            <div className="results-actions">{runAgainActions}</div>
          </section>
        )}
        {runResult && (
          <section className="results-sheet" role="status">
            {workspaceView === "run" && resultsStale && <p className="workspace-stale">Inputs have changed. Run again to update this result.</p>}
            <div className="results-head">
              <div>
                <span className="results-eyebrow">Scenario result</span>
                {workspaceView !== "run" && <strong>{effectiveProgram?.displayName ?? "Program"}</strong>}
              </div>
              <button
                type="button"
                className="results-close"
                onClick={() => setRunResult(null)}
                aria-label="Dismiss results"
              >
                ×
              </button>
            </div>
            {fallbackNote}
            <WithheldNotes groups={reasons} className="workspace-result-fallback" />
            {dayPrompt && !dayReason && needsDay(runResult.submittedFacts) &&
              <p className="workspace-result-fallback" role="note">{dayPrompt}</p>}
            {workspaceView === "run" && !composeFocus && resultsStopBeforeBenefit(runResult, baseInputMeta.benefitRule) && <p className="workspace-result-fallback" role="note">These results stop before the final benefit.</p>}
            {workspaceView !== "run" && graph && resultHeadline?.legalId && <EvidenceConflict graph={graph} run={runResult} id={resultHeadline.legalId} />}
            {workspaceView !== "run" && <div className="results-grid">
              {(() => {
                // The cell is a door to its node on the canvas.
                if (!resultHeadline) return null;
                const { name, legalId: headlineId } = resultHeadline;
                const evidence = graph && headlineId ? recordedEvidence(graph, runResult, headlineId) : undefined;
                const value = evidence ? cardValue({ ...evidence, other: undefined }) : resultHeadline.value;
                return (
                    <div className="results-cell">
                      <span className="results-label">{headlineId ? labelForRule(graph, headlineId) : humanizeRuleName(name)}</span>
                      <span className="results-value">
                        {typeof value === "boolean"
                          ? value
                            ? "Yes"
                            : "No"
                          : typeof value === "number"
                            ? value.toLocaleString("en-US", { maximumFractionDigits: 6 })
                            : String(value ?? "—")}
                      </span>
                    </div>
                );
              })()}
            </div>}
            <p className="workspace-result-fallback" role="note">In this run, {unansweredFacts}.
              {(runResult.defaulted_inputs?.length ?? 0) > 0 && <> Unanswered facts it may have used: {[...new Set(runResult.defaulted_inputs!.map(({ name, value }) => `${humanizeRuleName(name)} (${String(value)})`))].join(", ")}.</>}
              {(runResult.missingInputs?.length ?? 0) > 0 && <> Some rules were left out, because at least one of them needs an answer for {runResult.missingInputs!.map(humanizeRuleName).join(", ")}.</>}
            </p>
            {workspaceView === "run" && graph && <>
              {runExplanationRootId ? <ResultExplanation trail={explanationTrail} onTrailChange={setExplanationTrail} key={runExplanationRootId} graph={graph} run={runResult} rootId={runExplanationRootId} stale={resultsStale} onEditInputs={() => setEditingRunInputs(true)} onRelationships={(id) => {
                inspectRule(id); setWorkspaceView("structure"); setRunPanelOpen(false);
              }} onGraph={(id) => {
                inspectRule(id); setWorkspaceView("map"); flyTo(id, true);
              }} onRead={(id) => { inspectRule(id); setWorkspaceView("read"); }} /> : <button className="workspace-button" onClick={() => setEditingRunInputs(true)}>Edit inputs</button>}
            </>}
            {workspaceView !== "run" && <div className="results-adjust" aria-label="Adjust and run again">
              {(() => {
                // Every SELECTED input, editable in place: typed values
                // show as themselves, untouched picks show their
                // registry default in the control itself — one list,
                // not an echo plus a second editor.
                const names = [...(selectedLevers ?? [])];
                for (const name of Object.keys(scenario)) {
                  if (!names.includes(name)) names.push(name);
                }
                const answered = names.map(
                  (name) =>
                    allScenarioFields.find((field) => field.name === name) ?? {
                      name,
                      label: name,
                      sample: inputMeta.defaults[name] ?? 0,
                      entity: null,
                    },
                );
                const perPage = 6;
                const pageCount = Math.max(
                  1,
                  Math.ceil(answered.length / perPage),
                );
                const page = Math.min(adjustPage, pageCount - 1);
                const fields = answered.slice(
                  page * perPage,
                  page * perPage + perPage,
                );
                return (
                  <>
              {fields.map((field) => (
                <label key={field.name} className="results-adjust-field">
                  <span>
                    {(() => {
                      // Link ONLY when the graph has a question of this
                      // exact name. An abstract knob (Monthly Earnings
                      // Per Adult) is not a node in the law graph, and
                      // it must never link to a rule that merely shares
                      // an alias name.
                      const input = (graph?.inputs ?? []).find(
                        (candidate) => candidate.name === field.label,
                      );
                      if (!input) return humanize(field.label);
                      return (
                        <button
                          type="button"
                          className="results-adjust-jump"
                          title="Find this question on the canvas"
                          onClick={() =>
                            goToSearchResult({
                              legalId: input.legalId,
                              kind: "input",
                              inScope: inScopeIds.has(input.legalId),
                            })
                          }
                        >
                          {humanize(field.label)}
                        </button>
                      );
                    })()}
                  </span>
                  <AnswerControl
                    name={field.name}
                    entity={defaultsMatchScope ? field.entity : null}
                    value={scenario[field.name]}
                    meta={editorMeta(field.name)}
                    selectClassName="results-adjust-select"
                    placeholder={`e.g. ${field.sample}`}
                    onChange={(next) =>
                      setScenario((current) => {
                        if (next === undefined) {
                          const { [field.name]: _gone, ...rest } = current;
                          return rest;
                        }
                        return { ...current, [field.name]: next };
                      })
                    }
                  />
                </label>
              ))}
              {pageCount > 1 && (
                <div
                  className="results-adjust-pager"
                  aria-label="More answered inputs"
                >
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setAdjustPage(page - 1)}
                    aria-label="Previous inputs"
                  >
                    ‹
                  </button>
                  <span>
                    {page + 1}/{pageCount}
                  </span>
                  <button
                    type="button"
                    disabled={page === pageCount - 1}
                    onClick={() => setAdjustPage(page + 1)}
                    aria-label="More inputs"
                  >
                    ›
                  </button>
                </div>
              )}
                  </>
                );
              })()}
              {/* The actions own a row of their own — the pager above
                  never pushes Run again around as pages come and go. */}
              <div className="results-actions">
                {resultsStale && (
                  <p className="results-stale" data-testid="results-stale">
                    values changed — Run again
                  </p>
                )}
                {runAgainActions}
              </div>
            </div>
            }
          </section>
        )}
        {inspected && workspaceView === "map" &&
          (() => {
            const legalId =
              "legalId" in inspected && inspected.legalId
                ? inspected.legalId
                : null;
            const rule = legalId ? (walkRuleById.get(legalId) ?? null) : null;
            const input = legalId ? (walkInputById.get(legalId) ?? null) : null;
            const consumers = inspectedConsumers;
            const meta = "meta" in inspected ? inspected.meta : undefined;
            // Node meta is built from the same graph, so the two agree;
            // the rule is simply present on more inspection paths.
            const formula = rule?.formula ?? meta?.formula ?? null;
            const rawCitation =
              meta?.citation ??
              rule?.source ??
              (legalId ? fileLegalIdOf(legalId) : null);
            // A synthetic package home is not a source — a question
            // with no citation shows no Source row rather than the
            // raw "axiom:us-ny-snap-fy-2026" id.
            const citation =
              rawCitation && !rawCitation.startsWith("axiom:")
                ? humanizeSource(rawCitation)
                : null;
            const parameterValue =
              meta?.parameterValue ??
              (rule?.kind === "parameter" && rule.formula
                ? rule.formula.replace(/\s+/g, " ").trim().slice(0, 140)
                : null);
            // The card's computed value from the live run — the same
            // number the canvas box shows, whichever door opened this
            // inspector (canvas click or flow-panel row).
            const evidence = runResult && graph && legalId ? recordedEvidence(graph, runResult, legalId) : undefined;
            const liveRaw = evidence && cardValue(evidence);
            // Who answered an input: in the run on screen, else in the form.
            const inputStanding = (runResult ? hasReportableValue(evidence?.value) : input && inputEditCtx.answered.has(input.name))
              ? "by your scenario"
              : runResult && input && ownValue(runDefaults, input.name) != null ? "by its default" : "unanswered";
            const liveValue =
              liveRaw === undefined || liveRaw === null
                ? null
                : typeof liveRaw === "boolean"
                  ? liveRaw
                    ? "Yes"
                    : "No"
                  : typeof liveRaw === "number"
                    ? liveRaw.toLocaleString("en-US", { maximumFractionDigits: 6 })
                    : String(liveRaw);
            // The provision to read: a rule's own home file. A question
            // has no home in the law (it lives in the synthetic package
            // file), so read the provision that asks it — the first
            // consumer rule housed in a statutes/regulations file.
            // Only a citation that came from the node's own `source`
            // is curated. The canvas also sets meta.citation to the
            // humanized FILE id as a display fallback — steering
            // Read-the-law by that would send every question to its
            // file head, unfocused (the #190 "no question focuses"
            // regression).
            const curatedCitation =
              meta?.citationFromSource &&
              typeof meta?.citation === "string" &&
              !meta.citation.startsWith("axiom:")
                ? meta.citation
                : null;
            const lawTarget = readableLawTarget({
              legalId,
              ruleSource: rule?.source ?? null,
              citation: citation ? rawCitation : null,
              curatedCitation,
              isQuestion: !rule,
              consumers,
            });
            // The read link carries the cited subsection — the reader
            // focuses it and clamps the rest of the section. For a
            // question the citation and spotlight rule come from the
            // consumer whose provision asks it.
            const lawHref = lawTarget
              ? axiomAppUrlForCitation(lawTarget.fileLegalId, lawTarget.citation)
              : null;
            return (
          <section
            ref={inspectorSectionRef}
            className="node-inspector"
            aria-label="Node details"
          >
            <div className="node-inspector-head">
              <button
                type="button"
                className="results-close"
                onClick={() => {
                  // In isolation the sidebar IS the mode — closing it
                  // ends the isolation and restores the map.
                  if (lensTrail.length > 0) closeLens();
                  setInspected(null);
                }}
                aria-label="Close inspector"
              >
                ×
              </button>
            </div>
            {/* A click can land here on its own (a chain too wide to
                frame isolates itself), so the way back must be in
                plain sight from the first level: the map, then every
                isolation step. */}
            {lensTrail.length > 0 && (
              <nav
                className="lens-bar lens-bar-docked"
                aria-label="Isolation trail"
              >
                <button
                  type="button"
                  className="lens-crumb lens-crumb-map"
                  onClick={() => {
                    closeLens();
                    setInspected(null);
                  }}
                  title="Leave isolation and show the whole map"
                >
                  ← Map
                </button>
                {lensTrail.map((id, index) => (
                  <button
                    type="button"
                    key={`${id}-${index}`}
                    className={`lens-crumb ${index === lensTrail.length - 1 ? "is-current" : ""}`}
                    onClick={() => jumpLens(index)}
                  >
                    {labelForRule(graph, id)}
                  </button>
                ))}
              </nav>
            )}
            <h2 className="node-inspector-title">
              {humanizeRuleName("label" in inspected ? (inspected.label ?? "") : "")}
            </h2>
            {parameterValue ? (
              <p className="parameter-value">
                {formatParameterValue(parameterValue, rule?.unit ?? null)}
              </p>
            ) : null}
            {(() => {
              // The parameter-value line above already states the
              // constant — repeating it as a "computed" value reads as
              // two different numbers waiting to disagree.
              if (parameterValue) return null;
              // Same for the headline output: its number already sits on
              // the results cell in this panel, a few lines up.
              if (runResult && legalId && resultHeadline?.legalId === legalId)
                return null;
              const cardValue =
                "value" in inspected &&
                inspected.value &&
                "showValues" in inspected &&
                inspected.showValues &&
                !input &&
                inspectedRun === runResult
                  ? inspected.value
                  : null;
              const shown = cardValue ?? liveValue;
              if (shown === null) return null;
              // Member-level rules can't be traced against the
              // household query yet — the dash is a capability gap,
              // not a computed nothing. Say so.
              const memberLevel =
                shown === "—" &&
                rule?.entity != null &&
                /person|member/i.test(rule.entity);
              return (
                <p className="node-inspector-value">
                  {shown}
                  {memberLevel && (
                    <span className="node-inspector-value-note">
                      member-level — not traced per member yet
                    </span>
                  )}
                </p>
              );
            })()}
            {runResult && graph && rule && resultHeadline?.legalId !== rule.legalId && <EvidenceConflict graph={graph} run={runResult} id={rule.legalId} />}
            {/* Answer rows stay in the open for question nodes; the
                rest of the metadata lives in the Details disclosure
                further down. */}
            {("kind" in inspected && inspected.kind === "input") || input ? (
            <dl className="node-inspector-meta">
              {"kind" in inspected && inspected.kind === "input" ? (
                <>
                  <dt>{inputStanding === "unanswered" ? "Question" : "Answered"}</dt>
                  <dd>{inputStanding}</dd>
                </>
              ) : null}
              {(() => {
                if (!input) return null;
                const shown = inspectorInputValue(
                  input.name,
                  defaultsMatchScope ? input.entity : null,
                  input.sample,
                  baseInputMeta,
                );
                return shown ? (
                  <>
                    <dt>{shown.label}</dt>
                    <dd className="node-inspector-mono">
                      {typeof shown.value === "object"
                        ? JSON.stringify(shown.value)
                        : String(shown.value)}
                    </dd>
                  </>
                ) : null;
              })()}
              {input && input.name in inputEditValues ? (
                <>
                  <dt>Your answer</dt>
                  <dd>
                    {input.entity === "Person" && extraMembers.length > 0 ? (
                      // One row per member, Person 1 included — the
                      // same uniform stack the run panel uses.
                      <div className="scenario-member-rows">
                        {[null, ...extraMembers].map((member) => (
                          <label
                            key={member ?? "person_1"}
                            className="scenario-member-row"
                          >
                            <span className="scenario-field-member">
                              {member ? memberLabel(member) : "Person 1"}
                            </span>
                            <AnswerControl
                              name={input.name}
                              entity={defaultsMatchScope ? input.entity : null}
                              value={
                                member
                                  ? memberScenario[member]?.[input.name]
                                  : scenario[input.name]
                              }
                              meta={editorMeta(input.name)}
                              dateLabel={`${humanizeRuleName(input.name)} — ${member ? memberLabel(member) : "Person 1"}`}
                              selectClassName="node-inspector-answer"
                              inputClassName="node-inspector-answer"
                              placeholder="answer…"
                              onChange={(next) =>
                                member
                                  ? setMemberScenario((current) => {
                                      const answers = {
                                        ...(current[member] ?? {}),
                                      };
                                      if (next === undefined) {
                                        delete answers[input.name];
                                      } else {
                                        answers[input.name] = next;
                                      }
                                      return {
                                        ...current,
                                        [member]: answers,
                                      };
                                    })
                                  : setScenario((current) => {
                                      if (next === undefined) {
                                        const cleaned = { ...current };
                                        delete cleaned[input.name];
                                        return cleaned;
                                      }
                                      return {
                                        ...current,
                                        [input.name]: next,
                                      };
                                    })
                              }
                            />
                          </label>
                        ))}
                      </div>
                    ) : (
                      <AnswerControl
                        name={input.name}
                        entity={defaultsMatchScope ? input.entity : null}
                        value={scenario[input.name]}
                        meta={editorMeta(input.name)}
                        dateLabel={humanizeRuleName(input.name)}
                        selectClassName="node-inspector-answer"
                        inputClassName="node-inspector-answer"
                        placeholder="answer…"
                        onChange={(next) =>
                          setScenario((current) => {
                            if (next === undefined) {
                              const cleaned = { ...current };
                              delete cleaned[input.name];
                              return cleaned;
                            }
                            return { ...current, [input.name]: next };
                          })
                        }
                      />
                    )}
                  </dd>
                </>
              ) : null}
                          </dl>
            ) : null}
            {/* The local lens: this rule as a one-hop graph — built
                from on the left, used by on the right, wires converging
                into the center. Same left-to-right flow as the canvas,
                without the canvas's crowd. When a run is live every
                card carries its value. */}
            {(rule &&
              (rule.ruleDeps.length > 0 || rule.inputDeps.length > 0)) ||
            consumers.length > 0 ? (
              (() => {
                const miniValue = (id: string): string | null => {
                  const raw = graph ? inputAwareEvidence(graph, runResult, id, runDefaults) : undefined;
                  if (raw === undefined || raw === null) return null;
                  if (typeof raw === "boolean")
                    return raw ? "✓ true" : "✗ false";
                  if (typeof raw === "number")
                    return raw.toLocaleString("en-US", { maximumFractionDigits: 6 });
                  // One answer for each person.
                  return String(typeof raw === "object" ? cardValue({ value: raw, origin: "" }) : raw);
                };
                const deps = [
                  ...(rule?.ruleDeps ?? []).map((depId) => ({
                    id: depId,
                    label: humanizeRuleName(
                      walkRuleById.get(depId)?.name ??
                        depId.split("#").pop() ??
                        depId,
                    ),
                    kind: "rule" as const,
                    value: miniValue(depId),
                    hint: "Descend to this rule on the canvas",
                    onClick: () => flyFromIndex(depId),
                  })),
                  ...(rule?.inputDeps ?? []).map((depId) => {
                    const bareName =
                      walkInputById.get(depId)?.name ??
                      (depId.split("#").pop() ?? depId).split(".").pop() ??
                      depId;
                    // The engine doesn't trace inputs, so the trace
                    // never carries a value here — the scenario is the
                    // truth for answered ones; unanswered ones ran on
                    // their registry default, and the run says so.
                    const fromScenario =
                      runResult?.submittedFacts?.[bareName];
                    const format = (raw: number | boolean) =>
                      typeof raw === "boolean"
                        ? raw
                          ? "✓ true"
                          : "✗ false"
                        : raw.toLocaleString("en-US", { maximumFractionDigits: 6 });
                    const fallback = runDefaults[bareName];
                    const answered =
                      miniValue(depId) ??
                      (typeof fromScenario === "string" ? fromScenario
                        : typeof fromScenario === "number" || typeof fromScenario === "boolean"
                          ? format(fromScenario)
                          : null);
                    return {
                    id: depId,
                    label: humanizeRuleName(bareName),
                    kind: "question" as const,
                    value:
                      answered ??
                      (runResult
                        ? typeof fallback === "number" ||
                          typeof fallback === "boolean" || isCalendarDay(fallback)
                          ? String(fallback)
                          : "Not reported"
                        : null),
                    valueTone:
                      answered === null && runResult
                        ? ("muted" as const)
                        : undefined,
                    hint: "Fly to this question on the canvas",
                    onClick: () => {
                      flyFromIndex(depId);
                      inspectInput(depId);
                    },
                  };
                  }),
                ];
                const uses = consumers.map((consumer) => ({
                  id: consumer.legalId,
                  label: humanizeRuleName(consumer.name),
                  kind: "rule" as const,
                  value: miniValue(consumer.legalId),
                  hint: inScopeIds.has(consumer.legalId)
                    ? "Climb to this rule on the canvas"
                    : "Expand the canvas up to this rule",
                  onClick: () =>
                    inScopeIds.has(consumer.legalId)
                      ? flyFromIndex(consumer.legalId)
                      : expandLensTo(consumer.legalId),
                }));
                return (
                  <InspectorMiniGraph
                    center={{
                      label: humanizeRuleName(
                        "label" in inspected ? (inspected.label ?? "") : "",
                      ),
                      value: legalId ? miniValue(legalId) : null,
                    }}
                    deps={deps}
                    consumers={uses}
                  />
                );
              })()
            ) : null}
            {/* Reference details and formula stay visible beside the graph. */}
            {graph && legalId && rule?.table && (
              <ParameterTableView
                table={rule.table}
                unit={rule.unit}
                selectedKey={runResult ? recordedTableRow(graph, runResult, legalId)?.key : null}
                stale={resultsStale}
              />
            )}
            {legalId && <NodeMetadata key={legalId} id={legalId} entry={rule ?? input ?? graph?.relations.find(item => item.legalId === legalId) ?? {}} />}
            {/* The formula reads best beside the rules it combines, which
                is what Relationships lays out — link there, don't repeat it. */}
            {formula && rule?.kind !== "parameter" ? (
              <button type="button" className="node-inspector-link" onClick={() => setWorkspaceView("structure")}>View formula →</button>
            ) : null}
            {"kind" in inspected &&
            inspected.kind === "input" &&
            input &&
            input.name in inputEditValues ? (
              <button
                type="button"
                className="node-inspector-lens"
                disabled={running || (!composeFocus && !packageGraphReady)}
                onClick={() => void runScenario()}
              >
                {running ? "Running…" : "Run with these values"}
              </button>
            ) : null}
            {lawHref ? (
              <button type="button" className="node-inspector-link" data-testid="read-the-law" onClick={() => setWorkspaceView("read")}>Read the law →</button>
            ) : null}
          </section>
            );
          })()}
          </aside>
        )}
      </section>
    </main>
    {lawPopup && (
      <div
        className="law-popup-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="The law at this node"
        onClick={() => setLawPopup(null)}
      >
        <div className="law-popup" onClick={(event) => event.stopPropagation()}>
          <div className="law-popup-head">
            <span>The law at this node</span>
            <button
              type="button"
              className="results-close"
              onClick={() => setLawPopup(null)}
              aria-label="Close"
            >
              ×
            </button>
          </div>
          <iframe src={lawPopup} title="Provision text" />
        </div>
      </div>
    )}
    </div>
  );
}

function buildStructureTraces(
  graph: ProgramGraph | null,
  outputIds: LegalId[],
): Record<string, TraceNode> {
  if (!graph) return {};

  const rulesById = new Map(graph.rules.map((rule) => [rule.legalId, rule]));
  const inputsById = new Map(graph.inputs.map((input) => [input.legalId, input]));
  const relationsById = new Map(graph.relations.map((relation) => [relation.legalId, relation]));
  const cache = new Map<LegalId, TraceNode>();

  function nodeFor(legalId: LegalId, stack: Set<LegalId> = new Set()): TraceNode {
    const cached = cache.get(legalId);
    if (cached) return cached;

    const rule = rulesById.get(legalId);
    if (rule) {
      // A scalar parameter's value IS its formula constant. The engine
      // only traces derived rules, so without this the run view shows
      // "—" where the statute's own number belongs (the 0.009 on the
      // Additional Medicare rate). Table-shaped parameters keep null.
      const literal =
        rule.kind === "parameter" && rule.formula
          ? rule.formula.trim()
          : null;
      const parameterValue =
        literal && /^-?[\d_]+(\.\d+)?$/.test(literal)
          ? Number(literal.replace(/_/g, ""))
          : null;
      const trace: TraceNode = {
        legalId: rule.legalId,
        label: rule.name,
        ruleKind: rule.kind,
        value: parameterValue,
        dtype: traceDtype(rule.dtype),
        source: rule.source ?? undefined,
        sourceUrl: rule.sourceUrl ?? null,
        formula: rule.formula ?? null,
        children: [],
      };
      cache.set(legalId, trace);
      if (!stack.has(legalId)) {
        const nextStack = new Set(stack).add(legalId);
        trace.children = [
          ...rule.ruleDeps,
          ...rule.inputDeps,
          ...rule.relationDeps,
        ].map((depId) => nodeFor(depId, nextStack));
      }
      return trace;
    }

    const input = inputsById.get(legalId);
    if (input) {
      // No `source`: a question has no legal citation of its own —
      // homeFile covers the display fallback, and a fake source here
      // would masquerade as a curated citation in Read-the-law
      // targeting (the "no question focuses" regression).
      const trace: TraceNode = {
        legalId: input.legalId,
        label: input.name,
        value: scalarSample(input.sample),
        dtype: "input",
        inputSource: "default",
        homeFile: input.fileLegalId,
        children: [],
      };
      cache.set(legalId, trace);
      return trace;
    }

    const relation = relationsById.get(legalId);
    if (relation) {
      const trace: TraceNode = {
        legalId: relation.legalId,
        label: relation.name,
        value: null,
        dtype: "input",
        inputSource: "default",
        homeFile: relation.fileLegalId,
        children: [],
      };
      cache.set(legalId, trace);
      return trace;
    }

    const trace: TraceNode = {
      legalId,
      label: legalId.split("#").pop()?.replace(/^(input|relation)\./, "") ?? legalId,
      value: null,
      dtype: "input",
      inputSource: "default",
      children: [],
    };
    cache.set(legalId, trace);
    return trace;
  }

  return Object.fromEntries(
    outputIds
      .filter((legalId) => rulesById.has(legalId))
      .map((legalId) => [legalId, nodeFor(legalId)]),
  );
}

/** The visitor-facing form of a failed load. The original error goes to
 *  the console, where support can read the status, code and request id. */
function reportLoadFailure(error: unknown): LoadFailure {
  const failure = toLoadFailure(error);
  console.warn("[axiom] load failed", failure.reference ?? "", error);
  return failure;
}

function traceDtype(dtype: string | null): TraceNode["dtype"] {
  const normalized = (dtype ?? "").toLowerCase();
  if (normalized === "judgment") return "judgment";
  if (normalized === "boolean" || normalized === "bool") return "boolean";
  if (normalized === "integer") return "integer";
  if (normalized === "date") return "date";
  if (normalized === "string" || normalized === "text") return "string";
  return "decimal";
}

function scalarSample(value: unknown): TraceNode["value"] {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return null;
}

function rankOutputRules(
  graph: ProgramGraph | null,
  options: { includeLeaves?: boolean } = {},
): RuleNode[] {
  if (!graph) return [];
  const terminal = new Set(graph.terminalOutputs);
  return graph.rules
    // Composed graphs are views of partial encodings, where a rule with
    // no resolved deps (a leaf constant) is still worth selecting.
    .filter((rule) =>
      options.includeLeaves ? Boolean(rule.formula?.trim()) : isGraphableOutputRule(rule),
    )
    .map((rule) => ({
      rule,
      score:
        (terminal.has(rule.legalId) ? 100 : 0) +
        (/eligible|eligibility/i.test(rule.name) ? 30 : 0) +
        (/allotment|benefit|amount|award|allowance|deduction/i.test(rule.name) ? 25 : 0) +
        (/universal_credit_award_amount/i.test(rule.name) ? 40 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.rule.name.localeCompare(b.rule.name))
    .map(({ rule }) => rule);
}

function isGraphableOutputRule(rule: RuleNode): boolean {
  if (rule.kind !== "derived") return false;
  if (!rule.formula?.trim()) return false;
  return (
    rule.ruleDeps.length > 0 ||
    rule.inputDeps.length > 0 ||
    rule.relationDeps.length > 0
  );
}

function labelForRule(graph: ProgramGraph | null, legalId: LegalId): string {
  const rule = graph?.rules.find((candidate) => candidate.legalId === legalId);
  return humanizeRuleName(rule?.name ?? legalId.split("#").pop() ?? legalId);
}

function humanize(value: string): string {
  return humanizeRuleName(
    value
      .replace(/^snap_/, "")
      .replace(/^universal_credit_/, "UC "),
  );
}

/** Member answers folded into a flat record for scenario-identity
 *  keys. Membership itself dirties the key — an added person with no
 *  answers still changes the household. */
function flattenMemberAnswers(
  members: string[],
  memberScenario: Record<string, Facts>,
): Facts {
  const flat: Facts = {};
  for (const member of members) {
    flat[`${member}:__present`] = true;
    for (const [name, value] of Object.entries(memberScenario[member] ?? {})) {
      flat[`${member}:${name}`] = value;
    }
  }
  return flat;
}

/** "person_3" → "Person 3" — ids are stable across removals, so the
 *  label follows the id, not the position. */
function memberLabel(id: string): string {
  return humanize(id);
}

// ── Input picker computation outline ──
// The run panel's input list rendered as the law's own dependency
// tree. Shared inputs appear under every branch that consumes them —
// the point of the structure.

interface OutlineInputRow {
  name: string;
  legalId: string;
  fileLegalId: string;
  entity: string | null;
  isBool: boolean;
  sample: number | boolean;
}

interface OutlineNode {
  id: string;
  label: string;
  inputs: OutlineInputRow[];
  children: OutlineNode[];
  /** Distinct answerable questions in this subtree. */
  count: number;
}

/** Distinct input names in a subtree — shared by the outline builder
 *  and the picker's pruned view so the two counts can't drift. */
function collectOutlineInputNames(
  node: { inputs: OutlineInputRow[]; children: OutlineNode[] },
  names: Set<string>,
): void {
  node.inputs.forEach((row) => names.add(row.name));
  node.children.forEach((child) => collectOutlineInputNames(child, names));
}

function InputOutlineBranch({
  node,
  depth,
  pathKey,
  defaultOpen,
  searching,
  openOverrides,
  onToggle,
  onAdd,
}: {
  node: OutlineNode;
  depth: number;
  /** Slash-joined ancestor ids — a DAG node recurs under several
   *  parents, so expansion state keys on the occurrence, not the id. */
  pathKey: string;
  defaultOpen?: boolean;
  searching: boolean;
  openOverrides: Map<string, boolean>;
  onToggle: (key: string, fallback: boolean) => void;
  onAdd: (name: string) => void;
}) {
  // Branches are open unless the visitor (or the synthetic "other
  // definitions" wrapper) says otherwise — the outline shows itself.
  const fallbackOpen = defaultOpen ?? true;
  // A live search overrides stored collapses — hidden matches would
  // read as "no results".
  const isOpen = searching
    ? true
    : (openOverrides.get(pathKey) ?? fallbackOpen);
  return (
    <div
      className="run-outline-branch"
      style={{ "--outline-depth": depth } as React.CSSProperties}
    >
      <button
        type="button"
        className="run-outline-head"
        aria-expanded={isOpen}
        onClick={() => onToggle(pathKey, fallbackOpen)}
      >
        <span className="run-outline-caret" aria-hidden>
          {isOpen ? "▾" : "▸"}
        </span>
        <span className="run-outline-name">{node.label}</span>
      </button>
      {isOpen && (
        <div className="run-outline-body">
          {node.inputs.map((row) => (
            <button
              type="button"
              key={row.legalId}
              className="run-picker-row is-lever"
              title="Add to your answers"
              onClick={() => onAdd(row.name)}
            >
              <span className="run-picker-icon">＋</span>
              <span className="run-picker-name">{humanize(row.name)}</span>
            </button>
          ))}
          {node.children.map((child) => (
            <InputOutlineBranch
              key={`${pathKey}/${child.id}`}
              node={child}
              depth={depth + 1}
              pathKey={`${pathKey}/${child.id}`}
              searching={searching}
              openOverrides={openOverrides}
              onToggle={onToggle}
              onAdd={onAdd}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The input registry. `unconfirmed` marks inputs without a default, census
 * samples and defaults withdrawn after conflicting catalog reads.
 */
type InputMeta = RuntimeInputMeta & {
  presentation?: Record<string, { category?: string; order?: number; label?: string }>;
};

type RootInputSource = {
  census: InputMeta;
  slots: RootInputSlot[];
  /** Catalog disagreements stay withdrawn across changes of month. */
  unconfirmed: Record<string, true>;
};

/** Own keys only: an input may be named `constructor`. */
function ownValue(record: Record<string, unknown> | undefined, key: string): unknown {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Whether a name's registry value may not be called its default: there is
 *  none, it is a sample, two reads disagree on it, or several entities share
 *  the name. */
function isUnconfirmed(meta: Pick<InputMeta, "unconfirmed" | "defaultEntities" | "placeholders">, name: string): boolean {
  return ownValue(meta.unconfirmed, name) === true || meta.defaultEntities?.get(name) === null || ownValue(meta.placeholders, name) !== undefined;
}

/** A composed view's registry before the runtime catalog loads. */
export function censusInputMeta(
  inputs: { name: string; sample?: unknown }[],
): InputMeta {
  const dtypes: Record<string, string> = {};
  const defaults: Record<string, unknown> = {};
  const unconfirmed: Record<string, true> = {};
  for (const input of inputs) {
    if (Object.hasOwn(dtypes, input.name)) continue;
    // Until runtime metadata arrives, use only the sample's actual type.
    dtypes[input.name] = typeof input.sample === "boolean" ? "bool" : "number";
    defaults[input.name] = input.sample;
    unconfirmed[input.name] = true;
  }
  return { dtypes, defaults, unconfirmed };
}

/** The year a file's run computes. A blank month is the runtime's own one. */
function rootInputYear(period: string | null): number {
  return Number((period ?? RUNTIME_DEFAULT_MONTH).slice(0, 4));
}

/** Without a year, return the ordinary default for catalog comparisons. */
function settledRootDefault(slot: RootInputSlot, year?: number): RootInputSlot["default"] {
  if (slot.required || slot.no_default || slot.default == null) return undefined;
  // A conditional 0 depends on other answers in ways the catalog doesn't describe.
  if (slot.dtype === "bool") {
    const { default_when_unmentioned_from: first, default_when_unmentioned_until: last } = slot;
    if (slot.default_when_unmentioned === true && year !== undefined &&
      (first == null || year >= first) && (last == null || year <= last)) return true;
    return Boolean(slot.default);
  }
  if (slot.dtype === "integer" || slot.dtype === "decimal") return Number(slot.default) || 0;
  return slot.default;
}

/** A disagreement may only show up after the visitor changes the year. */
function sameRootDefault(a: RootInputSlot, b: RootInputSlot): boolean {
  const ordinary = settledRootDefault(a);
  if (ordinary !== settledRootDefault(b)) return false;
  if (a.dtype !== "bool" || ordinary !== false) return true;
  if (a.default_when_unmentioned !== true) return b.default_when_unmentioned !== true;
  return b.default_when_unmentioned === true &&
    a.default_when_unmentioned_from === b.default_when_unmentioned_from &&
    a.default_when_unmentioned_until === b.default_when_unmentioned_until;
}

/** The registry once the runtime catalog's slots replace census samples. */
export function withRuntimeInputs(
  current: InputMeta,
  slots: RootInputSlot[],
  year = rootInputYear(null),
): InputMeta {
  const defaultEntities = new Map<string, string | null>();
  const seen = new Map<string, RootInputSlot>();
  const merged = {
    dtypes: { ...current.dtypes },
    defaults: { ...current.defaults },
    defaultEntities,
    unconfirmed: { ...current.unconfirmed },
    options: { ...current.options },
    optionLabels: { ...current.optionLabels },
    presentation: { ...current.presentation },
    placeholders: {} as Record<string, string>,
  };
  for (const slot of slots) {
    merged.presentation[slot.name] = { label: slot.label, category: slot.category, order: slot.order };
    const numeric = slot.dtype === "integer" || slot.dtype === "decimal";
    if (slot.dtype !== "bool" && slot.dtype !== "date" && !numeric) continue;
    // As in fetchInputMeta: an unchanged repeat of a name leaves it clear.
    const earlier = seen.get(slot.name);
    const clear = !earlier || (defaultEntities.get(slot.name) === slot.entity &&
      earlier.dtype === slot.dtype && sameRootDefault(earlier, slot));
    defaultEntities.set(slot.name, clear ? slot.entity : null);
    seen.set(slot.name, slot);
    merged.defaults[slot.name] = settledRootDefault(slot, year);
    if (merged.defaults[slot.name] === undefined) merged.unconfirmed[slot.name] = true;
    else delete merged.unconfirmed[slot.name];
    if (slot.dtype === "bool" || slot.dtype === "date") {
      merged.dtypes[slot.name] = slot.dtype;
    } else {
      merged.dtypes[slot.name] =
        slot.dtype === "integer" ? "integer" : "number";
      // Only explicit metadata defines the full set of choices.
      delete merged.options[slot.name];
      delete merged.optionLabels[slot.name];
      if (slot.choices?.length) {
        merged.options[slot.name] = slot.choices.map(choice => choice.value);
        merged.optionLabels[slot.name] = Object.fromEntries(slot.choices.map(choice => [choice.value, choice.label]));
      } else if (merged.defaults[slot.name] === 1) {
        // The runtime starts counts, divisors and some rates at 1. Nobody has
        // said so, and nobody would notice: the run waits for the number.
        merged.placeholders[slot.name] = "Enter a number";
      }
    }
  }
  return merged;
}

/**
 * Run uses the ready catalog's types and choices. An unchanged control
 * keeps its applied default. A default the two reads disagree on stays
 * unconfirmed.
 */
function withRunCatalog(applied: InputMeta, slots: RootInputSlot[], year: number): InputMeta {
  const checked = withRuntimeInputs(applied, slots, year);
  // No first read, so nothing to disagree with.
  if (!applied.defaultEntities) return checked;
  for (const { name } of slots) {
    if (isUnconfirmed(applied, name)) checked.unconfirmed![name] = true;
    if (!applied.defaultEntities.has(name) || checked.dtypes[name] !== applied.dtypes[name]) continue;
    const before = (ownValue(applied.options, name) ?? []) as number[];
    const after = (ownValue(checked.options, name) ?? []) as number[];
    if (before.length === after.length && before.every((option, index) => option === after[index])) {
      checked.defaults[name] = applied.defaults[name];
    }
  }
  return checked;
}

function rootSlotsByName(slots: RootInputSlot[]): Map<string, RootInputSlot[]> {
  const groups = new Map<string, RootInputSlot[]>();
  for (const slot of slots) {
    const group = groups.get(slot.name);
    if (group) group.push(slot);
    else groups.set(slot.name, [slot]);
  }
  return groups;
}

/**
 * Marks names unconfirmed when the two catalog reads differ. A successful
 * empty read withdraws every applied name. The inspector falls back to its
 * node sample, blank number fields lose the hint or value, selects start
 * at "—", and canvas cards name no value.
 */
export function withdrawMovedDefaults<T extends Pick<InputMeta, "unconfirmed">>(
  current: T,
  applied: RootInputSlot[],
  checked: RootInputSlot[] | undefined,
): T {
  if (checked === undefined) return current;
  const before = rootSlotsByName(applied);
  const after = rootSlotsByName(checked);
  const moved = [...new Set([...before.keys(), ...after.keys()])].filter((name) => {
    const appliedSlots = before.get(name);
    const checkedSlots = after.get(name);
    if (!appliedSlots || !checkedSlots || appliedSlots.length !== checkedSlots.length) return true;
    // Preserve same-name order because the last slot that writes a default wins.
    return appliedSlots.some((slot, index) => {
      const latest = checkedSlots[index];
      return slot.entity !== latest.entity || slot.dtype !== latest.dtype ||
        !sameRootDefault(slot, latest);
    });
  });
  if (moved.length === 0) return current;
  const unconfirmed = { ...current.unconfirmed };
  for (const name of moved) unconfirmed[name] = true;
  return { ...current, unconfirmed };
}

/** The applied slots and latest successful readiness read for one scope visit. */
type RootReads = {
  requests: number;
  latestSuccess: number;
  /** The inputs read failed, so `firstListed` is applied instead. */
  inputsFailed?: boolean;
  /** The first successful readiness read that lists any input. */
  firstListed?: RootInputSlot[];
  applied?: RootInputSlot[];
  checked?: RootInputSlot[];
};

type DefaultMeta = Pick<InputMeta, "defaults" | "defaultEntities" | "unconfirmed">;

/** The runtime default named by the inspector and blank numeric hint. */
function confirmedInputDefault(
  name: string,
  entity: string | null | undefined,
  meta: DefaultMeta,
): unknown {
  if (entity == null || meta.defaultEntities?.get(name) !== entity ||
    isUnconfirmed(meta, name)) return undefined;
  return ownValue(meta.defaults, name);
}

/** An unconfirmed input can still show its own graph sample. */
export function inspectorInputValue(
  name: string,
  entity: string | null | undefined,
  sample: unknown,
  meta: DefaultMeta,
) {
  const confirmed = confirmedInputDefault(name, entity, meta);
  if (confirmed != null) return { label: "Default", value: confirmed };
  if (sample != null) return { label: "Sample", value: sample };
  return undefined;
}

/**
 * The value a Run form select shows as its default option. That form shows
 * the bare value, so a visitor who picks it has answered, and the run must
 * send it. A default that no single catalog slot confirms, or that is not
 * one of the input's choices, stays unanswered.
 */
function statedDefault(name: string, meta: InputMeta): number | boolean | undefined {
  if (ownValue(meta.unconfirmed, name) === true || meta.defaultEntities?.get(name) === null) return undefined;
  const fallback = ownValue(meta.defaults, name);
  if (ownValue(meta.dtypes, name) === "date") return undefined;
  if (ownValue(meta.dtypes, name) === "bool") return Boolean(fallback);
  const domain = ownValue(meta.options, name) as number[] | undefined;
  return typeof fallback === "number" && domain?.includes(fallback) ? fallback : undefined;
}

/**
 * The one control for answering a scenario input, typed by the input
 * registry: bools are a two-option select, the default (named) and its
 * opposite; closed domains are selects over the statute's own values;
 * dates start blank in a calendar field. A blank non-plain number field
 * names a finite, nonzero, confirmed default in its placeholder.
 * A plain number field uses its numeric default when unanswered.
 * An unconfirmed value is never shown as the default: selects offer every
 * answer after "—", and a plain number field stays blank.
 * `undefined` from onChange means "back to the default" — the caller
 * removes the entry from the scenario, except the Run form, which keeps
 * a stated default.
 */
export function AnswerControl({
  name,
  entity,
  value,
  meta,
  onChange,
  selectClassName,
  inputClassName,
  dateLabel,
  placeholder,
  plainDefaults = false,
}: {
  name: string;
  entity?: string | null;
  value: FactValue | undefined;
  meta: InputMeta;
  onChange: (value: FactValue | undefined) => void;
  selectClassName?: string;
  inputClassName?: string;
  dateLabel?: string;
  placeholder?: string;
  plainDefaults?: boolean;
}) {
  // Own keys only, as in `ownValue`: an input may be named `constructor`.
  const dtype = ownValue(meta.dtypes, name);
  if (dtype === "date") {
    return <DateAnswer value={value} onChange={onChange} className={inputClassName} label={dateLabel} />;
  }
  const unconfirmed = isUnconfirmed(meta, name);
  const fallback = unconfirmed ? undefined : ownValue(meta.defaults, name);
  if (dtype === "bool") {
    // Two options only: the default (named) and its opposite — a
    // separate "false" when the default IS false would be the same
    // answer twice. Explicitly picking the default value collapses
    // into "default".
    const presumed = unconfirmed ? undefined : Boolean(fallback);
    // A number typed while the card still asked for one stays the answer.
    // The runtime reads any number but 0 as true, so the card shows that.
    const answer = value === undefined ? undefined : Boolean(value);
    return (
      <select
        className={selectClassName}
        value={answer === undefined || answer === presumed ? "" : String(answer)}
        onChange={(event) =>
          onChange(
            event.target.value === ""
              ? undefined
              : event.target.value === "true",
          )
        }
      >
        <option value="">{presumed === undefined ? "—" : plainDefaults ? String(presumed) : `default — ${String(presumed)}`}</option>
        {[false, true].filter((option) => option !== presumed).map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}
      </select>
    );
  }
  const domain = ownValue(meta.options, name) as number[] | undefined;
  const labels = ownValue(meta.optionLabels, name) as Record<number, string> | undefined;
  if (domain) {
    // Same rule for closed domains: the default's own entry folds into
    // the "default" option instead of appearing twice.
    const presumed = unconfirmed ? undefined : Number(fallback) || 0;
    return (
      <select
        className={selectClassName}
        value={
          value === undefined || value === presumed ? "" : String(value)
        }
        onChange={(event) =>
          onChange(
            event.target.value === ""
              ? undefined
              : Number(event.target.value),
          )
        }
      >
        <option value="">{presumed === undefined ? "—" : plainDefaults ? (labels?.[presumed] ?? String(presumed)) : `default — ${(labels?.[presumed] ?? String(presumed))}`}</option>
        {domain
          .filter((option) => option !== presumed)
          .map((option) => (
            <option key={option} value={String(option)}>
              {(labels?.[option] ?? String(option))}
            </option>
          ))}
      </select>
    );
  }
  // The runtime can presume 1 for a rate or wage multiplied inside a
  // comparison. A blank non-plain field names a finite, nonzero,
  // confirmed default and otherwise keeps the caller's placeholder.
  const confirmed = confirmedInputDefault(name, entity, meta);
  const hint = ownValue(meta.placeholders, name) as string | undefined;
  const presumedNumber =
    typeof confirmed === "number" && Number.isFinite(confirmed) && confirmed !== 0
      ? confirmed
      : null;
  return (
    <input
      type="number"
      className={inputClassName}
      step={dtype === "integer" ? 1 : "any"}
      title={hint}
      placeholder={hint ? "needed" : presumedNumber !== null && !plainDefaults ? `default — ${presumedNumber}` : placeholder}
      value={typeof value === "number" ? String(value) : plainDefaults && typeof fallback === "number" ? String(fallback) : ""}
      onChange={(event) =>
        onChange(
          event.target.value === ""
            ? undefined
            : Number(event.target.value),
        )
      }
    />
  );
}

/**
 * Rules weakly connected to the law's own outputs. Everything else is
 * a standalone piece — other-territory tables bundled by a shared
 * federal file, or chains not yet wired into the law — and stays off
 * the whole-law survey. The outputs list still offers every rule, so
 * an island can be brought on stage deliberately.
 */
function connectedToOwnOutputs(graph: ProgramGraph): Set<string> | null {
  return connectedComponent(graph, defaultOutputsForProgram(graph));
}

/** Every node weakly connected to any of the seeds. */
function connectedComponent(
  graph: ProgramGraph,
  seeds: string[],
): Set<string> | null {
  if (seeds.length === 0) return null;
  const adjacency = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const forward = adjacency.get(a);
    if (forward) forward.push(b);
    else adjacency.set(a, [b]);
    const backward = adjacency.get(b);
    if (backward) backward.push(a);
    else adjacency.set(b, [a]);
  };
  for (const rule of graph.rules) {
    for (const dep of rule.ruleDeps) link(rule.legalId, dep);
    for (const dep of rule.inputDeps) link(rule.legalId, dep);
    for (const dep of rule.relationDeps) link(rule.legalId, dep);
  }
  const connected = new Set<string>(seeds);
  const stack = [...seeds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const next of adjacency.get(id) ?? []) {
      if (!connected.has(next)) {
        connected.add(next);
        stack.push(next);
      }
    }
  }
  return connected;
}

/** Jurisdictions hidden from the viewer for now (registry still
 *  serves them; this is presentation only). */
const HIDDEN_COUNTRIES = new Set<Country>(["uk", "ca"]);
/** Individual programs hidden for now — us-ny/tanf executes into a
 *  known parameter-table gap until rulespec-us#1131's artifact lands. */
const HIDDEN_PROGRAMS = new Set<string>(["us-ny/tanf"]);

function initialCountry(): Country {
  if (typeof window === "undefined") return "us";
  return new URL(window.location.href).searchParams.get("country") ?? "us";
}

function initialParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  const value = new URL(window.location.href).searchParams.get(name);
  return value && value.trim().length > 0 ? value.trim() : null;
}

function linkEntrySelections(): LegalId[] {
  return [initialParam("selection"), initialParam("focus")].filter((id) => id !== null);
}

function syncCountryToUrl(country: Country) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (country === "us") url.searchParams.delete("country");
  else url.searchParams.set("country", country);
  const axiomEntrySelections: LegalId[] | undefined = window.history.state?.axiomEntrySelections;
  window.history.replaceState(axiomEntrySelections ? { axiomEntrySelections } : {}, "", url.toString());
}


/** Source bucket of a durable legal id, for the seam dot. */
function sourceBucket(legalId: string): string | null {
  return legalId.split(":")[1]?.split("/")[0] ?? null;
}

const BUCKET_DOT: Record<string, string> = {
  statutes: "#d97706",
  regulations: "#0f766e",
  policies: "#4f46e5",
  guidance: "#b45309",
  compositions: "#78716c",
};

/**
 * One row of the navigator: seam dot · name · fold badge. Clicking
 * the name flies the camera to the node; clicking the badge unfolds
 * it on the canvas and in the tree — the same fold state drives
 * both projections.
 */
/** A parameter's constant, dressed as the headline it is: plain
 *  numbers pick up their unit ($218, 30 hours); expressions and
 *  tables show as-is. */
function formatParameterValue(raw: string, unit: string | null): string {
  const trimmed = raw.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    // Exactly as encoded: group the integer part for readability but
    // keep the fraction verbatim — a 0.062 rate must never display
    // as 0.06.
    const [whole, fraction] = trimmed.split(".");
    const grouped = Number(whole).toLocaleString("en-US");
    const pretty = fraction ? `${grouped}.${fraction}` : grouped;
    if (unit === "USD") return `$${pretty}`;
    return unit ? `${pretty} ${unit.toLowerCase()}` : pretty;
  }
  return trimmed.length > 90 ? `${trimmed.slice(0, 90)}…` : trimmed;
}

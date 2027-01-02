import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fc from "fast-check";
import * as entries from "@/lib/axiom/runtime/entries";
import { PAUSED_FILES } from "@/lib/axiom/runtime/paused-files";
import { describeRelation } from "@/lib/axiom/runtime/relation-roles";
import type { ProgramGraph } from "./types";
import { GraphViewerApp } from "./viewer-app";
import { fetchAllPrograms, fetchInputMeta, fetchProgramGraph, fetchRootCatalog, fetchRootInputs, type RootCatalog, type RootInputSlot } from "./api";
import { ANSWER_CONTRADICTS, PROGRAM_CHANGED, PROGRAM_NEEDS_MORE, TOO_MANY_ANSWERS } from "./run-request";
import { DISPUTE_CEASE_INPUTS, regF1006_26, regF1006_38 } from "@/test/reg-f-graph";
import { humanizeRuleName } from "./citations";
import { readRecentRules, type RecentRule } from "./library-state";

const fixture = vi.hoisted(() => {
  const root = "us:statutes/26/22";
  const input = `${root}#input.payment_amount`;
  return { root, input, output: `${root}#credit` };
});
const graph: ProgramGraph = {
  rules: [{ legalId: fixture.output, name: "credit", fileLegalId: fixture.root, kind: "derived", entity: "TaxUnit", dtype: "decimal", period: null, unit: null, source: "26 USC 22", formula: "payment_amount", ruleDeps: [], inputDeps: [fixture.input], relationDeps: [] }],
  inputs: [{ legalId: fixture.input, name: "payment_amount", fileLegalId: fixture.root, entity: "Payment", sample: 0 }],
  relations: [], ownOutputs: [fixture.output], terminalOutputs: [fixture.output],
};
// The same scope with a rule the trace reaches but the root's branch can
// skip: a run traces `phase_in` though the root may never read it.
const phaseIn = `${fixture.root}#phase_in`;
const withTraceOnlyRule: ProgramGraph = {
  ...graph,
  rules: [
    { ...graph.rules[0]!, ruleDeps: [phaseIn] },
    { legalId: phaseIn, name: "phase_in", fileLegalId: fixture.root, kind: "derived", entity: "TaxUnit", dtype: "decimal", period: null, unit: null, source: "26 USC 22", formula: "0", ruleDeps: [], inputDeps: [], relationDeps: [] },
  ],
};
// ...plus a rule this engine cannot trace ("unknown derived output").
const untraceable = `${fixture.root}#untraceable`;
const withUntraceableRule: ProgramGraph = {
  ...withTraceOnlyRule,
  rules: [
    { ...withTraceOnlyRule.rules[0]!, ruleDeps: [phaseIn, untraceable] },
    withTraceOnlyRule.rules[1]!,
    { ...withTraceOnlyRule.rules[1]!, legalId: untraceable, name: "untraceable" },
  ],
};
// credit reads phase_in and `count` rules this engine cannot trace. With
// 13 names the probe chunks hold four, so credit is never probed alone.
const withUntraceables = (count: number): ProgramGraph => {
  const ids = Array.from({ length: count }, (_, index) => `${fixture.root}#untraceable_${index + 1}`);
  return {
    ...withTraceOnlyRule,
    rules: [
      { ...withTraceOnlyRule.rules[0]!, ruleDeps: [phaseIn, ...ids] },
      withTraceOnlyRule.rules[1]!,
      ...ids.map((legalId) => ({ ...withTraceOnlyRule.rules[1]!, legalId, name: legalId.split("#").pop() ?? legalId })),
    ],
  };
};
// The graph the composed-graph mock serves; a test may swap it.
let composedGraph = graph;

vi.mock("./api", async (original) => ({
  ...await original<typeof import("./api")>(),
  fetchAllPrograms: vi.fn(async () => []),
  fetchProgramGraph: vi.fn(async () => composedGraph),
  fetchInputMeta: vi.fn(async () => ({ dtypes: {}, defaults: {} })),
  fetchComposedGraph: vi.fn(async () => ({ graph: composedGraph, files: [fixture.root], truncated: false })),
  fetchRootInputs: vi.fn(async () => [{ name: "payment_amount", dtype: "decimal", default: 0, entity: "Payment" }]),
  fetchRootCatalog: vi.fn(async () => ({ inputs: [], relationMembership: "explicit", relations: [describeRelation({ name: "payment_of_tax_unit", kind: "data_relation", data_relation: { arity: 2, arguments: ["TaxUnit", "Payment"] } }, fixture.root)] })),
}));
// Keep the real scenario controls and Relationships view; jsdom has no canvas layout.
vi.mock("./InteractiveRuleGraph", async () => {
  const { createContext, useContext, useEffect } = await import("react");
  const InputEditContext = createContext<{ defaults?: Record<string, unknown> } | null>(null);
  return {
  InputEditContext,
  initialCollapse: () => new Set(),
  InteractiveRuleGraph: ({ onReady, spec, traces, onLens, onInspect, pinnedLegalId }: { onReady?: () => void; spec: { outputs: { label: string }[] }; traces: unknown; onLens: (id: string) => void; onInspect: (node: unknown) => void; pinnedLegalId: string | null }) => {
    useEffect(() => { if (!canvasHeld) onReady?.(); }, [onReady]);
    const defaults = useContext(InputEditContext)?.defaults;
    return <>{pinnedLegalId && <button onClick={() => onLens(pinnedLegalId)}>Isolate pinned</button>}<i data-testid="canvas-card" onClick={(event) => onInspect(JSON.parse(event.currentTarget.dataset.node!))} /><output data-testid="canvas-labels">{spec.outputs.map((output) => output.label).join("|")}</output><output data-testid="canvas-evidence">{JSON.stringify(traces)}</output><output data-testid="canvas-defaults">{JSON.stringify(defaults)}</output></>;
  },
  };
});
// The cards' names and values, without the wires jsdom can't lay out.
vi.mock("./inspector-mini-graph", () => ({ InspectorMiniGraph: ({ center, deps, consumers }: Record<"deps" | "consumers", { label: string; value: string | null }[]> & { center: { label: string; value: string | null } }) =>
  <output data-testid="mini-graph">{[center, ...deps, ...consumers].map(({ label, value }) => `${label} ${value}`).join("|")}</output> }));
/** A canvas still laying out: it never says it is ready. */
let canvasHeld = false;
let overviewFile: string | null = null;
let overviewRecent: RecentRule | undefined;
vi.mock("./corpus-library", () => ({
  CorpusLibrary: ({ active, onPick, country, countries, onCountryChange }: {
    active: boolean; onPick: (target: string, recent?: RecentRule) => void;
    country: string; countries: Array<{ id: string; label: string }>; onCountryChange: (country: string) => void;
  }) => {
    const file = overviewFile;
    if (!active || !file) return null;
    return (
      <>
        <button onClick={() => onPick(file, overviewRecent)}>Open provision</button>
        {countries.length > 1 && (
          <label>
            Country
            <select value={country} onChange={(event) => onCountryChange(event.target.value)}>
              {countries.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        )}
      </>
    );
  },
}));
vi.mock("@/lib/axiom/corpus-live", () => ({ loadCorpusModules: vi.fn(async () => ({ modules: [], source: "snapshot" })) }));
vi.mock("@/lib/analytics", () => ({ trackAxiomEvent: vi.fn() }));
// These assertions concern submitted values; canvas styles make jsdom's
// accessible-role queries spend most of their time computing styles.
vi.mock("./styles.css", () => ({}));
vi.mock("./graph-styles.css", () => ({}));
vi.mock("./plane.css", () => ({}));
vi.mock("./workspace.css", () => ({}));

beforeEach(() => {
  composedGraph = graph;
  canvasHeld = false;
  overviewFile = null;
  overviewRecent = undefined;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&selection=${encodeURIComponent(fixture.input)}&view=structure`);
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Element.prototype.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type CalculateRequest = { root?: string; period?: string; variables: string[] };
/** Serves calculate requests from `answer`, recording each one. */
function stubCalculate(answer: (request: CalculateRequest) => Response | Promise<Response>) {
  const requests: CalculateRequest[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url === "/api/axiom/runtime/calculate") {
      const request = JSON.parse(String(init?.body)) as CalculateRequest;
      requests.push(request);
      return Promise.resolve(answer(request));
    }
    if (url.startsWith("/api/axiom/rulespec?")) return Promise.resolve(Response.json({ content: "" }));
    throw new Error(`Unexpected request: ${url}`);
  });
  return requests;
}
const computed = () => Response.json({ outputs: { credit: 0 }, trace: [], allocated_instances: { Payment: {} } });
const noVersion = (rule: string) => Response.json(
  { error: "runtime_error", message: `derived \`${rule}\` has no formula version at 2026-11-01` },
  { status: 422 },
);

it("shows submitted payment answers in Relationships and retains them until the next run", async () => {
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    expect(request.instances).toEqual({ Payment: { payment_1: { payment_amount: expect.any(Number) } } });
    return Response.json({ outputs: { credit: 0 }, trace: [], allocated_instances: { Payment: { payment_1: "payment:1:1" } } });
  });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url === "/api/axiom/runtime/calculate") return fetcher(url, init);
    if (url.startsWith("/api/axiom/rulespec?")) return Promise.resolve(Response.json({ content: "" }));
    throw new Error(`Unexpected request: ${url}`);
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "＋ Add payment" }));
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1000" } });
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Relationships" }));
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: "payment_amount" } });
  fireEvent.click(screen.getByRole("button", { name: /^Payment amount Input$/i }));
  const result = await screen.findByRole("region", { name: /^Result for Payment amount$/i });
  expect(result).toHaveTextContent("1000");
  expect(within(result).getByText("Payment 1")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("spinbutton", { name: /^Payment amount$/i }), { target: { value: "2000" } });
  await waitFor(() => expect(within(result).getByText("Previous result")).toBeInTheDocument());
  expect(within(result).getByText("1000")).toBeInTheDocument();
  expect(within(result).queryByText("2000")).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("1000");
  expect(screen.getByTestId("canvas-evidence")).not.toHaveTextContent("2000");
  fireEvent.click(screen.getByRole("button", { name: "Run again" }));
  await waitFor(() => expect(within(result).getByText("2000")).toBeInTheDocument());
  expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("2000");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("runs the month named by period= and the month field, and keeps the URL in step", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027-01&view=structure`);
  const periods: unknown[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url === "/api/axiom/runtime/calculate") {
      periods.push(JSON.parse(String(init?.body)).period);
      return Promise.resolve(Response.json({ outputs: { credit: 0 }, trace: [], allocated_instances: { Payment: {} } }));
    }
    if (url.startsWith("/api/axiom/rulespec?")) return Promise.resolve(Response.json({ content: "" }));
    throw new Error(`Unexpected request: ${url}`);
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  expect(month.value).toBe("2027-01");
  expect(month.closest(".run-actions")).toHaveTextContent("the month this run computes");
  expect(month.closest(".run-actions")).not.toHaveTextContent("This run is for");
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await waitFor(() => expect(periods).toEqual(["2027-01"]));
  fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2027-03" } });
  await waitFor(() => expect(new URL(window.location.href).searchParams.get("period")).toBe("2027-03"));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await waitFor(() => expect(periods).toEqual(["2027-01", "2027-03"]));
  fireEvent.change(screen.getByLabelText("Month"), { target: { value: "" } });
  await waitFor(() => expect(new URL(window.location.href).searchParams.has("period")).toBe(false));
});

it("keeps a partly typed month in the field and runs only a whole month", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027-01&view=structure`);
  const periods: unknown[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url === "/api/axiom/runtime/calculate") {
      periods.push(JSON.parse(String(init?.body)).period);
      return Promise.resolve(Response.json({ outputs: { credit: 0 }, trace: [], allocated_instances: { Payment: {} } }));
    }
    if (url.startsWith("/api/axiom/rulespec?")) return Promise.resolve(Response.json({ content: "" }));
    throw new Error(`Unexpected request: ${url}`);
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  // A browser without a month picker renders the field as plain text and
  // reports every keystroke; switch jsdom's field to text for the keystroke.
  // (jsdom supports type="month" and sanitizes the partial value once the
  // field is a month field again, so its text is checked through state: the
  // hint and aria-invalid.)
  month.setAttribute("type", "text");
  fireEvent.change(month, { target: { value: "2027-0" } });
  expect(month).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByText("type a whole month as YYYY-MM to run")).toBeInTheDocument();
  expect(new URL(window.location.href).searchParams.get("period")).toBe("2027-01");
  // Run would compute 2027-01, a month the field no longer shows: it waits
  // for a whole month.
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeDisabled();
  fireEvent.change(month, { target: { value: "2027-02" } });
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await waitFor(() => expect(periods).toEqual(["2027-02"]));
  fireEvent.change(month, { target: { value: "2027-03" } });
  await waitFor(() => expect(new URL(window.location.href).searchParams.get("period")).toBe("2027-03"));
  expect(month.value).toBe("2027-03");
});

it("shows a month the rule does not cover as a run error and keeps the Month field", async () => {
  composedGraph = withTraceOnlyRule;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  // The root itself has no version at 2026-11: every request refuses.
  const requests = stubCalculate(({ period }) => (period === "2026-11" ? noVersion("credit") : computed()));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  expect((await screen.findAllByText(/has no formula version at 2026-11-01\. Set the Month field/)).length).toBeGreaterThan(0);
  // The traced request's refusal goes to the outputs-only request, whose
  // refusal is the run error: no output-name probing past it.
  expect(requests.map(({ period, variables }) => [period, variables])).toEqual([
    ["2026-11", ["credit", "phase_in"]],
    ["2026-11", []],
  ]);
  // A run error, not the blocked state: Run and the Month field stay.
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
  fireEvent.change(month, { target: { value: "2027-01" } });
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await waitFor(() => expect(requests.map(({ period }) => period)).toEqual(["2026-11", "2026-11", "2027-01"]));
  await waitFor(() => expect(screen.queryByText(/has no formula version/)).not.toBeInTheDocument());
});

it("drops a traced rule with no version at the month when the root itself computes", async () => {
  composedGraph = withTraceOnlyRule;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  // phase_in has no version at 2026-11, and the root's branch at that
  // month never reads it: only a request that traces it refuses.
  const requests = stubCalculate(({ variables }) => (variables.includes("phase_in") ? noVersion("phase_in") : computed()));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  // The outputs-only request confirms the root computes; the trace then
  // sheds the rule the refusal named, not a chunk of names.
  expect(requests.map(({ variables }) => variables)).toEqual([["credit", "phase_in"], [], ["credit"]]);
  expect(screen.queryByText(/has no formula version/)).not.toBeInTheDocument();
});

it("lets no partial trace stand for a root with no version at the month", async () => {
  composedGraph = withUntraceableRule;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  // The first refusal is the untraceable name, so the month problem first
  // shows in a chunk probe; the chunk without the root computes.
  const requests = stubCalculate(({ variables }) => {
    if (variables.includes("untraceable")) {
      return Response.json({ error: "runtime_error", message: "unknown derived output: untraceable" }, { status: 422 });
    }
    return variables.length === 0 || variables.includes("credit") ? noVersion("credit") : computed();
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  expect((await screen.findAllByText(/has no formula version at 2026-11-01\. Set the Month field/)).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(requests.at(-1)?.variables).toEqual([]);
});

// The API's two ways to say that a rule begins only after the month asked for:
// one names the rule, the other the month.
const beginsLater = {
  "names the rule": (rule: string) => ({ error: "runtime_error", message: `derived \`${rule}\` has no formula version at 2026-01-01` }),
  "names the month": () => ({ error: "withheld_output", message: "We don't have all the rules that this request needs for January 2026." }),
};
/** A file whose first rule reads the others. */
const fileOf = (root: string, names: string[], entity: string): ProgramGraph => {
  const rules = names.map((name) => ({ ...graph.rules[0]!, legalId: `${root}#${name}`, name, fileLegalId: root, entity, formula: "0", ruleDeps: [] as string[], inputDeps: [] as string[] }));
  rules[0]!.ruleDeps = rules.slice(1).map(({ legalId }) => legalId);
  return { ...graph, rules, inputs: [], ownOutputs: [rules[0]!.legalId], terminalOutputs: [rules[0]!.legalId] };
};
/** Runs a file whose rules in `late` begin after the month; a bare request gives `own`. */
const runFile = async (
  root: string, names: string[], own: string[], late: string[], refusal: (rule: string) => unknown,
  focus = root, each?: (count: number) => Response | undefined, selection?: string,
) => {
  composedGraph = fileOf(root, names, "Person");
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ inputs: [], relationMembership: "convention", relations: [] });
  vi.mocked(fetchRootInputs).mockResolvedValueOnce([]);
  const params = new URLSearchParams({ compose: focus, view: "structure" });
  if (selection) params.set("selection", selection);
  window.history.replaceState({}, "", `/app?${params}`);
  const requests = stubCalculate(({ variables }) => {
    const early = each?.(requests.length);
    if (early) return early;
    const asked = variables.length > 0 ? variables : own, stops = asked.find((name) => late.includes(name));
    if (stops) return Response.json(refusal(stops), { status: 422 });
    return Response.json({
      outputs: Object.fromEntries(asked.map((name) => [name, 0])),
      trace: asked.map((name) => ({ rule_id: name, variable: name, value: 0, sources: [`${root}#${name}`], instances: [{ entity_id: "person:1:1", value: 0 }] })),
    });
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run scenario" })); });
  return requests;
};
const shownValue = (id: string) => JSON.parse(screen.getByTestId("canvas-evidence").textContent!)[id]?.value;

describe.each(Object.entries(beginsLater))("a rule that begins after the month, in an answer that %s", (_, refusal) => {
  const pension = {
    root: "uk:policies/govuk/state-pension",
    own: ["state_pension_weekly_amount", "new_state_pension_weekly_amount", "basic_state_pension_weekly_amount"],
    late: ["full_new_state_pension_weekly_rate", "category_a_basic_retirement_pension_weekly_rate"],
  };

  it("gives the State Pension's own results without the two rates of April 2026", async () => {
    const requests = await runFile(pension.root, [...pension.own, ...pension.late], pension.own, pension.late, refusal);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${pension.root}#${pension.own[0]}`)).toBe(0);
    expect(screen.queryByText(/has no formula version|We don't have all/)).not.toBeInTheDocument();
    expect(requests.slice(0, 2).map(({ variables }) => variables)).toEqual([[...pension.own, ...pension.late], []]);
    // Two more at most: each asks for a late rate alone, or for the rest without it.
    expect(requests).toHaveLength(4);
  });

  it("gives them on a link to one step, too", async () => {
    await runFile(pension.root, [...pension.own, ...pension.late], [...pension.own, ...pension.late], pension.late, refusal, `${pension.root}#${pension.own[0]}`);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${pension.root}#${pension.own[0]}`)).toBe(0);
    expect(screen.queryByText(/has no formula version|We don't have all/)).not.toBeInTheDocument();
  });

  it("says to set another month where the file itself has nothing for this one", async () => {
    // New York City's tax: its subdivision (b) begins later, and the file's own results need it.
    const own = ["subdivision_b_joint_or_surviving_spouse_tax", "subdivision_b_head_of_household_tax", "subdivision_b_other_resident_tax"];
    const names = [...own, "joint_or_surviving_spouse_tax_band", "head_of_household_tax_band", "other_resident_tax_band"];
    const requests = await runFile("us-ny:statutes/NYC/11-1701", names, own, own, refusal);
    const { message } = refusal(own[0]!);
    expect((await screen.findAllByText(`${message.replace(/\.$/, "")}. Set the Month field to a month the rule covers and run again.`)).length).toBeGreaterThan(0);
    expect(requests.map(({ variables }) => variables)).toEqual([names, []]);
    // The form stays, with its Month field.
    expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
    expect(screen.getByLabelText("Month")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  });

  it("keeps the file's own result where many rules beside it begin later", async () => {
    // Three late ones among twelve, each beside others that don't begin later.
    const names = Array.from({ length: 12 }, (_, index) => `rule_${index + 1}`);
    const requests = await runFile("us:statutes/26/22", names, ["rule_1"], ["rule_2", "rule_6", "rule_9"], refusal);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue("us:statutes/26/22#rule_1")).toBe(0);
    expect([...requests.at(-1)!.variables].sort()).toEqual(names.filter((name) => !["rule_2", "rule_6", "rule_9"].includes(name)).sort());
  });

  it("gives Wallonia's inheritance tax of today beside the rates that begin in 2028", async () => {
    const current = ["article_48_tax", "article_48_current_tax", "direct_spouse_or_legal_cohabitant_tax", "sibling_tax", "uncle_aunt_nephew_niece_tax", "other_tax"];
    const late = ["article_48_2028_tax", "2028_direct_spouse_or_legal_cohabitant_tax", "2028_sibling_tax", "2028_uncle_aunt_nephew_niece_tax", "2028_other_tax"];
    const root = "be-wal:statutes/inheritance_tax/rate_scale", names = [current[0]!, ...late, ...current.slice(1)];
    const requests = await runFile(root, names, [current[2]!], late, refusal);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${root}#${current[0]}`)).toBe(0);
    expect([...requests.at(-1)!.variables].sort()).toEqual([...current].sort());
  });
});

describe("asking in parts where a refusal names only the month", () => {
  const root = "us:statutes/26/22", refusal = beginsLater["names the month"];
  const names = Array.from({ length: 60 }, (_, index) => `rule_${index + 1}`), late = names.filter((_, index) => index % 8 === 1);
  /** The requests between the file's own and the last one. */
  const parts = (requests: CalculateRequest[]) => requests.slice(2, -1);

  it("stops after 16 parts, with the file's own result", async () => {
    const requests = await runFile(root, names, ["rule_1"], late, refusal);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${root}#rule_1`)).toBe(0);
    expect(parts(requests)).toHaveLength(16);
    expect(requests.at(-1)!.variables).toContain("rule_1");
    expect(requests.at(-1)!.variables.length).toBeGreaterThan(1);
    expect(late.filter((name) => requests.at(-1)!.variables.includes(name))).toEqual([]);
  });

  it("starts no part after 30 seconds when each request takes eight seconds", async () => {
    const start = Date.now();
    let waited = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => start + waited);
    try {
      const requests = await runFile(root, names, ["rule_1"], late, refusal, root, () => { waited += 8_000; return undefined; });
      await screen.findByRole("button", { name: "Dismiss results" });
      expect(requests).toHaveLength(6);
      expect(shownValue(`${root}#rule_1`)).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([30_000, 30_001])("starts another part through 30 seconds, checked at %i ms", async (delay) => {
    const start = Date.now();
    let waited = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => start + waited);
    try {
      const requests = await runFile(root, names, ["rule_1"], late, refusal, root, (count) => {
        if (count === 3) waited += delay;
        return undefined;
      });
      await screen.findByRole("button", { name: "Dismiss results" });
      expect(requests[2]!.variables).toContain("rule_2");
      if (delay === 30_000) expect(requests.length).toBeGreaterThan(3);
      else expect(requests).toHaveLength(3);
      expect(shownValue(`${root}#rule_1`)).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps the file's own result when no request is left in this minute", async () => {
    const requests = await runFile(root, names, ["rule_1"], late, refusal, root, (count) => count > 5 ? Response.json({ error: "rate_limited" }, { status: 429 }) : undefined);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${root}#rule_1`)).toBe(0);
    expect(requests).toHaveLength(6);
    expect(screen.queryByText(/Too many runs/)).not.toBeInTheDocument();
  });

  it("keeps it when the last request is the one too many", async () => {
    const requests = await runFile(root, names.slice(0, 4), ["rule_1"], ["rule_4"], refusal, root, (count) => count > 3 ? Response.json({ error: "rate_limited" }, { status: 429 }) : undefined);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${root}#rule_1`)).toBe(0);
    expect(requests.map(({ variables }) => variables)).toEqual([names.slice(0, 4), [], ["rule_2", "rule_3"], ["rule_1", "rule_2", "rule_3"]]);
    expect(screen.queryByText(/Too many runs/)).not.toBeInTheDocument();
  });

  it("asks for both halves of a part that failed for another reason", async () => {
    // The engine doesn't answer once, for a part without any late rule.
    const requests = await runFile(root, names.slice(0, 5), ["rule_1"], ["rule_5"], refusal, root, (count) => count === 3 ? Response.json({ error: "calculate_failed" }, { status: 502 }) : undefined);
    await screen.findByRole("button", { name: "Dismiss results" });
    const asked = requests.map(({ variables }) => variables);
    expect(asked[2]).toEqual(["rule_2", "rule_3"]);
    expect(asked).toContainEqual(["rule_3"]);
    const trace = JSON.parse(screen.getByTestId("canvas-evidence").textContent!)[`${root}#rule_1`];
    expect(trace.children).toContainEqual(expect.objectContaining({ legalId: `${root}#rule_3`, value: 0 }));
    expect(asked).not.toContainEqual(["rule_5"]);
    expect([...asked.at(-1)!].sort()).toEqual(names.slice(0, 4));
  });
});

it("never takes a part for the root check, also when it is the very rule that the page was opened on", async () => {
  // The UK's Personal Independence Payment: the opened amount needs a rate that begins later, two of its helpers don't.
  const root = "uk:policies/govuk/personal-independence-payment";
  const names = ["personal_independence_payment_annual_amount", "personal_independence_payment_weekly_total", "pip_daily_living_weekly_amount", "pip_mobility_weekly_amount", "receives_enhanced_daily_living_component"];
  const requests = await runFile(root, names, names, [names[0]!, names[1]!, names[3]!], () => ({ error: "withheld_output", message: "We don't have all the amounts that this request needs for January 2026." }), `${root}#${names[0]}`);
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(requests.map(({ variables }) => variables)).toContainEqual([names[0]]);
  expect([...requests.at(-1)!.variables].sort()).toEqual([names[2], names[4]].sort());
  expect(screen.queryByText(/We don't have all the amounts/)).not.toBeInTheDocument();
});

it("goes on without an amount that begins after the month, as without any rule that stops a run", async () => {
  // Colorado's credit: only the income limits need the amount.
  const refusal = () => ({ error: "withheld_output", message: "We don't have all the amounts that this request needs for January 2026." });
  const names = ["credit_allowed", "credit_refundable", "applicable_limit", "base", "limit_after_inflation", "limit_after_rounding"];
  const requests = await runFile("us-co:statutes/39/39-22-119", names, names, names.slice(4), refusal);
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(shownValue("us-co:statutes/39/39-22-119#credit_allowed")).toBe(0);
  expect(requests.at(-1)!.variables).toEqual(names.slice(0, 4));
  cleanup();
  // Where nothing can be given without it, the advice is the month's.
  await runFile("us-co:statutes/39/39-22-119", names, names, names, refusal);
  expect((await screen.findAllByText(/^We don't have all the amounts that this request needs for January 2026\. Set the Month field/)).length).toBeGreaterThan(0);
  cleanup();
  // The same where the page is opened on one rule, and the form stays.
  const opened = await runFile("us-co:statutes/39/39-22-119", names, names, names, refusal, "us-co:statutes/39/39-22-119#credit_allowed");
  expect((await screen.findAllByText(/^We don't have all the amounts that this request needs for January 2026\. Set the Month field/)).length).toBeGreaterThan(0);
  expect(opened.slice(-2).map(({ variables }) => variables)).toEqual([[], ["credit_allowed"]]);
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
});

it.each([
  "This rests on a part of a section whose other parts aren't finished yet.",
  "We don't have the 2027 amounts yet.",
  "We don't have the amounts from October 1, 2026 yet.",
])("asks nothing more after another refusal: %s", async (message) => {
  const requests = await runFile(fixture.root, ["credit", "phase_in"], ["credit"], ["phase_in"], () => ({ error: "withheld_output", message }));
  expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
  expect(requests).toHaveLength(1);
});

const computedCredit = (credit: number) => Response.json({ outputs: { credit }, trace: [], allocated_instances: { Payment: {} } });
const untraceableName = (name: string) => Response.json({ error: "runtime_error", message: `unknown derived output: ${name}` }, { status: 422 });

it("checks a rule focus's root by the rule's own name, not the file's default outputs", async () => {
  composedGraph = withTraceOnlyRule;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.output)}&period=2026-11&view=structure`);
  // The request's root is the file, so `[]` asks for every rule it owns,
  // phase_in included, which has no version at 2026-11. credit itself
  // computes there without it.
  const requests = stubCalculate(({ variables }) => (
    variables.length === 0 || variables.includes("phase_in") ? noVersion("phase_in") : computedCredit(4321)
  ));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(screen.queryByText(/has no formula version/)).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("4321");
  // The root check asks for credit by name; the trace that sheds phase_in
  // is that same request, so its answer stands without a second send.
  expect(requests.map(({ root, period, variables }) => [root, period, variables])).toEqual([
    [fixture.root, "2026-11", ["credit", "phase_in"]],
    [fixture.root, "2026-11", ["credit"]],
  ]);
});

it("checks a file focus's root by the file's default outputs", async () => {
  composedGraph = withTraceOnlyRule;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  // The same answers as above: for a file focus phase_in is the root's own
  // output, so its refusal is the run's.
  const requests = stubCalculate(({ variables }) => (
    variables.length === 0 || variables.includes("phase_in") ? noVersion("phase_in") : computedCredit(4321)
  ));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  expect((await screen.findAllByText(/derived `phase_in` has no formula version at 2026-11-01\. Set the Month field/)).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(requests.map(({ variables }) => variables)).toEqual([["credit", "phase_in"], []]);
});

it("lets the root check decide when a rule focus's outputs-only request refuses for a helper's month", async () => {
  composedGraph = withUntraceables(11);
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.output)}&period=2026-11&view=structure`);
  // This engine traces nothing but credit, and no traced request says
  // anything about the month; only the file's default outputs reach a
  // helper (other_rule) with no version at 2026-11.
  const requests = stubCalculate(({ variables }) => {
    if (variables.length === 0) return noVersion("other_rule");
    if (variables.length === 1 && variables[0] === "credit") return computedCredit(4321);
    return untraceableName(variables.at(-1) ?? "");
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(screen.queryByText(/has no formula version/)).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("4321");
  // The trace, nine probes (credit never alone), then the outputs-only
  // request and the root check it hands the month question to.
  expect(requests).toHaveLength(12);
  expect(requests.slice(-2).map(({ variables }) => variables)).toEqual([[], ["credit"]]);
});

it("finds a standalone rule focus's root when a same-file helper refuses for its month", async () => {
  // credit is a literal nothing feeds or consumes, the API's sole output
  // for the "#credit" focus; phase_in, a helper the same file owns, reads
  // an input and has no version at 2026-11. `[]` asks for the file's
  // defaults, phase_in included: only credit's own name is the root.
  composedGraph = {
    ...graph,
    rules: [
      { ...graph.rules[0]!, formula: "4321", inputDeps: [] },
      { ...withTraceOnlyRule.rules[1]!, formula: "payment_amount", inputDeps: [fixture.input] },
    ],
  };
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.output)}&period=2026-11&view=structure`);
  const requests = stubCalculate(({ variables }) => (
    variables.length === 0 || variables.includes("phase_in") ? noVersion("phase_in") : computedCredit(4321)
  ));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(screen.queryByText(/has no formula version/)).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("4321");
  // The run asks for credit by name and never for the file's defaults.
  expect(requests.some(({ variables }) => variables.length === 0)).toBe(false);
  expect(requests.at(-1)?.variables).toEqual(["credit"]);
});

it("sends the outputs-only request once when no chunk traces after a month refusal", async () => {
  composedGraph = withUntraceables(11);
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  // The first refusal is an untraceable name; a halved chunk then refuses
  // for phase_in's month and no chunk traces. The outputs-only answer is
  // the run's: a second copy of it would meet the rate limit.
  let untraced = 0;
  const requests = stubCalculate(({ variables }) => {
    if (variables.length === 0) {
      untraced += 1;
      return untraced === 1 ? computedCredit(4321) : new Response(null, { status: 429 });
    }
    const unknown = variables.find((name) => name.startsWith("untraceable"));
    if (unknown) return untraceableName(unknown);
    return variables.includes("phase_in") ? noVersion("phase_in") : computedCredit(4321);
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(screen.queryByText(/Too many runs/)).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("4321");
  expect(requests.some(({ variables }) => variables.length === 2 && variables.includes("phase_in"))).toBe(true);
  expect(requests.filter(({ variables }) => variables.length === 0)).toHaveLength(1);
  expect(requests.at(-1)?.variables).toEqual([]);
});

it("clears the previous month's results when a run at another month fails", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027-01&view=structure`);
  stubCalculate(({ period }) => (period === "2026-11" ? noVersion("credit") : computed()));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  const stale = "Inputs have changed. Run again to update this result.";
  expect(screen.queryByText(stale)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-11" } });
  expect(await screen.findByText(stale)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  expect((await screen.findAllByText(/has no formula version at 2026-11-01\. Set the Month field/)).length).toBeGreaterThan(0);
  // The 2027-01 outputs went with the run that asked anew.
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(screen.queryByText(stale)).not.toBeInTheDocument();
});

it("runs nothing while the Month field holds part of a month, from Relationships too", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027-01&view=structure`);
  const requests = stubCalculate(() => computed());
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  // Chromium's month picker reports a partly filled field as value "" with
  // validity.badInput: an unfinished entry, not a clear.
  Object.defineProperty(month, "validity", { configurable: true, value: { badInput: true } });
  fireEvent.change(month, { target: { value: "" } });
  expect(month).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByText("type a whole month as YYYY-MM to run")).toBeInTheDocument();
  expect(new URL(window.location.href).searchParams.get("period")).toBe("2027-01");
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeDisabled();
  // Relationships' Run scenario reaches the same guard.
  const views = screen.getByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const relationships = screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships).findByRole("alert")).toHaveTextContent("Type a whole month as YYYY-MM in the Month field to run.");
  expect(requests).toEqual([]);
  // Back in Run the remounted picker shows the run's month; a new partial
  // entry there, then emptying its last segment (value "" without
  // badInput, so no change event), is a clear: the default month runs again.
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  const field = screen.getByLabelText("Month") as HTMLInputElement;
  Object.defineProperty(field, "validity", { configurable: true, value: { badInput: true } });
  fireEvent.input(field, { target: { value: "" } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  Object.defineProperty(field, "validity", { configurable: true, value: { badInput: false } });
  fireEvent.input(field, { target: { value: "" } });
  await waitFor(() => expect(new URL(window.location.href).searchParams.has("period")).toBe(false));
  expect(screen.getByText("blank runs January 2026")).toBeInTheDocument();
  expect(screen.queryByText("Type a whole month as YYYY-MM in the Month field to run.")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
});

it("shows the run's month, not a stale partial, when the Month picker mounts again", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027-01&view=structure`);
  stubCalculate(() => computed());
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  Object.defineProperty(month, "validity", { configurable: true, value: { badInput: true } });
  fireEvent.change(month, { target: { value: "" } });
  expect(month).toHaveAttribute("aria-invalid", "true");
  // Leaving Run unmounts the picker and its partial segments with it.
  const views = screen.getByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  const field = screen.getByLabelText("Month") as HTMLInputElement;
  expect(field).not.toBe(month);
  expect(field.value).toBe("2027-01");
  expect(field).not.toHaveAttribute("aria-invalid");
  expect(screen.getByText("the month this run computes")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
  expect(new URL(window.location.href).searchParams.get("period")).toBe("2027-01");
});

it("shows a run error in Relationships after the graph has been visited", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  stubCalculate(() => noVersion("credit"));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  // The graph stage is hidden and inert here; the error must show where
  // the user ran.
  const relationships = screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships).findByRole("alert")).toHaveTextContent(/has no formula version at 2026-11-01\. Set the Month field/);
});

it("keeps a rollback 404's error in Relationships after Run scenario folds away", async () => {
  // A convention-mode scope with no added members: the 404 means the
  // deployment lost the root endpoint, so run readiness clears.
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ inputs: [], relationMembership: "convention", relations: [] });
  const requests = stubCalculate(() => new Response(null, { status: 404 }));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const relationships = screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships).findByRole("alert")).toHaveTextContent("Running composed views isn't available on this deployment yet.");
  expect(screen.queryByRole("button", { name: "Run scenario" })).not.toBeInTheDocument();
  expect(requests).toHaveLength(1);
});

it("drops a corrective run error when the catalog it refreshes says Run is unavailable", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  // The run refuses a relation the server no longer declares; the catalog
  // the viewer then re-reads says this scope cannot run at all.
  stubCalculate(() => Response.json({ error: "unknown_relation", message: "Relation payment_of_tax_unit is no longer declared." }, { status: 422 }));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  const unavailable = Object.assign(new Error("This source relates people to units in a way a scenario cannot represent yet."), { name: "RunUnavailableError" });
  vi.mocked(fetchRootCatalog).mockRejectedValueOnce(unavailable);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await screen.findByText(/This source relates people to units in a way a scenario cannot represent yet\./)).toBeInTheDocument();
  expect(screen.getByText("Run unavailable.")).toBeInTheDocument();
  // The corrective instruction no longer applies: only Run unavailable stands.
  expect(screen.queryByText(/no longer declared/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps a newer run error when a pending catalog re-read finds Run unavailable", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2026-11&view=structure`);
  const requests = stubCalculate(() => Response.json({ error: "unknown_relation", message: "Relation payment_of_tax_unit is no longer declared." }, { status: 422 }));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  // The re-read the corrective refusal asks for stays pending.
  let fail: (error: Error) => void = () => {};
  vi.mocked(fetchRootCatalog).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const relationships = () => screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships()).findByRole("alert")).toHaveTextContent("no longer declared");
  expect(requests).toHaveLength(1);
  // Meanwhile a partial month makes the guard's message the current error.
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  Object.defineProperty(month, "validity", { configurable: true, value: { badInput: true } });
  fireEvent.change(month, { target: { value: "" } });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await within(relationships()).findByRole("alert")).toHaveTextContent("Type a whole month as YYYY-MM in the Month field to run.");
  // The re-read then finds Run unavailable: it clears only the error that
  // asked for it, which is no longer the current one.
  fail(Object.assign(new Error("This source relates people to units in a way a scenario cannot represent yet."), { name: "RunUnavailableError" }));
  expect(await screen.findByText("Run unavailable.")).toBeInTheDocument();
  expect(within(relationships()).getByRole("alert")).toHaveTextContent("Type a whole month as YYYY-MM in the Month field to run.");
  expect(requests).toHaveLength(1);
});

it("locks the Month field while a run is in flight", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027-01&view=structure`);
  // A late answer for the month a run asked about must not land on a month
  // chosen after it left (a late refusal would hide Run for the new one).
  let answer: (response: Response) => void = () => {};
  stubCalculate(() => new Promise<Response>((resolve) => { answer = resolve; }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await waitFor(() => expect(screen.getByLabelText("Month")).toBeDisabled());
  answer(computed());
  await waitFor(() => expect(screen.getByLabelText("Month")).toBeEnabled());
});

it("ignores a period= value that is not a month", async () => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&period=2027&view=structure`);
  vi.stubGlobal("fetch", (url: string) => {
    if (url.startsWith("/api/axiom/rulespec?")) return Promise.resolve(Response.json({ content: "" }));
    throw new Error(`Unexpected request: ${url}`);
  });
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  expect((screen.getByLabelText("Month") as HTMLInputElement).value).toBe("");
  const bar = screen.getByRole("button", { name: "Run scenario" }).closest(".run-actions");
  expect(bar).toHaveTextContent("blank runs January 2026");
  expect(bar).not.toHaveTextContent("This run is for");
  await waitFor(() => expect(new URL(window.location.href).searchParams.has("period")).toBe(false));
});

// ── Regulation scenario fixtures ──

const regF26 = "us:regulations/12-cfr/1006/26";
const regF38 = "us:regulations/12-cfr/1006/38";
const conventionCatalog: RootCatalog = { inputs: [], relationMembership: "convention", relations: [] };
const boolSlots = (graph: ProgramGraph) => graph.inputs.map((input) => ({ name: input.name, dtype: "bool", default: false, entity: input.entity ?? "Business" }));
const openLink = (root: string, rule: string) =>
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(root)}&selection=${encodeURIComponent(`${root}#${rule}`)}&view=run`);
/** Holds the run check (the root's input catalog) until the test answers it. */
function holdRunCheck() {
  const check: { answer: (catalog: RootCatalog) => void; fail: (error: Error) => void } = { answer: () => {}, fail: () => {} };
  vi.mocked(fetchRootCatalog).mockImplementationOnce(() => new Promise((resolve, reject) => { check.answer = resolve; check.fail = reject; }));
  return check;
}
// The same file with one rule that clearly leads: duplicative_dispute reads
// a second rule, so its closure is the largest. As served, the file ties.
const regF38Window = `${regF38}#validation_period_days`;
const regF38Led: ProgramGraph = {
  ...regF1006_38,
  rules: [
    ...regF1006_38.rules.map((rule) => rule.name === "duplicative_dispute" ? { ...rule, ruleDeps: [regF38Window] } : rule),
    { ...regF1006_38.rules[0]!, legalId: regF38Window, name: "validation_period_days", kind: "parameter", inputDeps: [] },
  ],
};
const readyRegF38 = () => {
  composedGraph = regF1006_38;
  openLink(regF38, "dispute_collection_must_cease");
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38) as Awaited<ReturnType<typeof fetchRootInputs>>);
};
/** What a result says about whose answer it is, not the note on unanswered facts. */
const NOTICE = /^This run re(ported|corded) /;
const summitOnly = () => Response.json({ outputs: { duplicative_dispute: false }, trace: [] });

const runTab = () => within(screen.getByRole("navigation", { name: "Workspace views" })).queryByRole("button", { name: "Run" });
const graphTab = () => within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Graph" });

it("opens a view=run link on Run when the run check answers after the graph", async () => {
  composedGraph = regF1006_26;
  openLink(regF26, "legal_action_prohibited");
  const check = holdRunCheck();
  stubCalculate(() => computed());
  render(<GraphViewerApp />);
  // The graph is up and the check is not: Run waits for it instead of
  // reading "not checked yet" as "cannot run" and settling on Graph.
  expect(await screen.findByText("Checking whether this scope can run…")).toBeInTheDocument();
  expect(runTab()).toHaveAttribute("aria-current", "page");
  expect(graphTab()).not.toHaveAttribute("aria-current");
  check.answer(conventionCatalog);
  expect(await screen.findByRole("button", { name: "Run scenario" })).toBeInTheDocument();
  expect(runTab()).toHaveAttribute("aria-current", "page");
  expect(screen.queryByText("Checking whether this scope can run…")).not.toBeInTheDocument();
  expect(new URL(window.location.href).searchParams.get("view")).toBe("run");
});

it("shows how to count an entry under its question, in the file it's written for", async () => {
  const file = "us:statutes/26/1401", name = "self_employment_income", help = "Usually 92.35% of your profit, or 0 if that comes to less than $400.";
  const open = async (root: string) => {
    composedGraph = JSON.parse(JSON.stringify(graph).replaceAll(fixture.root, root).replaceAll("payment_amount", name)) as ProgramGraph;
    vi.mocked(fetchRootInputs).mockResolvedValueOnce([{ name, dtype: "decimal", default: 0, entity: "TaxUnit" }]);
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: [{ name, dtype: "decimal", default: 0, entity: "TaxUnit" }] });
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(root)}&view=run`);
    stubCalculate(() => computed());
    render(<GraphViewerApp />);
    return (await screen.findByText("Self Employment Income", { selector: "label span" })).closest("label")!;
  };
  expect(await open(file)).toHaveTextContent(help);
  cleanup();
  expect(await open("us:statutes/26/1402")).not.toHaveTextContent(help);
});

function snapGraph(names: string[]): ProgramGraph {
  const fileLegalId = "us:policies/example";
  const name = "snap_benefit_amount", legalId = `${fileLegalId}#${name}`;
  const inputs = names.map(name => ({
    name, entity: "Household", fileLegalId, legalId: `${fileLegalId}#input.${name}`,
  }));
  return {
    inputs, ownOutputs: [legalId], terminalOutputs: [legalId], relations: [],
    rules: [{ ...graph.rules[0]!, name, legalId, fileLegalId, entity: "Household", source: null, formula: null,
      inputDeps: inputs.map(input => input.legalId) }],
  };
}

const snapAnswer = (amount: number) => Response.json({ outputs: { snap_benefit_amount: amount }, trace: [] });

it.each(["ny", "ca", "co"])("keeps the %s SNAP rent example with its pay and recorded benefit", async (state) => {
  const program = pkg(`us-${state}`, state === "co" ? "co-snap" : "snap");
  const answers = { household_size: 2, employee_wages_received: 1200, household_shelter_costs_incurred: 901 };
  composedGraph = snapGraph(Object.keys(answers));
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([program]);
  vi.mocked(fetchInputMeta).mockResolvedValueOnce({
    dtypes: Object.fromEntries(Object.keys(answers).map(name => [name, "number"])), defaults: {},
  });
  window.history.replaceState({}, "", `/app?program=${program.jurisdiction}%2F${program.programId}&view=run`);
  const requests = stubCalculate(() => snapAnswer(478));
  render(<GraphViewerApp />);
  const form = within(await screen.findByRole("region", { name: "Household inputs" }));
  for (const [name, value] of Object.entries(answers)) {
    fireEvent.change(form.getByLabelText(humanizeRuleName(name)), { target: { value: String(value) } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  expect(requests[0]).toMatchObject({ values: answers });
  fireEvent.click(graphTab());
  await settle();
  expect(headline()).toBe("SNAP Benefit Amount478");
  // The adjustment fields use CURATED_SAMPLES for their examples.
  expect(screen.getByPlaceholderText("e.g. 1200")).toHaveValue(1200);
  expect(screen.getByPlaceholderText("e.g. 901")).toHaveValue(901);
});

describe("Colorado care costs", () => {
  const file = "us-co:regulations/10-ccr-2506-1/4.407.4";
  const paid = "dependent_care_expenses_paid", reimbursed = "dependent_care_reimbursed_or_paid_by_other_program";
  const slots = [paid, reimbursed, "monthly_rent"].map(name => ({ name, dtype: "decimal", default: 0, entity: "Household" }));
  const open = async (graphFile: string) => {
    const inputs = slots.map(({ name, entity }) => ({ name, entity, sample: 0, fileLegalId: graphFile, legalId: `${graphFile}#input.${name}` }));
    composedGraph = { ...graph, inputs, rules: [{ ...graph.rules[0]!, inputDeps: inputs.map(input => input.legalId) }] };
    stubCalculate(computed);
    render(<GraphViewerApp />);
    const form = within(await screen.findByRole("region", { name: "Household inputs" }));
    return (name: string) => form.getByText(humanizeRuleName(name), { selector: "label span" }).closest("label")!;
  };
  const openProgram = async (sources: (string | undefined)[], graphFile = file) => {
    const program = pkg("us-co", "co-snap");
    const entities = sources.map((source, index) => ({
      entity: index ? "Person" : "Household",
      inputs: slots.map(({ name, dtype }) => ({ name, dtype, default: 0, legal_id: source && `${source}#input.${name}` })),
    }));
    const api = await vi.importActual<typeof import("./api")>("./api");
    vi.stubGlobal("fetch", async () => Response.json({ data: { package: { entities, default_period: "2027-10" } } }));
    vi.mocked(fetchInputMeta).mockResolvedValueOnce(await api.fetchInputMeta(program));
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([program]);
    window.history.replaceState({}, "", "/app?program=us-co%2Fco-snap&view=run");
    return open(graphFile);
  };

  it("shows both sentences on the program using the package's sources and leaves rent alone", async () => {
    const label = await openProgram([file], fixture.root);
    expect(screen.getByText("This run is for October 2027.")).toBeInTheDocument();
    expect(label(paid)).toHaveTextContent(entries.ENTRY_HELP[file]![paid]!);
    expect(label(reimbursed)).toHaveTextContent(entries.ENTRY_HELP[file]![reimbursed]!);
    expect(label("monthly_rent").querySelector("small")).toBeNull();
  });

  it("shows both sentences on the file's own Run form", async () => {
    vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: slots });
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(file)}&view=run`);
    const label = await open(file);
    expect(label(paid)).toHaveTextContent(entries.ENTRY_HELP[file]![paid]!);
    expect(label(reimbursed)).toHaveTextContent(entries.ENTRY_HELP[file]![reimbursed]!);
  });

  it("hides different sentences for a shared name and keeps identical ones", async () => {
    const other = "us-co:test/other", lookup = entries.entryHelp;
    const spy = vi.spyOn(entries, "entryHelp").mockImplementation((source, name) =>
      source !== other ? lookup(source, name) : name === paid ? "Count only this week's costs." : lookup(file, name));
    try {
      const label = await openProgram([file, other]);
      expect(label(paid).querySelector("small")).toBeNull();
      expect(label(reimbursed)).toHaveTextContent(entries.ENTRY_HELP[file]![reimbursed]!);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    { reason: "no legal_id", sources: [undefined] },
    { reason: "a missing legal_id on a repeat", sources: [file, undefined] },
    { reason: "a file without help first", sources: [fixture.root, file] },
    { reason: "a file without help between two matches", sources: [file, fixture.root, file] },
  ])("leaves the question alone with $reason", async ({ sources }) => {
    const label = await openProgram(sources);
    expect(label(paid).querySelector("small")).toBeNull();
  });
});

it("leaves a view=run link for Graph once the run check refuses the scope", async () => {
  composedGraph = regF1006_26;
  openLink(regF26, "legal_action_prohibited");
  const check = holdRunCheck();
  stubCalculate(() => computed());
  render(<GraphViewerApp />);
  await screen.findByText("Checking whether this scope can run…");
  check.fail(Object.assign(new Error("This source is not available in the runtime's serving catalog."), { name: "RunUnavailableError" }));
  await waitFor(() => expect(graphTab()).toHaveAttribute("aria-current", "page"));
  expect(runTab()).not.toBeInTheDocument();
  expect(screen.getByText("Run unavailable.")).toBeInTheDocument();
  expect(screen.queryByText("Checking whether this scope can run…")).not.toBeInTheDocument();
});

// Every address a visitor can open a file's Run by. A law page links the file.
it.each(PAUSED_FILES.flatMap(({ root, reason, issue }) => {
  const rule = `${root}#credit`;
  const addresses: Array<{ form: string; query: Record<string, string> }> = [
    { form: "the file", query: { compose: root } },
    { form: "a rule in it", query: { compose: rule } },
    { form: "the file with view=run", query: { compose: root, view: "run" } },
    { form: "a rule with view=run", query: { compose: root, selection: rule, view: "run" } },
  ];
  return addresses.map((address) => ({ ...address, root, reason, issue }));
}))("says why runs of $root are paused, opened by $form", async ({ query, root, reason, issue }) => {
  composedGraph = JSON.parse(JSON.stringify(graph).replaceAll(fixture.root, root)) as ProgramGraph;
  window.history.replaceState({}, "", `/app?${new URLSearchParams(query)}`);
  const refusal = Object.assign(new Error(reason), { name: "RunUnavailableError", issue });
  vi.mocked(fetchRootInputs).mockRejectedValueOnce(refusal);
  vi.mocked(fetchRootCatalog).mockRejectedValueOnce(refusal);
  const requests = stubCalculate(() => computed());
  render(<GraphViewerApp />);
  const line = (await screen.findByText("Run unavailable.")).closest<HTMLElement>("[role=status]")!;
  expect(line).toHaveTextContent(reason);
  if (issue) expect(within(line).getByRole("link")).toHaveAttribute("href", issue);
  else expect(within(line).queryByRole("link")).not.toBeInTheDocument();
  // The graph opens in place of Run, and the page offers no run.
  await waitFor(() => expect(graphTab()).toHaveAttribute("aria-current", "page"));
  expect(screen.queryByRole("button", { name: /^Run/ })).not.toBeInTheDocument();
  // Reading and the relationships stay, and offer no run either.
  const views = within(screen.getByRole("navigation", { name: "Workspace views" }));
  expect(views.getByRole("button", { name: "Read" })).toBeEnabled();
  fireEvent.click(views.getByRole("button", { name: "Relationships" }));
  expect(await screen.findByRole("region", { name: "Immediate dependencies" })).toBeInTheDocument();
  expect(screen.getByText("Run unavailable.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Run/ })).not.toBeInTheDocument();
  expect(fetchRootCatalog).toHaveBeenLastCalledWith(root);
  expect(requests).toEqual([]);
});

it("keeps a view=run link in Run, with a retry, when the run check cannot answer", async () => {
  composedGraph = regF1006_26;
  openLink(regF26, "legal_action_prohibited");
  const check = holdRunCheck();
  stubCalculate(() => computed());
  render(<GraphViewerApp />);
  await screen.findByText("Checking whether this scope can run…");
  // An outage is not a refusal: Run says the check went unanswered and the
  // link keeps view=run, so asking again (here or by reloading) can land.
  check.fail(new Error("The runtime could not check this source (503). Try again later."));
  expect(await screen.findByText("The runtime could not check whether this scope can run.")).toBeInTheDocument();
  expect(screen.queryByText("Checking whether this scope can run…")).not.toBeInTheDocument();
  expect(runTab()).toHaveAttribute("aria-current", "page");
  expect(new URL(window.location.href).searchParams.get("view")).toBe("run");
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Run scenario" })).toBeInTheDocument();
  expect(runTab()).toHaveAttribute("aria-current", "page");
});

it("uses recovered Boolean types and defaults after both catalog reads fail", async () => {
  composedGraph = regF1006_38;
  openLink(regF38, "dispute_collection_must_cease");
  const outage = new Error("The runtime could not check this source (503).");
  vi.mocked(fetchRootInputs).mockRejectedValueOnce(outage);
  vi.mocked(fetchRootCatalog).mockRejectedValueOnce(outage);
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  const retry = await screen.findByRole("button", { name: "Try again" });
  const inputs = boolSlots(regF1006_38).map((slot) => ({ ...slot, default: slot.name === DISPUTE_CEASE_INPUTS[0] }));
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs });
  fireEvent.click(retry);
  await screen.findByRole("button", { name: "Run scenario" });

  const fields = within(screen.getByRole("region", { name: "Business inputs" }));
  expect(fields.queryAllByRole("spinbutton")).toHaveLength(0);
  expect(fields.getAllByRole("combobox")).toHaveLength(5);
  const selector = fields.getByRole("combobox", { name: new RegExp(`^${humanizeRuleName(DISPUTE_CEASE_INPUTS[0]!)}`) });
  expect(within(selector).getByRole("option", { name: "true" })).toHaveProperty("selected", true);
});

it.each(["on the initial check", "after a retry"])("keeps catalog choices and their default %s when the graph supplies numeric input metadata", async (when) => {
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=run`);
  vi.mocked(fetchRootInputs).mockRejectedValueOnce(new Error("The runtime could not check this source (503)."));
  if (when === "after a retry") {
    vi.mocked(fetchRootCatalog).mockRejectedValueOnce(new Error("The runtime could not check this source (503)."));
  }
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({
    ...conventionCatalog,
    inputs: [{
      name: "payment_amount", dtype: "integer", default: 1, entity: "Payment",
      choices: [{ value: 1, label: "One payment" }, { value: 2, label: "Two payments" }],
    }],
  });
  stubCalculate(computed);
  render(<GraphViewerApp />);
  if (when === "after a retry") fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByRole("button", { name: "Run scenario" });
  const run = within(screen.getByRole("region", { name: "Scenario workspace" }));
  expect(run.queryByRole("spinbutton")).not.toBeInTheDocument();
  const selector = run.getByRole("combobox", { name: /^Payment Amount/i });
  expect(within(selector).getByRole("option", { name: "One payment" })).toHaveProperty("selected", true);
  expect(within(selector).getByRole("option", { name: "Two payments" })).toHaveValue("2");
});

it.each([false, true])("sends and shows a Boolean the visitor set back to its default of %s", async (stated) => {
  const [asked, untouched] = DISPUTE_CEASE_INPUTS as [string, string];
  composedGraph = regF1006_38;
  openLink(regF38, "dispute_collection_must_cease");
  const slots = boolSlots(regF1006_38).map((slot) => ({ ...slot, default: slot.name === asked ? stated : false }));
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: slots });
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  const requests = stubCalculate(() => Response.json({ outputs: { dispute_collection_must_cease: false }, trace: [] }));
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run scenario" });
  const run = within(screen.getByRole("region", { name: "Scenario workspace" }));
  const select = () => run.getByRole("combobox", { name: new RegExp(`^${humanizeRuleName(asked)}`) });
  const pick = (value: boolean) => fireEvent.change(select(), {
    target: { value: within(select()).getByRole<HTMLOptionElement>("option", { name: String(value) }).value },
  });
  pick(!stated);
  pick(stated);
  expect(within(select()).getByRole("option", { name: String(stated) })).toHaveProperty("selected", true);
  expect(run.getByText("1 input answered · unanswered facts count as zero or false, unless the program sets another default")).toBeInTheDocument();
  fireEvent.click(run.getByRole("button", { name: "Run scenario" }));
  const explanation = within(await screen.findByRole("region", { name: "Result explanation" }));
  const row = (name: string) => explanation.getByRole("row", { name: new RegExp(`^${humanizeRuleName(name)}`) });
  expect(row(asked)).toHaveTextContent(stated ? "True" : "False");
  // An input nobody touched stays out of the run and says so.
  expect(row(untouched)).toHaveTextContent("Not reported");
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) expect((request as { facts?: unknown }).facts).toEqual({ [asked]: stated });
});

it("sends a choice the visitor set back to its default", async () => {
  composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit" }] };
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=run`);
  const slots: RootInputSlot[] = [{
    name: "payment_amount", dtype: "integer", default: 1, entity: "TaxUnit",
    choices: [{ value: 1, label: "One payment" }, { value: 2, label: "Two payments" }],
  }];
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: slots });
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  const requests = stubCalculate(computed);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run scenario" });
  const select = screen.getByRole("combobox", { name: /^Payment Amount/i });
  fireEvent.change(select, { target: { value: "2" } });
  fireEvent.change(select, { target: { value: "" } });
  expect(within(select).getByRole("option", { name: "One payment" })).toHaveProperty("selected", true);
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  for (const request of requests) expect((request as { facts?: unknown }).facts).toEqual({ payment_amount: 1 });
});

it("sends a default picked for a name the catalog lists twice unchanged", async () => {
  const [asked] = DISPUTE_CEASE_INPUTS as [string];
  composedGraph = regF1006_38;
  openLink(regF38, "dispute_collection_must_cease");
  const slots = [...boolSlots(regF1006_38), ...boolSlots(regF1006_38).filter((slot) => slot.name === asked)];
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: slots });
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  const requests = stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run scenario" });
  const run = within(screen.getByRole("region", { name: "Scenario workspace" }));
  const select = run.getByRole("combobox", { name: new RegExp(`^${humanizeRuleName(asked)}`) });
  fireEvent.change(select, { target: { value: "true" } });
  fireEvent.change(select, { target: { value: "" } });
  expect(run.getByText(/^1 input answered/)).toBeInTheDocument();
  fireEvent.click(run.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) expect((request as { facts?: unknown }).facts).toEqual({ [asked]: false });
});

it("leaves a choice unanswered when entities sharing its name have their own defaults", async () => {
  const [asked] = DISPUTE_CEASE_INPUTS as [string];
  composedGraph = regF1006_38;
  openLink(regF38, "dispute_collection_must_cease");
  const slots = [{ name: asked, dtype: "bool", default: true, entity: "DebtCollectionAction" }, ...boolSlots(regF1006_38)];
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: slots });
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  const requests = stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run scenario" });
  const run = within(screen.getByRole("region", { name: "Scenario workspace" }));
  const select = run.getByRole("combobox", { name: new RegExp(`^${humanizeRuleName(asked)}`) });
  fireEvent.change(select, { target: { value: "true" } });
  fireEvent.change(select, { target: { value: "" } });
  expect(run.getByText(/^0 inputs answered/)).toBeInTheDocument();
  fireEvent.click(run.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  for (const request of requests) expect((request as { facts?: unknown }).facts).toEqual({});
});

it("keeps the whole form for a file link that chooses no rule", async () => {
  // The section reader links a whole file (no selection=): the module
  // summit the workspace opens on is a default, not the user's question.
  composedGraph = regF38Led;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}&view=run`);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38) as Awaited<ReturnType<typeof fetchRootInputs>>);
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  const run = await screen.findByRole("region", { name: "Scenario workspace" });
  expect(await within(screen.getByRole("region", { name: "Business inputs" })).findAllByRole("combobox")).toHaveLength(18);
  expect(within(run).queryByText(/inputs that feed/)).not.toBeInTheDocument();
  fireEvent.click(within(run).getByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent("Duplicative Dispute");
  expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
});

it("keeps all file-link inputs when the compose graph lists no terminal outputs", async () => {
  composedGraph = { ...regF38Led, terminalOutputs: [] };
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}&view=run`);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: boolSlots(regF1006_38) });
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  const run = await screen.findByRole("region", { name: "Scenario workspace" });
  const fields = within(await within(run).findByRole("region", { name: "Business inputs" }));
  expect(fields.getAllByRole("combobox")).toHaveLength(18);
  expect(within(run).queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
});

it("answers a shared Run link's standalone rule when its Boolean differs from the default", async () => {
  await fc.assert(fc.asyncProperty(fc.boolean(), async (selectedValue) => {
    composedGraph = regF1006_38;
    openLink(regF38, "failure_to_dispute_is_legal_admission");
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
    vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
    stubCalculate(() => Response.json({
      outputs: { failure_to_dispute_is_legal_admission: selectedValue, duplicative_dispute: !selectedValue }, trace: [],
    }));
    const workspace = render(<GraphViewerApp />);
    try {
      fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
      const result = await screen.findByRole("region", { name: "Result explanation" });
      expect(within(result).getByRole("heading", { level: 3 })).toHaveTextContent(new RegExp(`^Failure To Dispute Is Legal Admission\\s*${selectedValue ? "True" : "False"}$`));
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    } finally {
      workspace.unmount();
    }
  }), { examples: [[false], [true]], numRuns: 2 });
});

it("narrows a focus link that explicitly asks the default rule", async () => {
  composedGraph = regF1006_38;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}&focus=${encodeURIComponent(`${regF38}#duplicative_dispute`)}&view=run`);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);

  await screen.findByRole("button", { name: "Run scenario" });
  expect(within(screen.getByRole("region", { name: "Business inputs" })).getAllByRole("combobox")).toHaveLength(4);
  expect(screen.getByRole("button", { name: "Show all 18 inputs" })).toBeInTheDocument();
});

it.each(["plain", "recent"] as const)("uses the current %s entry's selection when reopening a file from Overview", async (entry) => {
  await fc.assert(fc.asyncProperty(fc.constantFrom("run", "structure"), async (firstView) => {
    composedGraph = regF38Led;
    overviewFile = regF38;
    const selection = `${regF38}#duplicative_dispute`;
    overviewRecent = entry === "recent" ? { target: regF38, selection, title: "Duplicative Dispute", view: "map", visitedAt: Date.now() } : undefined;
    const params = new URLSearchParams({ compose: regF38, view: firstView });
    if (entry === "plain") params.set("selection", selection);
    window.history.replaceState({}, "", `/app?${params}`);
    for (let open = 0; open < 2; open++) {
      vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
      vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
    }
    stubCalculate(summitOnly);
    const workspace = render(<GraphViewerApp />);

    try {
      await screen.findByRole("button", { name: "Run" });
      fireEvent.click(screen.getByRole("button", { name: "Overview" }));
      fireEvent.click(screen.getByRole("button", { name: "Open provision" }));
      fireEvent.click(await screen.findByRole("button", { name: "Run" }));
      await screen.findByRole("button", { name: "Run scenario" });
      expect(within(screen.getByRole("region", { name: "Business inputs" })).getAllByRole("combobox")).toHaveLength(entry === "recent" ? 4 : 18);
    } finally {
      workspace.unmount();
    }
  }), { examples: [["run"], ["structure"]], numRuns: 2 });
});

it("restores the Run entry's explicit selection on browser Back after reopening the same file", async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom("selection", "focus", "automatic", "standalone"), async (entry) => {
    window.sessionStorage.clear();
    composedGraph = regF38Led;
    overviewFile = regF38;
    const rule = entry === "standalone" ? "failure_to_dispute_is_legal_admission" : "duplicative_dispute";
    const selection = `${regF38}#${rule}`;
    const params = new URLSearchParams({ compose: regF38, view: "run" });
    if (entry !== "automatic") params.set(entry === "focus" ? "focus" : "selection", selection);
    window.history.replaceState({}, "", `/app?${params}`);
    for (let open = 0; open < 2; open++) {
      vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, inputs: boolSlots(regF1006_38) });
      vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
    }
    stubCalculate(summitOnly);
    const workspace = render(<GraphViewerApp />);
    const fieldCount = () => within(screen.getByRole("region", { name: "Business inputs" })).getAllByRole("combobox").length;
    const expected = entry === "selection" || entry === "focus" ? 4 : 18;
    const relationships = () => screen.getByRole("button", { name: "Relationships" });
    const selectedHeading = () => screen.getByRole("heading", { level: 1 });

    try {
      await screen.findByRole("button", { name: "Run scenario" });
      expect(fieldCount()).toBe(expected);
      expect(selectedHeading()).toHaveTextContent(humanizeRuleName(rule));
      if (entry === "automatic") {
        // Workspace navigation writes selection= for the default too.
        fireEvent.click(relationships());
        fireEvent.click(runTab()!);
        expect(new URL(window.location.href).searchParams.get("selection")).toBe(selection);
      }
      const runHref = window.location.href;
      fireEvent.click(relationships());
      expect(new URL(window.location.href).searchParams.get("view")).toBe("structure");
      fireEvent.click(screen.getByRole("button", { name: "Overview" }));
      fireEvent.click(screen.getByRole("button", { name: "Open provision" }));
      await screen.findByRole("button", { name: "Run" });
      expect(graphTab()).toHaveAttribute("aria-current", "page");
      expect(selectedHeading()).toHaveTextContent("Duplicative Dispute");

      await act(async () => {
        const navigation = new Promise<void>((resolve) => {
          window.addEventListener("popstate", () => resolve(), { once: true });
        });
        window.history.back();
        await navigation;
      });

      await waitFor(() => {
        expect(runTab()).toHaveAttribute("aria-current", "page");
        expect(selectedHeading()).toHaveTextContent(humanizeRuleName(rule));
        expect(fieldCount()).toBe(expected);
      });
      expect(window.location.href).toBe(runHref);
    } finally {
      workspace.unmount();
    }
  }), { examples: [["selection"], ["focus"], ["automatic"], ["standalone"]], numRuns: 4 });
}, 30_000);

// ── A file whose rules tie (#464) ──

const tiedNames = ["Duplicative Dispute", "Collection Overshadows Disclosed Rights", "Original Creditor Request Collection Must Cease", "Dispute Collection Must Cease"];
const openTiedFile = (query = "") => {
  composedGraph = regF1006_38;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}${query}`);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
};
const choice = () => screen.findByRole("region", { name: "Choose a rule" });
const choiceNames = async () => within(await choice()).getAllByRole("button").map((button) => button.querySelector("strong")?.textContent);
const canvasRoot = () => Object.keys(JSON.parse(screen.getByTestId("canvas-evidence").textContent!) as object)[0];
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const goBack = () => act(async () => {
  const navigation = new Promise<void>((resolve) => { window.addEventListener("popstate", () => resolve(), { once: true }); });
  window.history.back();
  await navigation;
});

it("lists a file's tied rules in its own order and presents none as chosen", async () => {
  openTiedFile("&view=run");
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  expect(await choiceNames()).toEqual(tiedNames);
  // No header, view, form or canvas stands for a rule yet, and neither the
  // address nor the recent list names one.
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Choose a rule");
  expect(screen.queryByRole("navigation", { name: "Workspace views" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Run a scenario" })).not.toBeInTheDocument();
  expect(screen.queryByTestId("canvas-evidence")).not.toBeInTheDocument();
  expect(new URL(window.location.href).searchParams.has("selection")).toBe(false);
  expect(readRecentRules()).toEqual([]);
  expect(screen.getByRole("button", { name: "← Overview" })).toBeInTheDocument();
});

it("treats a pick as if the link had named the rule", async () => {
  openTiedFile("&view=run");
  stubCalculate(() => Response.json({ outputs: { duplicative_dispute: false, dispute_collection_must_cease: true }, trace: [] }));
  const first = render(<GraphViewerApp />);
  fireEvent.click(within(await choice()).getByRole("button", { name: /^Dispute Collection Must Cease/ }));
  const check = async () => {
    expect(await screen.findByRole("button", { name: "Run scenario" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Choose a rule" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dispute Collection Must Cease");
    expect(within(screen.getByRole("region", { name: "Business inputs" })).getAllByRole("combobox")).toHaveLength(5);
    const params = new URL(window.location.href).searchParams;
    expect([params.get("compose"), params.get("selection"), params.get("view")]).toEqual([regF38, `${regF38}#dispute_collection_must_cease`, "run"]);
  };
  await check();
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent("Dispute Collection Must Cease");
  // The address alone, opened elsewhere, gives the same view.
  first.unmount();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", window.location.href);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
  render(<GraphViewerApp />);
  await check();
});

it.each(["duplicative_dispute", "dispute_collection_must_cease"])("draws the picked %s under its own header, also once its card closes", async (name) => {
  openTiedFile();
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  fireEvent.click(within(await choice()).getByRole("button", { name: new RegExp(`^${humanizeRuleName(name)}`) }));
  await screen.findByTestId("canvas-evidence");
  const agree = () => {
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(humanizeRuleName(name));
    expect(canvasRoot()).toBe(`${regF38}#${name}`);
  };
  agree();
  fireEvent.click(await screen.findByRole("button", { name: "Close inspector" }));
  expect(screen.queryByRole("button", { name: "Close inspector" })).not.toBeInTheDocument();
  agree();
  // Run still asks only that rule's questions.
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  expect(screen.getByText(/that feed/)).toHaveTextContent(humanizeRuleName(name));
  // A run keeps the header on it too, not on the first rule listed.
  fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Run again" });
  await settle();
  agree();
  expect(readRecentRules().map((item) => item.selection)).toEqual([`${regF38}#${name}`]);
});

it("returns to the list on browser Back, with nothing of the last pick on it", async () => {
  openTiedFile();
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  const listHref = window.location.href;
  fireEvent.click(within(await choice()).getByRole("button", { name: /^Dispute Collection Must Cease/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  await goBack();
  await goBack();
  expect(await choiceNames()).toEqual(tiedNames);
  expect(window.location.href).toBe(listHref);
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(screen.queryByText("Live")).not.toBeInTheDocument();
  fireEvent.click(within(await choice()).getByRole("button", { name: /^Collection Overshadows/ }));
  await screen.findByRole("navigation", { name: "Workspace views" });
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Collection Overshadows Disclosed Rights");
  expect(graphTab()).toHaveAttribute("aria-current", "page");
});

const h1 = () => screen.getByRole("heading", { level: 1 });
const pick = async (name: RegExp) => { fireEvent.click(within(await choice()).getByRole("button", { name })); };
const backButton = () => screen.getByRole("button", { name: /^Back to/ });
/** Clicks something that goes back and waits until the browser arrives. */
const traverse = (go: () => void) => act(async () => {
  const navigation = new Promise<void>((resolve) => { window.addEventListener("popstate", () => resolve(), { once: true }); });
  go();
  await navigation;
});
const headline = () => document.querySelector(".results-cell")?.textContent;
/** Runs from Relationships, then opens Graph. */
const runThenGraph = async () => {
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  fireEvent.click(views.getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Run again" });
  fireEvent.click(views.getByRole("button", { name: "Graph" }));
  return views;
};
const findRule = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.click(screen.getByRole("button", { name: `${name} Rule` }));
};

it.each(["pick", "link"])("keeps the rule from a %s in front while an input's card opens and closes", async (how) => {
  openTiedFile(how === "link" ? `&selection=${encodeURIComponent(`${regF38}#dispute_collection_must_cease`)}` : "");
  stubCalculate(() => Response.json({ outputs: { duplicative_dispute: false, dispute_collection_must_cease: true }, trace: [] }));
  render(<GraphViewerApp />);
  if (how === "pick") await pick(/^Dispute Collection Must Cease/);
  const views = await runThenGraph();
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: "received" } });
  fireEvent.click(screen.getByRole("button", { name: "Dispute Received By Debt Collector Input" }));
  expect(h1()).toHaveTextContent(/received/i);
  expect(headline()).toMatch(/^Dispute Collection Must CeaseYes$/i);
  fireEvent.click(await screen.findByRole("button", { name: "Close inspector" }));
  await settle();
  expect(h1()).toHaveTextContent("Dispute Collection Must Cease");
  expect(new URL(window.location.href).searchParams.get("selection")).toBe(`${regF38}#dispute_collection_must_cease`);
  expect(headline()).toMatch(/^Dispute Collection Must CeaseYes$/i);
});

it("stays on a rule outside the tie once its card closes", async () => {
  openTiedFile();
  composedGraph = { ...regF1006_38, terminalOutputs: [`${regF38}#duplicative_dispute`, `${regF38}#dispute_collection_must_cease`] };
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  findRule("Collection Overshadows Disclosed Rights");
  fireEvent.click(await screen.findByRole("button", { name: "Close inspector" }));
  await settle();
  expect(h1()).toHaveTextContent("Collection Overshadows Disclosed Rights");
});

it("stays on the parameter found after a pick when a file's tied rules are parameters", async () => {
  openTiedFile();
  composedGraph = { ...regF1006_38, rules: regF1006_38.rules.map((rule) => ({ ...rule, kind: "parameter" })) };
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.click(screen.getByRole("button", { name: /^Duplicative Dispute / }));
  fireEvent.click(await screen.findByRole("button", { name: "Close inspector" }));
  await settle();
  expect(h1()).toHaveTextContent("Duplicative Dispute");
});

it("walks the list as a step of the page's own Back button", async () => {
  openTiedFile();
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  findRule("Duplicative Dispute");
  expect(backButton()).toHaveAccessibleName("Back to previous rule");
  await traverse(() => fireEvent.click(backButton()));
  expect(h1()).toHaveTextContent("Dispute Collection Must Cease");
  expect(backButton()).toHaveAccessibleName("Back to the list of rules");
  await traverse(() => fireEvent.click(backButton()));
  expect(await choiceNames()).toEqual(tiedNames);
  // Forward opens the pick again, with the list still behind it.
  await traverse(() => window.history.forward());
  await screen.findByRole("navigation", { name: "Workspace views" });
  expect(h1()).toHaveTextContent("Dispute Collection Must Cease");
  await traverse(() => fireEvent.click(backButton()));
  // A second pick has the list behind it too, not the first pick.
  await pick(/^Collection Overshadows/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  expect(backButton()).toHaveAccessibleName("Back to the list of rules");
  await traverse(() => fireEvent.click(backButton()));
  expect(await choiceNames()).toEqual(tiedNames);
});

it("moves focus to the picked rule's heading", async () => {
  openTiedFile();
  render(<GraphViewerApp />);
  // A browser ignores focus() inside an inert page; jsdom doesn't.
  const inertAtFocus: boolean[] = [];
  const realFocus = HTMLElement.prototype.focus;
  const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options) { inertAtFocus.push(this.closest("[inert]") !== null); realFocus.call(this, options); });
  await pick(/^Dispute Collection Must Cease/);
  await waitFor(() => expect(inertAtFocus).toEqual([false]));
  expect(focus.mock.contexts).toEqual([h1()]);
  focus.mockRestore();
  expect(h1()).toHaveTextContent("Dispute Collection Must Cease");
  expect(h1()).toHaveFocus();
  // Once: later renders leave the focus where the reader puts it.
  const tab = screen.getByRole("button", { name: "Relationships" });
  tab.focus();
  fireEvent.click(tab);
  expect(tab).toHaveAttribute("aria-current", "page");
  expect(tab).toHaveFocus();
});

it("carries no card or isolation of the last pick through the list", async () => {
  openTiedFile();
  stubCalculate(() => Response.json({ outputs: { dispute_collection_must_cease: true, collection_overshadows_disclosed_rights: true }, trace: [] }));
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  fireEvent.click(await screen.findByRole("button", { name: "Isolate pinned" }));
  expect(await screen.findByRole("navigation", { name: "Isolation trail" })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  // Straight to the list, past the step between.
  await traverse(() => window.history.go(-2));
  await choice();
  const remembered: string[] = [];
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (_key, value) { remembered.push(value); });
  await pick(/^Collection Overshadows/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  await settle();
  setItem.mockRestore();
  expect(screen.queryByRole("navigation", { name: "Isolation trail" })).not.toBeInTheDocument();
  expect(remembered.filter((value) => value.startsWith("[") && value.includes("#dispute_collection_must_cease"))).toEqual([]);
  expect(new URL(window.location.href).searchParams.get("focus")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  expect(within(await screen.findByRole("region", { name: "Result explanation" })).getByRole("heading", { level: 3 })).toHaveTextContent("Collection Overshadows Disclosed Rights");
});

it("asks nothing when one rule leads or the link names a rule", async () => {
  for (const [served, query, heading] of [
    [regF38Led, "", "Duplicative Dispute"],
    [regF1006_38, `&selection=${encodeURIComponent(`${regF38}#duplicative_dispute`)}`, "Duplicative Dispute"],
    [regF1006_38, `&focus=${encodeURIComponent(`${regF38}#dispute_collection_must_cease`)}`, "Dispute Collection Must Cease"],
  ] as const) {
    openTiedFile(query);
    composedGraph = served;
    stubCalculate(summitOnly);
    const { unmount } = render(<GraphViewerApp />);
    await screen.findByRole("navigation", { name: "Workspace views" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(heading);
    expect(screen.queryByRole("region", { name: "Choose a rule" })).not.toBeInTheDocument();
    unmount();
    window.sessionStorage.clear();
  }
});

// The third of the tied rules reads this input and, here, this relation.
const creditorInput = `${regF38}#current_and_original_creditor_same`;
const creditorOf = `${regF38}#creditor_of_debt`;
const regF38Related: ProgramGraph = {
  ...regF1006_38,
  rules: regF1006_38.rules.map((rule) => rule.name === "original_creditor_request_collection_must_cease" ? { ...rule, relationDeps: [creditorOf] } : rule),
  relations: [{ legalId: creditorOf, name: "creditor_of_debt", fileLegalId: regF38 }],
};

it.each([
  ["selection", creditorInput, "Current And Original Creditor Same"],
  ["focus", creditorInput, "Current And Original Creditor Same"],
  ["selection", creditorOf, "Creditor Of Debt"],
  ["focus", creditorOf, "Creditor Of Debt"],
])("opens the node a %s link names (%s), led by the first tied rule that reads it", async (param, id, heading) => {
  openTiedFile(`&${param}=${encodeURIComponent(id)}`);
  composedGraph = regF38Related;
  stubCalculate(() => Response.json({ outputs: { duplicative_dispute: false, original_creditor_request_collection_must_cease: true }, trace: [] }));
  render(<GraphViewerApp />);
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  await settle();
  expect(h1()).toHaveTextContent(heading);
  expect(document.querySelector(".node-inspector-title")).toHaveTextContent(new RegExp(`^${heading}$`, "i"));
  expect(new URL(window.location.href).searchParams.get("selection")).toBe(id);
  expect(screen.queryByRole("region", { name: "Choose a rule" })).not.toBeInTheDocument();
  const lead = `${regF38}#original_creditor_request_collection_must_cease`;
  expect(canvasRoot()).toBe(lead);
  fireEvent.click(views.getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Run again" });
  fireEvent.click(views.getByRole("button", { name: "Graph" }));
  expect(headline()).toMatch(/^Original Creditor Request Collection Must CeaseYes$/i);
  fireEvent.click(await screen.findByRole("button", { name: "Close inspector" }));
  await settle();
  expect(h1()).toHaveTextContent("Original Creditor Request Collection Must Cease");
});

const thirtyRules = () => {
  const rules = Array.from({ length: 30 }, (_, index) => `rule_${index + 1}`).map((name) => ({ ...regF1006_38.rules[0]!, name, legalId: `${regF38}#${name}` }));
  rules[28] = { ...rules[28]!, inputDeps: [`${regF38}#reasonably_determined_same_creditor`] };
  const ids = rules.map((rule) => rule.legalId);
  composedGraph = { ...regF1006_38, rules, ownOutputs: ids, terminalOutputs: ids };
};

it.each(["selection", "focus"])("draws the rule a %s link names first, however far down a long tie it is", async (param) => {
  openTiedFile(`&${param}=${encodeURIComponent(`${regF38}#rule_30`)}`);
  thirtyRules();
  render(<GraphViewerApp />);
  await screen.findByTestId("canvas-evidence");
  expect(h1()).toHaveTextContent("Rule 30");
  expect(canvasRoot()).toBe(`${regF38}#rule_30`);
  // A rule found later is on the canvas too.
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.click(screen.getByRole("button", { name: "Rule 28 Rule" }));
  expect(h1()).toHaveTextContent("Rule 28");
  expect(canvasRoot()).toBe(`${regF38}#rule_28`);
  // One already there moves nothing.
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.click(screen.getByRole("button", { name: "Rule 3 Rule" }));
  expect(h1()).toHaveTextContent("Rule 3");
  expect(canvasRoot()).toBe(`${regF38}#rule_28`);
  // An input brings the rule that reads it.
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: "reasonably determined same" } });
  fireEvent.click(screen.getByRole("button", { name: "Reasonably Determined Same Creditor Input" }));
  expect(h1()).toHaveTextContent("Reasonably Determined Same Creditor");
  expect(canvasRoot()).toBe(`${regF38}#rule_29`);
});

it("leaves the canvas as it is when a rule is found in a file one rule leads", async () => {
  openTiedFile();
  thirtyRules();
  composedGraph = { ...composedGraph, rules: composedGraph.rules.map((rule, index) => index === 0 ? { ...rule, ruleDeps: [`${regF38}#rule_2`] } : rule) };
  render(<GraphViewerApp />);
  await screen.findByTestId("canvas-evidence");
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.click(screen.getByRole("button", { name: "Rule 28 Rule" }));
  expect(h1()).toHaveTextContent("Rule 28");
  expect(canvasRoot()).toBe(`${regF38}#rule_1`);
});

it("opens the entry's own rule when the browser jumps past the pick", async () => {
  openTiedFile();
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  findRule("Collection Overshadows Disclosed Rights");
  await traverse(() => window.history.go(-2));
  await choice();
  await traverse(() => window.history.go(2));
  await screen.findByRole("navigation", { name: "Workspace views" });
  await settle();
  expect(h1()).toHaveTextContent("Collection Overshadows Disclosed Rights");
  expect(canvasRoot()).toBe(`${regF38}#collection_overshadows_disclosed_rights`);
});

it.each([["read", "Read"], ["structure", "Relationships"]])("opens a pick from a view=%s link on that view", async (view, tab) => {
  openTiedFile(`&view=${view}`);
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  await waitFor(() => expect(views.getByRole("button", { name: tab })).toHaveAttribute("aria-current", "page"));
  expect(new URL(window.location.href).searchParams.get("view")).toBe(view);
});

it("returns to the list from a Run link's pick made before the canvas was ready", async () => {
  openTiedFile("&view=run");
  canvasHeld = true;
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("button", { name: "Run scenario" });
  await goBack();
  expect(await choiceNames()).toEqual(tiedNames);
});

it("carries nothing of the last pick into the next when its run ends on the list", async () => {
  openTiedFile("&view=run");
  let answer: (response: Response) => void = () => {};
  stubCalculate(() => new Promise<Response>((resolve) => { answer = resolve; }));
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await goBack();
  await choice();
  await act(async () => { answer(Response.json({ outputs: { dispute_collection_must_cease: true, collection_overshadows_disclosed_rights: false }, trace: [] })); });
  await settle();
  const remembered: string[] = [];
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (_key, value) { remembered.push(value); });
  await pick(/^Collection Overshadows/);
  await screen.findByRole("region", { name: "Result explanation" });
  setItem.mockRestore();
  expect(remembered.filter((value) => value.startsWith("[") && value.includes("#dispute_collection_must_cease"))).toEqual([]);
  expect(h1()).toHaveTextContent("Collection Overshadows Disclosed Rights");
});

it("shows neither a pending run nor its error on the list", async () => {
  openTiedFile("&view=run");
  let held = true;
  const waiting: (() => void)[] = [];
  const failed = () => Response.json({ message: "run failed (500)" }, { status: 500 });
  stubCalculate(() => held ? new Promise<Response>((resolve) => { waiting.push(() => resolve(failed())); }) : failed());
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await goBack();
  await choice();
  expect(screen.queryByRole("status", { name: "Computing" })).not.toBeInTheDocument();
  await act(async () => { held = false; waiting.forEach((release) => release()); });
  await settle();
  expect(await choiceNames()).toEqual(tiedNames);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  // It is still the run's error once a rule is open again.
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(graphTab());
  expect(await screen.findByRole("alert")).toHaveTextContent("run failed (500)");
});

it("describes the relationships the rule on screen reads, not the first tied one's", async () => {
  openLink(regF38, "dispute_collection_must_cease");
  const relations = ["creditor_of_debt", "collector_of_debt"].map((name) => describeRelation({ name, kind: "data_relation", data_relation: { arity: 2, arguments: ["TaxUnit", "Person"] } }, regF38));
  const reads: Record<string, string> = { duplicative_dispute: relations[0]!.legalId, dispute_collection_must_cease: relations[1]!.legalId };
  composedGraph = {
    ...regF1006_38,
    rules: [
      ...regF1006_38.rules.map((rule) => reads[rule.name] ? { ...rule, ruleDeps: [reads[rule.name]!] } : { ...rule, ruleDeps: rule.name === "failure_to_dispute_is_legal_admission" ? [] : [`${regF38}#days`] }),
      ...relations.map((relation) => ({ ...regF1006_38.rules[0]!, legalId: relation.legalId, name: relation.name, kind: "relation", inputDeps: [] })),
      { ...regF1006_38.rules[0]!, legalId: `${regF38}#days`, name: "days", kind: "parameter", inputDeps: [] },
    ],
  };
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ inputs: [], relationMembership: "explicit", relations });
  render(<GraphViewerApp />);
  fireEvent.click(within(await screen.findByRole("region", { name: "Relationships" })).getByRole("button"));
  const table = within(await screen.findByRole("region", { name: "Relationship roles" }));
  const rows = table.getAllByRole("row").slice(1).map((row) => row.textContent);
  expect(rows[0]).toMatch(/collector/i);
  expect(rows[1]).toMatch(/not read by dispute collection must cease/i);
  expect(rows[2]).toMatch(/creditor/i);
});

// ── Whose result it is ──

const otherFile = "us:regulations/12-cfr/1006/34";
const withTwin = (graph: ProgramGraph, name: string): ProgramGraph => {
  const own = graph.rules.find((rule) => rule.name === name)!;
  return { ...graph, rules: [...graph.rules, { ...own, legalId: `${otherFile}#${name}`, fileLegalId: otherFile }] };
};
const canvasValues = () => Object.fromEntries(Object.entries(JSON.parse(screen.getByTestId("canvas-evidence").textContent!) as Record<string, { value: unknown }>).map(([id, node]) => [id.split("#")[1], node.value]));

it.each([
  { file: "tied", certified: true, note: "Dispute Collection Must Cease" },
  { file: "tied", certified: false, note: "Dispute Collection Must Cease" },
  { file: "led", certified: true, note: "Duplicative Dispute" },
  { file: "led", certified: false, note: "Duplicative Dispute" },
])("never shows another file's result as the rule's own (a $file file, certified: $certified)", async ({ file, certified, note }) => {
  // The run's answer belongs to a rule of the same name in 1006.34.
  const [name, other] = file === "tied" ? ["dispute_collection_must_cease", "duplicative_dispute"] : ["duplicative_dispute", "dispute_collection_must_cease"];
  openTiedFile(file === "tied" ? `&selection=${encodeURIComponent(`${regF38}#${name}`)}` : "");
  composedGraph = withTwin(file === "tied" ? regF1006_38 : regF38Led, name!);
  stubCalculate(() => Response.json({
    outputs: { [name!]: true, [other!]: false },
    trace: [{ variable: name, value: true }],
    ...(certified && { provenance: { certificates: [{ variable: name, legal_id: `${otherFile}#${name}`, certificate_id: "c", claim: "computed" }] } }),
  }));
  render(<GraphViewerApp />);
  const views = await runThenGraph();
  const answer = humanizeRuleName(other!);
  expect(h1()).toHaveTextContent(humanizeRuleName(name!));
  expect(headline()).toMatch(new RegExp(`^${answer}No$`, "i"));
  // The canvas card and the inspector say nothing for the rule either.
  expect(canvasValues()).toMatchObject({ [name!]: null, [other!]: false });
  expect(document.querySelector(".node-inspector-title")).toHaveTextContent(new RegExp(humanizeRuleName(name!), "i"));
  expect(document.querySelector(".node-inspector-value")).toBeNull();
  // Run says the same.
  fireEvent.click(views.getByRole("button", { name: "Run" }));
  expect(within(await screen.findByRole("region", { name: "Result explanation" })).getByRole("heading", { level: 3 })).toHaveTextContent(answer);
  expect(screen.getByText(NOTICE)).toHaveTextContent(`This run reported no value for ${note}, so this shows ${answer}.`);
});

it.each(["tied", "led"])("shows no result in a %s file when the run's only one is a namesake's", async (file) => {
  const name = file === "tied" ? "dispute_collection_must_cease" : "duplicative_dispute";
  openTiedFile(`&selection=${encodeURIComponent(`${regF38}#${name}`)}`);
  composedGraph = withTwin(file === "tied" ? regF1006_38 : regF38Led, name);
  stubCalculate(() => Response.json({
    outputs: { [name]: true }, trace: [],
    provenance: { certificates: [{ variable: name, legal_id: `${otherFile}#${name}`, certificate_id: "c", claim: "computed" }] },
  }));
  render(<GraphViewerApp />);
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  await settle();
  fireEvent.click(await views.findByRole("button", { name: "Run" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await screen.findByText(NOTICE)).toHaveTextContent(/^This run reported no value for [^,]+\.$/);
  expect(screen.queryByRole("region", { name: "Result explanation" })).not.toBeInTheDocument();
  fireEvent.click(views.getByRole("button", { name: "Graph" }));
  expect(screen.getByText("Scenario result")).toBeInTheDocument();
  expect(headline()).toBeUndefined();
});

it("names the rule that leads when an input's card is open and the run didn't report it", async () => {
  openTiedFile(`&selection=${encodeURIComponent(`${regF38}#dispute_collection_must_cease`)}`);
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  await runThenGraph();
  fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: "received" } });
  fireEvent.click(screen.getByRole("button", { name: "Dispute Received By Debt Collector Input" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  expect(await screen.findByText(NOTICE)).toHaveTextContent("This run reported no value for Dispute Collection Must Cease, so this shows Duplicative Dispute.");
  fireEvent.click(screen.getByRole("button", { name: "Edit inputs" }));
  expect(screen.getByText(/that feed/)).toHaveTextContent("Showing the 5 inputs that feed Dispute Collection Must Cease.");
});

// These hold on a file one rule leads, before and after tied files were handled.
it("headlines an output the graph has no rule for by its name, after saying the leading rule has no answer", async () => {
  openTiedFile(`&selection=${encodeURIComponent(regF38Window)}`);
  composedGraph = regF38Led;
  stubCalculate(() => Response.json({ outputs: { grand_total: 5, duplicative_dispute: null }, trace: [] }));
  render(<GraphViewerApp />);
  await runThenGraph();
  expect(headline()).toBe("Grand Total5");
  expect(screen.getByText(NOTICE)).toHaveTextContent(/^This run reported no value for Duplicative Dispute\.$/);
});

it("headlines the isolated rule, not the summit outside it, and shows other cards their own value", async () => {
  openTiedFile();
  composedGraph = regF38Led;
  stubCalculate(() => Response.json({
    outputs: { duplicative_dispute: false, dispute_collection_must_cease: true, collection_overshadows_disclosed_rights: true },
    trace: [{ variable: "original_creditor_request_collection_must_cease", value: true }],
  }));
  render(<GraphViewerApp />);
  await runThenGraph();
  for (const name of ["Collection Overshadows Disclosed Rights", "Original Creditor Request Collection Must Cease"]) {
    findRule(name);
    expect(document.querySelector(".node-inspector-value")).toHaveTextContent("Yes");
  }
  findRule("Dispute Collection Must Cease");
  fireEvent.click(await screen.findByRole("button", { name: "Isolate pinned" }));
  expect(headline()).toMatch(/^Dispute Collection Must CeaseYes$/i);
});

it("reads a shared name as the higher-ranked rule when neither is on screen", async () => {
  const name = "duplicative_dispute";
  openTiedFile(`&selection=${encodeURIComponent(`${regF38}#dispute_collection_must_cease`)}`);
  const led = withTwin(regF38Led, name);
  composedGraph = { ...led, rules: [...led.rules].reverse() };
  stubCalculate(() => Response.json({
    outputs: { [name]: true }, trace: [],
    provenance: { certificates: [{ variable: name, legal_id: `${regF38}#${name}`, certificate_id: "c", claim: "computed" }] },
  }));
  render(<GraphViewerApp />);
  await runThenGraph();
  expect(headline()).toMatch(/^Duplicative DisputeYes$/i);
});

it("reads a shared name as the rule on screen, even below the namesake in the ranking", async () => {
  // The summit reads the 1006.34 rule of its own name; the reader is on that one.
  const name = "duplicative_dispute";
  const namesake = `${otherFile}#${name}`;
  openTiedFile(`&selection=${encodeURIComponent(namesake)}`);
  const led = withTwin(regF38Led, name);
  composedGraph = { ...led, rules: led.rules.map((rule) => rule.legalId === `${regF38}#${name}` ? { ...rule, ruleDeps: [namesake, regF38Window] } : rule) };
  stubCalculate(() => Response.json({
    outputs: { [name]: true, dispute_collection_must_cease: false }, trace: [],
    provenance: { certificates: [{ variable: name, legal_id: `${regF38}#${name}`, certificate_id: "c", claim: "computed" }] },
  }));
  render(<GraphViewerApp />);
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  await settle();
  fireEvent.click(await views.findByRole("button", { name: "Run" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await screen.findByText(NOTICE)).toHaveTextContent("This run reported no value for Duplicative Dispute, so this shows Dispute Collection Must Cease.");
  fireEvent.click(views.getByRole("button", { name: "Graph" }));
  expect(headline()).toMatch(/^Dispute Collection Must CeaseNo$/i);
});

it.each(["file one rule leads", "package whose rules tie"])("returns a %s to its first rule once a card closes, and runs from there", async (scope) => {
  if (scope.startsWith("file")) {
    openTiedFile();
    composedGraph = regF38Led;
  } else {
    composedGraph = regF1006_38;
    window.history.replaceState({}, "", "/app?program=us-co%2Fone&view=map");
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-co", "one")]);
  }
  stubCalculate(() => Response.json({ outputs: { duplicative_dispute: false, dispute_collection_must_cease: true }, trace: [] }));
  render(<GraphViewerApp />);
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  await settle();
  findRule("Dispute Collection Must Cease");
  expect(h1()).toHaveTextContent("Dispute Collection Must Cease");
  fireEvent.click(await screen.findByRole("button", { name: "Close inspector" }));
  await settle();
  expect(h1()).toHaveTextContent("Duplicative Dispute");
  fireEvent.click(views.getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Run again" });
  fireEvent.click(views.getByRole("button", { name: "Graph" }));
  await settle();
  expect(h1()).toHaveTextContent("Duplicative Dispute");
  expect(headline()).toMatch(scope.startsWith("file") ? /^Duplicative DisputeNo$/i : /^Dispute Collection Must CeaseYes$/i);
});

it("opens the rule the compose address itself names in a file that ties", async () => {
  openTiedFile();
  const named = `${regF38}#dispute_collection_must_cease`;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(named)}`);
  render(<GraphViewerApp />);
  await screen.findByRole("navigation", { name: "Workspace views" });
  await settle();
  expect(h1()).toHaveTextContent("Dispute Collection Must Cease");
  expect(canvasRoot()).toBe(named);
});

// ── The second outside review's four cases, each through the page ──

/** A file of rules that tie, opened on `lead`. */
const openRules = (names: string[], lead: string) => {
  openTiedFile(`&selection=${encodeURIComponent(`${regF38}#${lead}`)}`);
  const rules = names.map((name) => ({ ...regF1006_38.rules[0]!, name, legalId: `${regF38}#${name}` }));
  const ids = rules.map((rule) => rule.legalId);
  composedGraph = { ...regF1006_38, rules, ownOutputs: ids, terminalOutputs: ids };
};
const inspectorValue = () => document.querySelector(".node-inspector-value")?.textContent;

it.each([
  ["rules that tie", { z_rule: false }],
  ["one that leads", {}],
])("names a fallback in Graph by its whole name, after saying the chosen rule has no answer (%s)", async (file, outputs) => {
  openRules(["eligible", "snap_eligible", "z_rule"], "eligible");
  if (file === "one that leads") composedGraph.rules[2] = { ...composedGraph.rules[2]!, ruleDeps: [`${regF38}#eligible`] };
  stubCalculate(() => Response.json({ outputs, trace: [{ variable: "snap_eligible", value: true }] }));
  render(<GraphViewerApp />);
  const views = await runThenGraph();
  const note = "This run reported no value for Eligible, so this shows SNAP Eligible.";
  expect(h1()).toHaveTextContent(/^Eligible$/);
  expect(screen.getByText(NOTICE)).toHaveTextContent(note);
  expect(headline()).toBe("SNAP EligibleYes");
  expect(inspectorValue()).toBeUndefined();
  fireEvent.click(views.getByRole("button", { name: "Run" }));
  expect(screen.getByText(NOTICE)).toHaveTextContent(note);
  // Its own card carries its whole name too.
  fireEvent.click(views.getByRole("button", { name: "Graph" }));
  findRule("SNAP Eligible");
  expect(document.querySelector(".node-inspector-title")).toHaveTextContent(/^SNAP Eligible$/);
});

/** A file `eligible` leads, or `snap_eligible` where that is given and reads it. */
const openEligible = (query = "", reads?: string) => {
  openRules(["eligible", "snap_eligible", "helper"], "eligible");
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}${query}`);
  const [from, to] = reads === "snap_eligible" ? ["snap_eligible", "eligible"] : ["eligible", "helper"];
  composedGraph = { ...composedGraph, rules: composedGraph.rules.map((rule) => rule.name === from ? { ...rule, ruleDeps: [`${regF38}#${to}`] } : rule) };
};

it("gives every card with an answer its rule's whole name", async () => {
  openEligible(`&selection=${encodeURIComponent(`${regF38}#eligible`)}`, "snap_eligible");
  stubCalculate(() => Response.json({ outputs: { eligible: false, snap_eligible: true }, trace: [] }));
  render(<GraphViewerApp />);
  await runThenGraph();
  expect(screen.getByTestId("canvas-labels").textContent!.split("|")).toEqual(expect.arrayContaining(["Eligible", "SNAP Eligible"]));
  expect(screen.getByTestId("mini-graph").textContent).toMatch(/^Eligible ✗ false\|.*SNAP Eligible ✓ true$/);
  findRule("SNAP Eligible");
  expect(screen.getByTestId("mini-graph").textContent).toMatch(/^SNAP Eligible ✓ true\|Eligible ✗ false/);
  fireEvent.click(screen.getByRole("button", { name: "Isolate pinned" }));
  expect(within(await screen.findByRole("navigation", { name: "Isolation trail" })).getByRole("button", { name: "SNAP Eligible" })).toBeInTheDocument();
});

it.each([
  ["another rule has one", { snap_eligible: true }, [], "This run reported no value for Eligible, so this shows SNAP Eligible.", "SNAP EligibleYes"],
  ["nothing has one", { eligible: null }, [], "This run reported no value for Eligible.", undefined],
  ["only its trace has one", { snap_eligible: true }, [{ variable: "eligible", value: false }], null, "EligibleNo"],
])("counts the rule a plain file link opens on as chosen when %s", async (_, outputs, trace, note, shown) => {
  openEligible();
  stubCalculate(() => Response.json({ outputs, trace }));
  render(<GraphViewerApp />);
  const views = await runThenGraph();
  const check = () => note ? expect(screen.getByText(NOTICE)).toHaveTextContent(note) : expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  expect(h1()).toHaveTextContent(/^Eligible$/);
  expect(headline()).toBe(shown);
  check();
  fireEvent.click(views.getByRole("button", { name: "Run" }));
  check();
});

it("expects no answer from a parameter a file opens on", async () => {
  openRules(["rate"], "rate");
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}`);
  composedGraph.rules[0] = { ...composedGraph.rules[0]!, kind: "parameter" };
  stubCalculate(() => Response.json({ outputs: {}, trace: [] }));
  render(<GraphViewerApp />);
  await runThenGraph();
  expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
});

it("knows a rule's answer beside a namesake by the one source its trace names", async () => {
  openEligible();
  composedGraph = withTwin(composedGraph, "eligible");
  stubCalculate(() => Response.json({ outputs: { eligible: true, snap_eligible: false }, trace: [{ variable: "eligible", value: true, sources: [`${regF38}#eligible`] }] }));
  render(<GraphViewerApp />);
  await runThenGraph();
  expect(headline()).toBe("EligibleYes");
  expect(canvasValues()).toMatchObject({ eligible: true });
  expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
});

it("gives one answer in Run, Graph and the node card, and says when the run recorded two", async () => {
  openRules(["eligible", "z_rule"], "eligible");
  // One rule leads, so Graph's headline leaves the other's card its value.
  composedGraph = { ...composedGraph, rules: composedGraph.rules.map((rule) => rule.name === "z_rule" ? { ...rule, ruleDeps: [`${regF38}#eligible`] } : rule) };
  stubCalculate(() => Response.json({ outputs: { eligible: false, z_rule: true }, trace: [{ variable: `${regF38}#eligible`, value: true }] }));
  render(<GraphViewerApp />);
  const views = await runThenGraph();
  const both = "This run recorded two different answers for Eligible: False and True.";
  expect(inspectorValue()).toBe("✗ / ✓");
  expect(screen.getByText(NOTICE)).toHaveTextContent(both);
  fireEvent.click(views.getByRole("button", { name: "Run" }));
  expect(screen.getByText(NOTICE)).toHaveTextContent(both);
  expect(within(screen.getByRole("region", { name: "Result explanation" })).getByRole("heading", { level: 3 })).toHaveTextContent(/^Eligible\s*False$/);
  cleanup();
  // In a tied file it is the headline itself, also when only traces hold it.
  openRules(["eligible", "z_rule"], "eligible");
  stubCalculate(() => Response.json({ outputs: { z_rule: true }, trace: [{ variable: "eligible", value: true }, { variable: `${regF38}#eligible`, value: false }] }));
  render(<GraphViewerApp />);
  await runThenGraph();
  expect(headline()).toBe("EligibleNo");
  expect(screen.getByText(NOTICE)).toHaveTextContent(both);
});

it("keeps no earlier run's answer on a card that stays open", async () => {
  openRules(["eligible", "z_rule"], "eligible");
  // One rule leads, so Graph's headline leaves the other's card its value.
  composedGraph = { ...composedGraph, rules: composedGraph.rules.map((rule) => rule.name === "z_rule" ? { ...rule, ruleDeps: [`${regF38}#eligible`] } : rule) };
  let answer = true;
  stubCalculate(() => Response.json({ outputs: { eligible: answer, z_rule: true }, trace: [] }));
  render(<GraphViewerApp />);
  await runThenGraph();
  const card = screen.getByTestId("canvas-card");
  card.dataset.node = JSON.stringify({ kind: "rule", label: "eligible", legalId: `${regF38}#eligible`, value: "✓ true", showValues: true, meta: { legalId: `${regF38}#eligible` } });
  fireEvent.click(card);
  expect(inspectorValue()).toBe("✓ true");
  answer = false;
  fireEvent.click(screen.getByRole("button", { name: "Run again" }));
  await waitFor(() => expect(canvasValues()).toMatchObject({ eligible: false }));
  expect(inspectorValue()).toBe("No");
});

it.each(["picked from a tie", "leading its file"])("asks first for a rule %s when there are more than a run can trace", async (how) => {
  openRules(Array.from({ length: 200 }, (_, index) => `rule_${index + 1}`), "rule_200");
  // Not a unit's rule, which the request otherwise puts last.
  composedGraph = { ...composedGraph, rules: composedGraph.rules.map((rule) => rule.name === "rule_200" ? rule : { ...rule, entity: "Household" }) };
  if (how === "leading its file") {
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}`);
    composedGraph.rules[199] = { ...composedGraph.rules[199]!, ruleDeps: [`${regF38}#rule_199`] };
  }
  const requests = stubCalculate(({ variables }) => Response.json({ outputs: Object.fromEntries(variables.map((name) => [name, name === "rule_200"])), trace: [] }));
  render(<GraphViewerApp />);
  const views = await runThenGraph();
  expect(requests.map(({ variables }) => variables.length)).toEqual([96, 96]);
  expect(requests[0]!.variables[0]).toBe("rule_200");
  expect(headline()).toBe("Rule 200Yes");
  fireEvent.click(views.getByRole("button", { name: "Run" }));
  expect(within(await screen.findByRole("region", { name: "Result explanation" })).getByRole("heading", { level: 3 })).toHaveTextContent(/^Rule 200\s*True$/);
});

it("sends only what was answered for a picked rule, and calls the rest unanswered, not a sample", async () => {
  openTiedFile("&view=run");
  // Neither read confirms a default, so true, 9 and true are only samples.
  const [written, received, sent] = DISPUTE_CEASE_INPUTS;
  const samples: Record<string, unknown> = { [written!]: true, [received!]: 9, [sent!]: true };
  composedGraph = { ...regF1006_38, inputs: regF1006_38.inputs.map((input) => ({ ...input, sample: samples[input.name] ?? false })) };
  vi.mocked(fetchRootInputs).mockReset().mockRejectedValueOnce(new Error("The runtime could not check this source (503)."));
  const bodies: { facts: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url !== "/api/axiom/runtime/calculate") return Response.json({ content: "" });
    bodies.push(JSON.parse(String(init?.body)) as { facts: unknown });
    return Response.json({ outputs: { duplicative_dispute: false }, trace: [] });
  });
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  const field = (name: string) => screen.getByLabelText(new RegExp(`^${humanizeRuleName(name)}`));
  await screen.findByRole("button", { name: "Run scenario" });
  expect(field(written!)).toHaveDisplayValue("—");
  expect(field(received!)).toHaveValue(null);
  expect(field(sent!)).toHaveDisplayValue("—");
  fireEvent.change(field(written!), { target: { value: "false" } });
  fireEvent.change(field(received!), { target: { value: "0" } });
  expect(screen.getByText(/inputs answered/)).toHaveTextContent("2 inputs answered · unanswered facts count as zero or false, unless the program sets another default");
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  expect(bodies.map(({ facts }) => facts)).toEqual([{ [written!]: false, [received!]: 0 }]);
  // The notice comes first; both views say what the rest counted as.
  const notes = [
    "This run reported no value for Dispute Collection Must Cease, so this shows Duplicative Dispute.",
    "In this run, unanswered facts count as zero or false, unless the program sets another default.",
  ];
  expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual(notes);
  fireEvent.click(graphTab());
  expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual(notes);
  expect(JSON.parse(screen.getByTestId("canvas-defaults").textContent!)).toEqual({});
  const [root] = Object.values(JSON.parse(screen.getByTestId("canvas-evidence").textContent!) as Record<string, { children: { label: string; value: unknown }[] }>);
  expect(Object.fromEntries(root!.children.map(({ label, value }) => [label, value]))).toMatchObject({ [written!]: false, [received!]: 0, [sent!]: null });
  // Beside the result, an unanswered fact has no value: its sample was never sent.
  fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Relationships" }));
  const card = (name: string) => screen.getByRole("button", { name: new RegExp(`^Input ${humanizeRuleName(name)}`) });
  expect(card(written!)).toHaveTextContent("False");
  expect(card(received!)).toHaveTextContent("0");
  expect(card(sent!)).toHaveTextContent("Not reported");
});

/** The open card's row that says how its question was answered. */
const answeredRow = () => inspectorRow("Answered") ?? inspectorRow("Question");

it.each([
  ["required", { required: true }],
  ["no_default", { no_default: true }],
  ["nothing", {}],
] as const)("starts a fact blank when the catalog gives it no default (%s), and sends false or 0", async (_, mark) => {
  const [filed, rent, other] = ["filed", "rent", "other"].map((name) => ({ ...graph.inputs[0]!, legalId: `${fixture.root}#input.${name}`, name, entity: "TaxUnit", sample: undefined }));
  composedGraph = { ...graph, rules: [{ ...graph.rules[0]!, inputDeps: [filed!, rent!, other!].map(({ legalId }) => legalId) }], inputs: [filed!, rent!, other!] };
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=run`);
  // As the API lists them: a mark or nothing, and no `default`.
  const slots: RootInputSlot[] = [filed!, rent!, other!].map(({ name }) => ({ name, dtype: name === "rent" ? "decimal" : "bool", entity: "TaxUnit", ...mark }));
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(slots));
  const requests = stubCalculate(() => computedCredit(1));
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run scenario" });
  await settle();
  expect(within(screen.getByLabelText(/^Filed/)).getAllByRole("option").map((option) => option.textContent)).toEqual(["—", "false", "true"]);
  expect(screen.getByLabelText(/^Rent/)).toHaveValue(null);
  fireEvent.change(screen.getByLabelText(/^Filed/), { target: { value: "false" } });
  fireEvent.change(screen.getByLabelText(/^Rent/), { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  expect(requests[0]).toMatchObject({ facts: { filed: false, rent: 0 } });
  expect(requests[0]).not.toHaveProperty("facts.other");
  fireEvent.click(graphTab());
  expect(JSON.parse(screen.getByTestId("canvas-defaults").textContent!)).toEqual({});
  const open = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: `${name} Input` }));
  };
  open("Filed");
  expect([inspectorValue(), answeredRow(), defaultRow()]).toEqual(["No", "by your scenario", undefined]);
  open("Other");
  expect([inspectorValue(), answeredRow(), defaultRow()]).toEqual([undefined, "unanswered", undefined]);
});

it("shows an input's open card the current run's answer, and names a default only where one stood in", async () => {
  composedGraph = withSample(7.25);
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&selection=${encodeURIComponent(fixture.input)}&view=map`);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce([amountSlot(3)]);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([amountSlot(3)]));
  stubCalculate(() => computedCredit(1));
  render(<GraphViewerApp />);
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  await waitFor(() => expect(answeredRow()).toBe("unanswered"));
  const typed = (value: string) => fireEvent.change(inspector()!.querySelector("input[type=number]")!, { target: { value } });
  const run = async (answer: string) => {
    fireEvent.click(views.getByRole("button", { name: "Relationships" }));
    const field = screen.getAllByRole("spinbutton")[0]!;
    fireEvent.change(field, { target: { value: answer } });
    if (answer === "5") {
      // Before any run, the form's own answer.
      fireEvent.click(views.getByRole("button", { name: "Graph" }));
      expect(answeredRow()).toBe("by your scenario");
      fireEvent.click(views.getByRole("button", { name: "Relationships" }));
    }
    fireEvent.click(await screen.findByRole("button", { name: /^Run (scenario|again)$/ }));
    await screen.findByRole("button", { name: "Run again" });
    await settle();
    fireEvent.click(views.getByRole("button", { name: "Graph" }));
  };
  const mini = () => screen.getByTestId("mini-graph").textContent!.split("|")[0];
  await run("5");
  const card = screen.getByTestId("canvas-card");
  card.dataset.node = JSON.stringify({ kind: "input", label: "payment_amount", legalId: fixture.input, source: "user", value: "5", showValues: true, meta: { legalId: fixture.input } });
  fireEvent.click(card);
  expect([inspectorValue(), mini(), answeredRow()]).toEqual(["5", "Payment Amount 5", "by your scenario"]);
  await run("6");
  expect([inspectorValue(), mini(), answeredRow()]).toEqual(["6", "Payment Amount 6", "by your scenario"]);
  await run("");
  // Also when opened again from its canvas card, and whatever is typed since.
  card.dataset.node = card.dataset.node!.replace('"value":"5"', '"value":"—"');
  fireEvent.click(card);
  typed("8");
  expect([inspectorValue(), mini(), answeredRow()]).toEqual([undefined, "Payment Amount 3", "by its default"]);
});

it("asks when the link names a rule the file doesn't have", async () => {
  openTiedFile(`&selection=${encodeURIComponent(`${regF38}#no_such_rule`)}`);
  render(<GraphViewerApp />);
  expect(await choiceNames()).toEqual(tiedNames);
});

it("shows a long tie twelve at a time and moves the keyboard to the first new rule", async () => {
  openTiedFile();
  const names = Array.from({ length: 30 }, (_, index) => `rule_${index + 1}`);
  const rules = names.map((name) => ({ ...regF1006_38.rules[0]!, name, legalId: `${regF38}#${name}` }));
  const ids = rules.map((rule) => rule.legalId);
  composedGraph = { ...regF1006_38, rules, ownOutputs: ids, terminalOutputs: ids };
  render(<GraphViewerApp />);
  const rows = () => screen.getAllByRole("button", { name: /^Rule \d+/ });
  await choice();
  expect(rows()).toHaveLength(12);
  fireEvent.click(screen.getByRole("button", { name: "Show 18 more" }));
  expect(rows()).toHaveLength(30);
  expect(rows()[12]).toHaveFocus();
});

it("asks only the facts the selected rule reads, says Scenario, and answers that rule", async () => {
  composedGraph = regF1006_38;
  openLink(regF38, "dispute_collection_must_cease");
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38) as Awaited<ReturnType<typeof fetchRootInputs>>);
  const requests = stubCalculate(() => Response.json({
    outputs: { duplicative_dispute: false, collection_overshadows_disclosed_rights: false, original_creditor_request_collection_must_cease: false, dispute_collection_must_cease: true, failure_to_dispute_is_legal_admission: false },
    trace: [],
  }));
  render(<GraphViewerApp />);
  const run = await screen.findByRole("region", { name: "Scenario workspace" });
  // No household here: the entity is a business.
  expect(within(run).getByRole("heading", { level: 2, name: "Scenario" })).toBeInTheDocument();
  expect(within(run).queryByText(/household/i)).not.toBeInTheDocument();
  expect(within(run).getByRole("navigation", { name: "Scenario composition" })).toBeInTheDocument();
  expect(within(run).getByText("0 inputs answered · unanswered facts count as zero or false, unless the program sets another default")).toBeInTheDocument();
  // The five facts 1006.38(d)(2) reads, not the module's eighteen.
  const shown = () => within(screen.getByRole("region", { name: "Business inputs" })).getAllByRole("combobox").map((select) => select.closest("label")!.querySelector("span")!.textContent);
  expect(shown().sort()).toEqual(DISPUTE_CEASE_INPUTS.map(humanizeRuleName).sort());
  expect(within(run).getByText(/Showing the 5 inputs that feed/)).toHaveTextContent("Showing the 5 inputs that feed Dispute Collection Must Cease.");
  // This fixture's uncategorized inputs follow the five when expanded.
  fireEvent.click(within(run).getByRole("button", { name: "Show all 18 inputs" }));
  expect(shown()).toHaveLength(18);
  expect(shown().slice(0, 5).sort()).toEqual(DISPUTE_CEASE_INPUTS.map(humanizeRuleName).sort());
  const legends = within(run).getAllByRole("group").map((group) => group.querySelector("legend")?.textContent);
  expect(legends).toEqual(["Feeds Dispute Collection Must Cease", "Other inputs"]);
  fireEvent.click(within(run).getByRole("button", { name: "Show only those 5" }));
  expect(shown()).toHaveLength(5);
  // Search still reaches the inputs the narrowed list leaves out.
  fireEvent.change(within(run).getByRole("searchbox", { name: "Find inputs across all entities" }), { target: { value: "model form" } });
  expect(within(run).getByText("Activity Is Use Of Model Form B 1 In Manner Described In Section 1006 34 D 2")).toBeInTheDocument();
  fireEvent.click(within(run).getByRole("button", { name: "Clear" }));
  // Answer two of the five and run.
  for (const name of ["written_dispute_submitted_within_validation_period", "dispute_received_by_debt_collector"]) {
    fireEvent.change(within(run).getByRole("combobox", { name: new RegExp(`^${humanizeRuleName(name)}`) }), { target: { value: "true" } });
  }
  expect(within(run).getByText("2 inputs answered · unanswered facts count as zero or false, unless the program sets another default")).toBeInTheDocument();
  fireEvent.click(within(run).getByRole("button", { name: "Run scenario" }));
  // The result answers the rule the link selected, not the module's
  // first-listed output.
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent("Dispute Collection Must Cease");
  expect(within(explanation).getByRole("heading", { level: 3 })).not.toHaveTextContent("Duplicative Dispute");
  expect(requests[0]?.root).toBe(regF38);
});

it("says so when the run reported no value for the selected rule, rather than answering another silently", async () => {
  readyRegF38();
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent("Duplicative Dispute");
  expect(screen.getByText(NOTICE)).toHaveTextContent("This run reported no value for Dispute Collection Must Cease, so this shows Duplicative Dispute.");
});

it("explains the fallback when the selected rule returns null", async () => {
  readyRegF38();
  stubCalculate(() => Response.json({ outputs: { duplicative_dispute: false, dispute_collection_must_cease: null }, trace: [] }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent(/^Duplicative Dispute\s*False$/);
  expect(screen.getByText(NOTICE)).toHaveTextContent("This run reported no value for Dispute Collection Must Cease, so this shows Duplicative Dispute.");
});

it.each([
  { source: "trace", outputs: {}, trace: [{ variable: "duplicative_dispute", value: false }] },
  { source: "qualified output", outputs: { [`${regF38}#duplicative_dispute`]: false }, trace: [] },
])("explains a $source fallback when the selected rule returns null", async ({ outputs, trace }) => {
  readyRegF38();
  stubCalculate(() => Response.json({ outputs: { ...outputs, dispute_collection_must_cease: null }, trace }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await screen.findByText(NOTICE)).toHaveTextContent("This run reported no value for Dispute Collection Must Cease, so this shows Duplicative Dispute.");
  const explanation = screen.getByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent(/^Duplicative Dispute\s*False$/);
});

it("keeps Graph's fallback ranking across evidence sources", async () => {
  await fc.assert(fc.asyncProperty(fc.oneof(fc.boolean(), fc.integer()), fc.boolean(), async (value, fromTrace) => {
    readyRegF38();
    const summit = `${regF38}#duplicative_dispute`;
    const outputs = { collection_overshadows_disclosed_rights: true, dispute_collection_must_cease: null };
    const response = fromTrace
      ? { outputs, trace: [{ variable: summit, value }] }
      : { outputs: { ...outputs, [summit]: value }, trace: [] };
    stubCalculate(() => Response.json(response));
    const { unmount } = render(<GraphViewerApp />);
    try {
      fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
      const explanation = await screen.findByRole("region", { name: "Result explanation" });
      const formatted = typeof value === "boolean" ? (value ? "True" : "False") : String(value);
      expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent(new RegExp(`^Duplicative Dispute\\s*${formatted}$`));
      expect(screen.getByText(NOTICE)).toHaveTextContent("so this shows Duplicative Dispute.");
    } finally {
      unmount();
    }
  }), { seed: 435, numRuns: 6, examples: [[false, true], [0, false]], endOnFailure: true });
}, 15000);

it("uses the higher-ranked qualified trace when its output is null", async () => {
  readyRegF38();
  stubCalculate(() => Response.json({
    outputs: { duplicative_dispute: null, collection_overshadows_disclosed_rights: true },
    trace: [{ variable: `${regF38}#duplicative_dispute`, value: false }],
  }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent(/^Duplicative Dispute\s*False$/);
});

it("uses the selected rule only after an instance has a recorded value", async () => {
  readyRegF38();
  composedGraph = { ...regF1006_38, terminalOutputs: [`${regF38}#dispute_collection_must_cease`, ...regF1006_38.terminalOutputs] };
  let instanceValue: number | null = null;
  stubCalculate(() => Response.json({
    outputs: { duplicative_dispute: false, dispute_collection_must_cease: null },
    trace: [{ variable: "dispute_collection_must_cease", value: null, instances: [{ entity_id: "business:1", value: instanceValue }] }],
  }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = () => within(screen.getByRole("region", { name: "Result explanation" }));
  await screen.findByRole("region", { name: "Result explanation" });
  expect(explanation().getByRole("heading", { level: 3 })).toHaveTextContent(/^Duplicative Dispute\s*False$/);

  instanceValue = 0;
  fireEvent.click(explanation().getByRole("button", { name: "Edit inputs" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  expect(await screen.findByRole("heading", { level: 3, name: /^Dispute Collection Must Cease\s*0$/ })).toBeVisible();
  expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
});

it("keeps inputs editable when a selected rule has no reportable fallback", async () => {
  readyRegF38();
  stubCalculate(() => Response.json({ outputs: { dispute_collection_must_cease: null }, trace: [] }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await screen.findByText(NOTICE)).toHaveTextContent("This run reported no value for Dispute Collection Must Cease.");
  expect(screen.queryByRole("region", { name: "Result explanation" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit inputs" }));
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeVisible();
});

it("answers the headline when the selected rule's bare name is not its own", async () => {
  // Outputs come back by bare name; a second rule of the same name in
  // another file leaves dispute_collection_must_cease's value unattributable.
  readyRegF38();
  const own = regF1006_38.rules.find((rule) => rule.name === "dispute_collection_must_cease")!;
  const twin = { ...own, legalId: "us:regulations/12-cfr/1006/34#dispute_collection_must_cease", fileLegalId: "us:regulations/12-cfr/1006/34" };
  composedGraph = { ...regF1006_38, rules: [...regF1006_38.rules, twin] };
  stubCalculate(() => Response.json({ outputs: { duplicative_dispute: false, dispute_collection_must_cease: true }, trace: [] }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent("Duplicative Dispute");
  expect(within(explanation).queryByText(/did not report a value/)).not.toBeInTheDocument();
});

it("does not assign a hidden standalone namesake's certified result to the selected rule", async () => {
  readyRegF38();
  const name = "failure_to_dispute_is_legal_admission";
  const selected = regF1006_38.rules.find((rule) => rule.name === name)!;
  const otherFile = "us:regulations/12-cfr/1006/34";
  const namesake = { ...selected, fileLegalId: otherFile, legalId: `${otherFile}#${name}` };
  composedGraph = { ...regF1006_38, rules: [...regF1006_38.rules, namesake] };
  openLink(regF38, name);
  stubCalculate(() => Response.json({
    outputs: { [name]: false, duplicative_dispute: true },
    trace: [{ variable: name, value: false }],
    provenance: { certificates: [{ variable: name, legal_id: namesake.legalId, certificate_id: "other", claim: "computed" }] },
  }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent(/^Duplicative Dispute\s*True$/);
  expect(screen.getByText(NOTICE)).toHaveTextContent("This run reported no value for Failure To Dispute Is Legal Admission, so this shows Duplicative Dispute.");
});

it("keeps a user in Run when re-reading a scope that ran fails for a transient reason", async () => {
  composedGraph = regF1006_26;
  openLink(regF26, "legal_action_prohibited");
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_26) as Awaited<ReturnType<typeof fetchRootInputs>>);
  stubCalculate(() => Response.json({ error: "unknown_relation", message: "Relation member_of_unit is no longer declared." }, { status: 422 }));
  render(<GraphViewerApp />);
  const runButton = await screen.findByRole("button", { name: "Run scenario" });
  // The refusal asks for a re-read, and the runtime is briefly out.
  vi.mocked(fetchRootCatalog).mockRejectedValueOnce(new Error("The runtime could not check this source (503). Try again later."));
  const checks = vi.mocked(fetchRootCatalog).mock.calls.length;
  fireEvent.click(runButton);
  await waitFor(() => expect(vi.mocked(fetchRootCatalog).mock.calls.length).toBe(checks + 1));
  await waitFor(() => expect(screen.queryByText("Checking whether this scope can run…")).not.toBeInTheDocument());
  expect(screen.getByRole("region", { name: "Scenario workspace" })).toBeInTheDocument();
  expect(await screen.findByText("The runtime could not check whether this scope can run.")).toBeInTheDocument();
  expect(graphTab()).not.toHaveAttribute("aria-current");
  expect(new URL(window.location.href).searchParams.get("view")).toBe("run");
});

it.each(["before", "after"])("keeps a catalog outage and its retry visible when reopening Run %s the check fails", async (when) => {
  let attempts = 0;
  stubCalculate(() => ++attempts === 1 ? computed() : Response.json({ error: "unknown_relation", message: "Relation payment_of_tax_unit is no longer declared." }, { status: 422 }));
  // Apply the stage rule from the stylesheet mocked by this suite.
  const stageStyles = readFileSync("src/components/axiom/graph-viewer/workspace.css", "utf8").split("\n")
    .filter(line => line.includes('[data-run-stage="result"]') && line.includes(".workspace-run"));
  render(<><style>{stageStyles.join("\n")}</style><GraphViewerApp /></>);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));
  expect(await screen.findByRole("region", { name: "Result explanation" })).toBeVisible();

  const check = holdRunCheck();
  fireEvent.click(screen.getByRole("button", { name: "Relationships" }));
  fireEvent.click(screen.getByRole("button", { name: "Run again" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer declared");
  if (when === "before") {
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    // The form stands where the result was, until the check answers.
    expect(await runButton()).toBeVisible();
  }
  await act(async () => check.fail(new Error("The runtime could not check this source (503).")));
  if (when === "after") {
    expect(screen.getByRole("button", { name: "Relationships" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
  }

  const retry = await screen.findByText("Try again", { selector: "button" });
  expect(retry).toBeVisible();
  expect(screen.getByText("The runtime could not check whether this scope can run.")).toBeVisible();
  // The refused run took the last result with it.
  expect(screen.queryByRole("region", { name: "Result explanation" })).not.toBeInTheDocument();
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByText("Checking whether this scope can run…")).not.toBeInTheDocument());
  expect(screen.queryByText("The runtime could not check whether this scope can run.")).not.toBeInTheDocument();
  expect(await runButton()).toBeEnabled();
});

it("keeps the whole form when the selected rule reads every input", async () => {
  composedGraph = regF1006_26;
  openLink(regF26, "legal_action_prohibited");
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_26) as Awaited<ReturnType<typeof fetchRootInputs>>);
  stubCalculate(() => computed());
  render(<GraphViewerApp />);
  const run = await screen.findByRole("region", { name: "Scenario workspace" });
  expect(within(screen.getByRole("region", { name: "Debt Collection Action inputs" })).getAllByRole("combobox")).toHaveLength(4);
  expect(within(run).queryByText(/inputs that feed/)).not.toBeInTheDocument();
  expect(within(run).queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
});

it("keeps a program view's whole Run form: only a composed view narrows", async () => {
  // A program view's selection is the default summit unless the user
  // picks a rule; its form and result stay as they were.
  composedGraph = regF1006_38;
  window.history.replaceState({}, "", `/app?program=${encodeURIComponent("us/reg-f")}&selection=${encodeURIComponent(`${regF38}#dispute_collection_must_cease`)}&view=run`);
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([{ jurisdiction: "us", programId: "reg-f", runtimeId: "reg-f", mode: "compiled", status: "ok", defaultOutputs: [] }]);
  vi.mocked(fetchInputMeta).mockResolvedValueOnce({
    dtypes: Object.fromEntries(regF1006_38.inputs.map((input) => [input.name, "bool"])),
    defaults: Object.fromEntries(regF1006_38.inputs.map((input) => [input.name, false])),
  });
  render(<GraphViewerApp />);
  const run = await screen.findByRole("region", { name: "Scenario workspace" });
  expect(await within(screen.getByRole("region", { name: "Business inputs" })).findAllByRole("combobox")).toHaveLength(18);
  expect(within(run).queryByText(/inputs that feed/)).not.toBeInTheDocument();
  expect(within(run).getByRole("heading", { level: 2, name: "Scenario" })).toBeInTheDocument();
});

// The inspector's "Default" row and its answer field, on the Graph view. The
// law file's sample (7.25) differs from every default a runtime source names.
const withSample = (sample: number): ProgramGraph => ({ ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit", sample }] });
const amountSlot = (value: number): RootInputSlot => ({ name: "payment_amount", dtype: "decimal", default: value, entity: "TaxUnit" });
const personSlot = (value: number): RootInputSlot => ({ ...amountSlot(value), entity: "Person" });
const amountMeta = (value: number) => ({ dtypes: { payment_amount: "number" }, defaults: { payment_amount: value }, defaultEntities: new Map([["payment_amount", "TaxUnit"]]) });
const catalogWithInputs = (inputs: RootInputSlot[]) => ({ inputs, relationMembership: "convention" as const, relations: [] });
const inspector = () => document.querySelector(".node-inspector");
const inspectorRow = (label: string) => [...(inspector()?.querySelectorAll("dt") ?? [])].find((term) => term.textContent === label)?.nextElementSibling?.textContent;
const defaultRow = () => inspectorRow("Default");
const sampleRow = () => inspectorRow("Sample");
const answerPlaceholder = () => inspector()?.querySelector<HTMLInputElement>("input[type=number]")?.placeholder;
const refusedRelation = () => Response.json({ error: "unknown_relation", message: "Relation payment_of_tax_unit is no longer declared." }, { status: 422 });

/** Makes a refused run ask for a catalog re-read that answers `inputs`, and waits for it. */
async function reReadAnswering(inputs: RootInputSlot[]) {
  const reads = vi.mocked(fetchRootCatalog).mock.calls.length;
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(inputs));
  fireEvent.click(document.querySelector(".results-rerun")!);
  await waitFor(() => expect(vi.mocked(fetchRootCatalog).mock.calls.length).toBe(reads + 1));
  await settle();
}

async function runComposedInspector() {
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(answerPlaceholder()).toBeDefined());
}

async function startReRead(result: Promise<RootCatalog>) {
  const catalog = vi.mocked(fetchRootCatalog);
  const reads = catalog.mock.calls.length;
  catalog.mockImplementationOnce(() => result);
  const rerun = document.querySelector<HTMLButtonElement>(".results-rerun");
  await waitFor(() => expect(rerun).toBeEnabled());
  fireEvent.click(rerun!);
  await waitFor(() => expect(catalog).toHaveBeenCalledTimes(reads + 1));
}

/** The composed view's Run field, Relationships field and canvas defaults. */
async function shownDefaults() {
  const views = within(await screen.findByRole("navigation", { name: "Workspace views" }));
  const field = (region: string) => screen.getByRole("region", { name: region }).querySelector<HTMLInputElement | HTMLSelectElement>("input[type=number], select")!.value;
  fireEvent.click(await views.findByRole("button", { name: "Run" }));
  await screen.findByRole("button", { name: "Run scenario" });
  const run = field("Tax Unit fields");
  fireEvent.click(views.getByRole("button", { name: "Relationships" }));
  const relationships = field("Immediate dependencies");
  return { run, relationships, canvas: JSON.parse(screen.getByTestId("canvas-defaults").textContent!) as Record<string, unknown> };
}

it.each([
  { sample: 7.25, first: null, second: [], shown: { run: "", relationships: "", canvas: {} } },
  { sample: true, first: null, second: [], shown: { run: "", relationships: "", canvas: {} } },
  { sample: 7.25, first: [], second: [amountSlot(4)], shown: { run: "", relationships: "", canvas: {} } },
  { sample: 7.25, first: [amountSlot(3)], second: [amountSlot(4)], shown: { run: "", relationships: "", canvas: {} } },
  ...[[amountSlot(3), personSlot(2)], [personSlot(2), amountSlot(3)]].map((slots) => ({ sample: 7.25, first: slots, second: slots, shown: { run: "", relationships: "", canvas: {} } })),
  { sample: 7.25, first: [amountSlot(3)], second: [amountSlot(3)], shown: { run: "3", relationships: "3", canvas: { payment_amount: 3 } } },
  { sample: 7.25, first: null, second: [amountSlot(4)], shown: { run: "4", relationships: "4", canvas: { payment_amount: 4 } } },
])("shows in Run, Relationships and the canvas only a confirmed default ($first, then $second; sample $sample)", async ({ sample, first, second, shown }) => {
  composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit", sample }] };
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=map`);
  if (first) vi.mocked(fetchRootInputs).mockResolvedValueOnce(first);
  else vi.mocked(fetchRootInputs).mockRejectedValueOnce(new Error("The runtime could not check this source (503)."));
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(second));
  stubCalculate(() => computedCredit(1));
  render(<GraphViewerApp />);
  expect(await shownDefaults()).toEqual(shown);
  if (first !== second || shown.run) return;
  // Nor beside a result, once the run is in.
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Run again" });
  expect(screen.getByRole("button", { name: /^Input Payment Amount/ })).toHaveTextContent("Not reported");
});

it("lets an answer to an unconfirmed Relationships field be taken back", async () => {
  composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit", sample: true }] };
  vi.mocked(fetchRootInputs).mockResolvedValueOnce([]);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([]));
  render(<GraphViewerApp />);
  const field = within(await screen.findByRole("region", { name: "Immediate dependencies" })).getByRole("combobox");
  fireEvent.change(field, { target: { value: "true" } });
  expect(field).toHaveValue("true");
  expect(within(field).getByRole("option", { name: "—" })).toBeInTheDocument();
  fireEvent.change(field, { target: { value: "" } });
  expect(field).toHaveValue("");
  expect(within(field).getByRole("option", { name: "—" })).toHaveProperty("selected", true);
});

it("lets an answer picked from an unconfirmed field's choices be taken back", async () => {
  composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit", sample: 1 }] };
  const choices = [{ value: 1, label: "One" }, { value: 2, label: "Two" }];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce([{ ...amountSlot(3), dtype: "integer", choices }]);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([{ ...amountSlot(2), dtype: "integer", choices }]));
  render(<GraphViewerApp />);
  const field = within(await screen.findByRole("region", { name: "Immediate dependencies" })).getByRole("combobox");
  expect(within(field).getAllByRole("option").map((option) => option.textContent)).toEqual(["—", "One", "Two"]);
  fireEvent.change(field, { target: { value: "2" } });
  expect(field).toHaveDisplayValue("Two");
  expect(within(field).getByRole("option", { name: "—" })).toBeInTheDocument();
  fireEvent.change(field, { target: { value: "" } });
  expect(field).toHaveDisplayValue("—");
});

it("compares the choices of an input named constructor by its own entries", async () => {
  const input = { ...graph.inputs[0]!, legalId: `${fixture.root}#input.constructor`, name: "constructor", entity: "TaxUnit", sample: 2 };
  composedGraph = { ...graph, rules: [{ ...graph.rules[0]!, inputDeps: [input.legalId] }], inputs: [input] };
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=structure`);
  const slot = { ...amountSlot(3), name: "constructor" };
  vi.mocked(fetchRootInputs).mockResolvedValueOnce([slot]);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([slot]));
  render(<GraphViewerApp />);
  expect(await shownDefaults()).toEqual({ run: "3", relationships: "3", canvas: { constructor: 3 } });
});

it("withholds a TaxUnit default when an agreeing catalog also names a different Person default", async () => {
  composedGraph = withSample(7.25);
  const slots = [amountSlot(3), { ...amountSlot(2), entity: "Person" }];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(slots));
  stubCalculate(computed);
  render(<GraphViewerApp />);
  await runComposedInspector();
  expect(defaultRow()).toBeUndefined();
  expect(answerPlaceholder()).toBe("answer…");
});

it.each(["fails", "outlives the active scope"] as const)("uses an earlier successful empty re-read when the newer read %s", async (outcome) => {
  composedGraph = withSample(7.25);
  const slots = [amountSlot(3)];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(slots));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  await runComposedInspector();
  expect(answerPlaceholder()).toBe("default — 3");

  refuse = true;
  const earlier = Promise.withResolvers<RootCatalog>();
  const later = Promise.withResolvers<RootCatalog>();
  await startReRead(earlier.promise);
  await startReRead(later.promise);
  await act(async () => earlier.resolve(catalogWithInputs([])));
  expect(answerPlaceholder()).toBe("answer…");
  expect(defaultRow()).toBeUndefined();

  if (outcome === "fails") {
    await act(async () => later.reject(new Error("catalog request failed")));
    expect(answerPlaceholder()).toBe("answer…");
    expect(defaultRow()).toBeUndefined();
    return;
  }

  // Leave and reopen the same citation: the catalog response belongs to
  // the earlier visit even though the focus string matches again.
  overviewFile = fixture.root;
  overviewRecent = { target: fixture.root, selection: fixture.input, title: "Payment amount", view: "map", visitedAt: 0 };
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  const current = [amountSlot(9)];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(current);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(current));
  fireEvent.click(await screen.findByRole("button", { name: "Open provision" }));
  refuse = false;
  await runComposedInspector();
  expect(answerPlaceholder()).toBe("default — 9");
  await act(async () => later.resolve(catalogWithInputs([])));
  expect(answerPlaceholder()).toBe("default — 9");
  expect(defaultRow()).toBe("9");
});

it("labels a sample equal to a withdrawn runtime default as Sample", async () => {
  composedGraph = withSample(3);
  const slots = [amountSlot(3)];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(slots));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  await runComposedInspector();
  expect(defaultRow()).toBe("3");
  expect(answerPlaceholder()).toBe("default — 3");

  refuse = true;
  await reReadAnswering([amountSlot(2)]);
  expect(answerPlaceholder()).toBe("answer…");
  expect(defaultRow()).toBeUndefined();
  expect(sampleRow()).toBe("3");
});

const companionSlot: RootInputSlot = { name: "payment_amount", dtype: "text", default: "x", entity: "Person" };
const reReads = [
  { change: "changes a shared default", applied: [amountSlot(3), companionSlot], checked: [amountSlot(2), companionSlot] },
  { change: "lists no inputs", applied: [amountSlot(3)], checked: [] },
];

it.each(reReads)("withdraws the shown default when a later catalog $change", async ({ applied, checked }) => {
  composedGraph = withSample(7.25);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(applied);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(applied));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(answerPlaceholder()).toBe("default — 3"));
  expect(defaultRow()).toBe("3");
  // A re-read that agrees leaves the default named.
  refuse = true;
  await reReadAnswering(applied);
  expect(answerPlaceholder()).toBe("default — 3");
  expect(defaultRow()).toBe("3");
  // A disagreement clears the hint and the row falls back to its sample.
  await reReadAnswering(checked);
  expect(answerPlaceholder()).toBe("answer…");
  expect(defaultRow()).toBeUndefined();
  expect(sampleRow()).toBe("7.25");
});

it.each(reReads)("withholds the delayed default when an earlier catalog $change", async ({ applied, checked }) => {
  composedGraph = withSample(7.25);
  let answer: (slots: RootInputSlot[]) => void = () => {};
  vi.mocked(fetchRootInputs).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(applied));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(answerPlaceholder()).toBe("answer…"));
  expect(defaultRow()).toBeUndefined();
  expect(sampleRow()).toBe("7.25");
  refuse = true;
  await reReadAnswering(checked);
  await act(async () => answer(applied));
  await settle();
  expect(answerPlaceholder()).toBe("answer…");
  expect(defaultRow()).toBeUndefined();
  expect(sampleRow()).toBe("7.25");
  fireEvent.click(screen.getByRole("button", { name: "Edit inputs" }));
  // The Run field too leaves the withdrawn default out.
  expect(await screen.findByRole("spinbutton", { name: /^Payment amount$/i })).toHaveValue(null);
});

const pkg = (jurisdiction: string, programId: string) => ({ jurisdiction, programId, runtimeId: programId, mode: "package", status: "ready", defaultOutputs: [] });
/** Opens the first package and returns its program switch, which needs a second country on show. The fallback fixture default is 3. */
async function openPackage(first: string, second: string, meta: Awaited<ReturnType<typeof fetchInputMeta>> = amountMeta(3)) {
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-co", first), pkg("us-ny", second), pkg("nz", "best-start")]);
  vi.mocked(fetchInputMeta).mockResolvedValueOnce(meta);
  vi.mocked(fetchProgramGraph).mockResolvedValueOnce(withSample(7.25));
  vi.stubGlobal("fetch", async () => Response.json({ content: "" }));
  window.history.replaceState({}, "", `/app?program=${encodeURIComponent(`us-co/${first}`)}&selection=${encodeURIComponent(fixture.input)}`);
  render(<GraphViewerApp />);
  if (meta.defaults.payment_amount == null) {
    await waitFor(() => expect(sampleRow()).toBe("7.25"));
    expect(defaultRow()).toBeUndefined();
  } else {
    await waitFor(() => expect(defaultRow()).toBe(String(meta.defaults.payment_amount)));
  }
  return screen.getByTestId("program-switch-select");
}

it("keeps the next package's defaults off the graph still drawn when its own graph fails", async () => {
  const programs = await openPackage("co-snap", "ny-snap");
  vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(9));
  vi.mocked(fetchProgramGraph).mockRejectedValueOnce(new Error("graph request failed"));
  fireEvent.change(programs, { target: { value: "us-ny/ny-snap" } });
  await settle();
  expect(defaultRow()).toBeUndefined();
  expect(sampleRow()).toBe("7.25");
});

it("cannot calculate after a same-ID package switch fails to load the new graph", async () => {
  const programs = await openPackage("snap", "snap");
  const requests = stubCalculate(computed);
  const views = screen.getByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  expect(await screen.findByRole("spinbutton", { name: /^Payment amount$/i })).toHaveValue(3);

  vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(9));
  vi.mocked(fetchProgramGraph).mockRejectedValueOnce(new Error("New York graph request failed"));
  fireEvent.change(programs, { target: { value: "us-ny/snap" } });
  // The raw error stays in the console; the visitor reads a plain sentence.
  await screen.findByText("This could not be shown. Please try again.");
  expect(screen.queryByText(/New York graph request failed/)).toBeNull();

  const run = screen.queryByRole("button", { name: "Run scenario" });
  if (run) await act(async () => fireEvent.click(run));
  expect(requests).toEqual([]);
  expect(screen.queryByRole("spinbutton", { name: /^Payment amount$/i })).not.toBeInTheDocument();
});

it("keeps shared-ID package defaults scoped to the loaded graph through a failed switch and retry", async () => {
  await fc.assert(fc.asyncProperty(
    fc.tuple(fc.integer({ min: 1, max: 999 }), fc.integer({ min: 1, max: 999 }))
      .filter(([previous, next]) => previous !== next),
    fc.boolean(),
    async ([previous, next], graphFirst) => {
      try {
        const programs = await openPackage("snap", "snap", amountMeta(previous));
        const requests = stubCalculate(computed);
        const views = () => within(screen.getByRole("navigation", { name: "Workspace views" }));
        const runTab = () => views().queryByRole("button", { name: "Run" });
        fireEvent.click(runTab()!);
        const answer = await screen.findByRole("spinbutton", { name: /^Payment amount$/i });
        fireEvent.change(answer, { target: { value: "1000" } });
        fireEvent.click(views().getByRole("button", { name: "Graph" }));

        const failedGraph = Promise.withResolvers<ProgramGraph>();
        vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(next));
        vi.mocked(fetchProgramGraph).mockReturnValueOnce(failedGraph.promise);
        fireEvent.change(programs, { target: { value: "us-ny/snap" } });
        await act(async () => failedGraph.reject(new Error("New York graph request failed")));
        expect(await screen.findByRole("button", { name: "Retry" })).toBeEnabled();
        expect(runTab()).not.toBeInTheDocument();
        expect(defaultRow()).toBeUndefined();
        expect(sampleRow()).toBe("7.25");

        const retryGraph = Promise.withResolvers<ProgramGraph>();
        const retryMeta = Promise.withResolvers<Awaited<ReturnType<typeof fetchInputMeta>>>();
        vi.mocked(fetchProgramGraph).mockReturnValueOnce(retryGraph.promise);
        vi.mocked(fetchInputMeta).mockReturnValueOnce(retryMeta.promise);
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        if (graphFirst) {
          await act(async () => retryGraph.resolve(withSample(11)));
          expect(defaultRow()).toBeUndefined();
          expect(sampleRow()).toBe("11");
          await act(async () => retryMeta.resolve(amountMeta(next)));
        } else {
          await act(async () => retryMeta.resolve(amountMeta(next)));
          expect(defaultRow()).toBeUndefined();
          await act(async () => retryGraph.resolve(withSample(11)));
        }
        expect(defaultRow()).toBe(String(next));
        fireEvent.click(runTab()!);
        expect(await screen.findByRole("spinbutton", { name: /^Payment amount$/i })).toHaveValue(next);
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run scenario" })));
        expect(requests).toEqual([
          { jurisdiction: "us-ny", program_id: "snap", values: {}, variables: ["credit"] },
        ]);
      } finally {
        cleanup();
      }
    },
  ), { seed: 408, numRuns: 6 });
});

it("drops the last package's defaults when the next graph lands before its metadata", async () => {
  const programs = await openPackage("snap", "snap");
  vi.mocked(fetchInputMeta).mockImplementationOnce(() => new Promise(() => {}));
  vi.mocked(fetchProgramGraph).mockResolvedValueOnce(withSample(11));
  fireEvent.change(programs, { target: { value: "us-ny/snap" } });
  await waitFor(() => expect(sampleRow()).toBe("11"));
  expect(defaultRow()).toBeUndefined();
});

it("applies the metadata a retry recovers for the package on screen, though its graph request fails", async () => {
  await openPackage("co-snap", "ny-snap", { dtypes: {}, defaults: {} });
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(3));
  vi.mocked(fetchProgramGraph).mockRejectedValueOnce(new Error("graph request failed"));
  fireEvent.click(await screen.findByRole("button", { name: "Retry loading inputs" }));
  await settle();
  fireEvent.click(within(await screen.findByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(defaultRow()).toBe("3"));
});

it.each<[string | undefined, string]>([
  ["2026-01", "This run is for January 2026. "],
  ["2027-10", "This run is for October 2027. "],
  [undefined, ""],
  ["2026-13", ""],
  ["2025", ""],
])("names only a valid package month beside Run (default_period %s)", async (defaultPeriod, sentence) => {
  await openPackage("co-snap", "ny-snap", { ...amountMeta(3), defaultPeriod });
  openView("Run");
  const bar = (await runButton()).closest<HTMLElement>(".run-actions")!;
  const note = within(bar).getByText(/unanswered facts count as zero or false/);
  expect(note.textContent).toBe(`${sentence}0 inputs answered · unanswered facts count as zero or false, unless the program sets another default`);
  expect(bar).not.toHaveTextContent(/blank runs|the month this run computes/);
  expect(within(bar).queryByLabelText("Month")).not.toBeInTheDocument();
});

it("leaves the program month out until its graph loads", async () => {
  const pending = Promise.withResolvers<ProgramGraph>();
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-ny", "snap")]);
  vi.mocked(fetchInputMeta).mockResolvedValueOnce({ ...amountMeta(3), defaultPeriod: "2026-01" });
  vi.mocked(fetchProgramGraph).mockReturnValueOnce(pending.promise);
  window.history.replaceState({}, "", "/app?program=us-ny%2Fsnap&view=run");
  stubCalculate(computed);
  render(<GraphViewerApp />);
  await waitFor(() => expect(vi.mocked(fetchProgramGraph).mock.results.at(-1)?.value).toBe(pending.promise));
  expect(document.body).not.toHaveTextContent("This run is for");
  await act(async () => pending.resolve(graph));
  expect(await screen.findByText("This run is for January 2026.")).toBeInTheDocument();
});

it("sends no period for a program even when the URL names another month", async () => {
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-ny", "snap")]);
  vi.mocked(fetchInputMeta).mockResolvedValueOnce({ ...amountMeta(3), defaultPeriod: "2027-10" });
  window.history.replaceState({}, "", "/app?program=us-ny%2Fsnap&view=run&period=2026-12");
  const requests = stubCalculate(computed);
  render(<GraphViewerApp />);
  expect(await screen.findByText("This run is for October 2027.")).toBeInTheDocument();
  fireEvent.click(await runButton());
  await screen.findByText(/^In this run, unanswered facts/);
  expect(requests[0]).toMatchObject({ jurisdiction: "us-ny", program_id: "snap" });
  for (const request of requests) expect(request).not.toHaveProperty("period");
});

/** Opens a package's Run form; `answer` serves its calculations. */
async function runPackage(answer: (request: CalculateRequest) => Response) {
  await openPackage("co-snap", "ny-snap");
  const requests = stubCalculate(answer);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Run" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run scenario" })));
  await settle();
  return requests;
}
const missingInput = (...inputs: string[]) => Response.json({ error: "missing_input", inputs }, { status: 422 });

it("says beside a program's result what unanswered facts count as, and names those the answer lists", async () => {
  await runPackage(() => Response.json({
    outputs: { credit: 0 }, trace: [],
    defaulted_inputs: [{ name: "household_size", value: 1 }, { name: "member_is_student", value: false }],
  }));
  expect(await screen.findByText(/^In this run, unanswered facts count as zero or false, unless the program sets another default\./))
    .toHaveTextContent("Unanswered facts it may have used: Household Size (1), Member Is Student (false).");
});

it("names nothing where the answer lists no defaults", async () => {
  await runPackage(computed);
  expect((await screen.findByText(/^In this run, unanswered facts/)).textContent)
    .toBe("In this run, unanswered facts count as zero or false, unless the program sets another default.");
});

it("names the fact a program can't run without, and shows no result", async () => {
  const requests = await runPackage(() => missingInput("household_size"));
  expect((await screen.findAllByText("This program has no default for Household Size. Answer it and run again.")).length).toBeGreaterThan(0);
  expect(screen.queryByText(/certified/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  // Two requests, so that an answered run still fits the minute's limit.
  expect(requests.map(({ variables }) => variables)).toEqual([["credit"], []]);
  // Run stays: an answer is all it takes.
  expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled();
});

it("keeps an answer whose traced rule alone lacks a fact, and names the fact", async () => {
  await runPackage(({ variables }) => variables.length > 0 ? missingInput("household_size") : computed());
  expect(await screen.findByText(/^In this run, unanswered facts/)).toHaveTextContent("Some rules were left out, because at least one of them needs an answer for Household Size.");
});

it("spends few requests on the rules that lack a fact", async () => {
  composedGraph = withUntraceables(16);
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-co", "co-snap")]);
  vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(3));
  window.history.replaceState({}, "", "/app?program=us-co%2Fco-snap&view=run");
  const requests = stubCalculate(({ variables }) => variables.length > 0 ? missingInput("rent") : computed());
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  expect(await screen.findByText(/^In this run, unanswered facts/)).toBeInTheDocument();
  expect(requests).toHaveLength(6);
});

describe("an input the package starts at a placeholder", () => {
  const hint = "The maximum monthly SNAP allotment for the household’s size";
  const asked = "Answer this before you run: Payment Amount (the maximum monthly SNAP allotment for the household’s size).";
  const placeholderMeta = { ...amountMeta(292), unconfirmed: { payment_amount: true as const }, placeholders: { payment_amount: hint } };
  const openForm = async () => {
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-az", "snap")]);
    vi.mocked(fetchInputMeta).mockResolvedValueOnce(placeholderMeta);
    window.history.replaceState({}, "", "/app?program=us-az%2Fsnap&view=run");
    const requests = stubCalculate(computed);
    render(<GraphViewerApp />);
    return { requests, field: await screen.findByRole<HTMLInputElement>("spinbutton", { name: /^Payment Amount/ }) };
  };
  const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

  it("starts blank, says what belongs there, and sends no run until it is answered", async () => {
    const { requests, field } = await openForm();
    expect(field).toHaveValue(null);
    expect(field.closest("label")).toHaveTextContent(hint);
    expect(document.body).not.toHaveTextContent("292");
    await press("Run scenario");
    expect((await screen.findAllByText(asked)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(0);
    fireEvent.change(field, { target: { value: "298" } });
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    expect(requests[0]).toMatchObject({ values: { payment_amount: 298 } });
    expect(screen.queryByText(asked)).not.toBeInTheDocument();
  });

  it("asks for it, on its own entity, where the program's graph lacks the input", async () => {
    // As Arizona is served: 22 inputs in the graph, and the food plan amount
    // only in the package's own list.
    const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
    const needed = "Answer this before you run: Thrifty Food Plan Amount For Budgetary Unit Size (the maximum monthly SNAP allotment for the household’s size).";
    composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "Household" }] };
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-az", "snap")]);
    vi.mocked(fetchInputMeta).mockResolvedValueOnce({
      dtypes: { payment_amount: "number", [name]: "integer" },
      defaults: { payment_amount: 0, [name]: 292 },
      defaultEntities: new Map([["payment_amount", "Household"], [name, "Household"]]),
      unconfirmed: { [name]: true },
      placeholders: { [name]: hint },
    });
    window.history.replaceState({}, "", "/app?program=us-az%2Fsnap&view=run");
    const requests = stubCalculate(computed);
    render(<GraphViewerApp />);
    const household = within(await screen.findByRole("region", { name: "Household inputs" }));
    expect(household.getAllByRole("spinbutton")).toHaveLength(2);
    const field = household.getByRole<HTMLInputElement>("spinbutton", { name: /^Thrifty Food Plan Amount For Budgetary Unit Size/ });
    expect(field).toHaveValue(null);
    expect(field).toHaveAttribute("placeholder", "needed");
    expect(field).toHaveAttribute("title", hint);
    expect(document.body).not.toHaveTextContent("292");

    await press("Run scenario");
    expect((await screen.findAllByText(needed)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(0);

    fireEvent.change(field, { target: { value: "298" } });
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    expect(requests[0]).toMatchObject({ jurisdiction: "us-az", values: { [name]: 298 } });
    expect(screen.queryByText(needed)).not.toBeInTheDocument();
  });

  it("asks again once the answer is taken out", async () => {
    const { requests, field } = await openForm();
    fireEvent.change(field, { target: { value: "298" } });
    fireEvent.change(field, { target: { value: "" } });
    expect(field).toHaveValue(null);
    await press("Run scenario");
    expect((await screen.findAllByText(asked)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(0);
  });
});

describe("a number that a file's run starts at 1", () => {
  const hint = "enter a number";
  const slot = (more: Partial<RootInputSlot> = {}): RootInputSlot => ({ name: "payment_amount", dtype: "integer", default: 1, entity: "TaxUnit", ...more });
  const openForm = async (slots: RootInputSlot[], entity: string, relations: RootCatalog["relations"] = [], focus: string = fixture.root, answer: Parameters<typeof stubCalculate>[0] = computed, base: ProgramGraph = graph, read: Promise<RootInputSlot[]> = Promise.resolve(slots)) => {
    composedGraph = { ...base, inputs: [{ ...base.inputs[0]!, entity }] };
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(focus)}&view=run`);
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ inputs: slots, relationMembership: relations.length ? "explicit" : "convention", relations });
    vi.mocked(fetchRootInputs).mockReturnValueOnce(read);
    const requests = stubCalculate(answer);
    render(<GraphViewerApp />);
    await screen.findByRole("button", { name: "Run scenario" });
    return requests as { facts?: unknown; persons?: unknown }[];
  };
  const press = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
  const field = () => screen.getByRole<HTMLInputElement>("spinbutton", { name: /^Payment Amount/ });
  const waits = async (text: string, requests: unknown[]) => {
    await press("Run scenario");
    expect((await screen.findAllByText(`Answer this before you run: ${text} (${hint}).`)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(0);
  };

  it.each(["integer", "decimal"] as const)("starts blank, and no run goes out until it is answered, with 0 too (%s)", async (dtype) => {
    const requests = await openForm([slot({ dtype })], "TaxUnit");
    expect(field()).toHaveValue(null);
    expect(field()).toHaveAttribute("placeholder", "needed");
    await waits("Payment Amount", requests);
    fireEvent.change(field(), { target: { value: "0" } });
    expect(screen.queryByText(/^Answer this before you run/)).not.toBeInTheDocument();
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    for (const request of requests) expect(request.facts).toEqual({ payment_amount: 0 });
  });

  it("sends a 1 that somebody entered, and asks again once it is taken out", async () => {
    const requests = await openForm([slot()], "TaxUnit");
    fireEvent.change(field(), { target: { value: "1" } });
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    expect(requests[0]!.facts).toEqual({ payment_amount: 1 });
    // The answer stays for the next run.
    await press("Edit inputs");
    expect(field()).toHaveValue(1);
    requests.length = 0;
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    await press("Edit inputs");
    fireEvent.change(field(), { target: { value: "" } });
    requests.length = 0;
    await waits("Payment Amount", requests);
  });

  it("puts the line into the run bar, before the button, and says it again after a second click", async () => {
    const requests = await openForm([slot()], "TaxUnit");
    const run = screen.getByRole("button", { name: "Run scenario" }), bar = run.closest<HTMLElement>(".run-actions")!;
    expect(within(bar).queryByRole("alert")).not.toBeInTheDocument();
    await waits("Payment Amount", requests);
    const line = within(bar).getByRole("alert");
    expect(line).toHaveTextContent(`Answer this before you run: Payment Amount (${hint}).`);
    expect(line.nextElementSibling).toBe(run);
    // A new element, so a screen reader says it once more.
    await waits("Payment Amount", requests);
    expect(within(bar).getByRole("alert")).not.toBe(line);
    // An entry that is typed and taken out again brings back no alert: nobody clicked.
    fireEvent.change(field(), { target: { value: "2" } });
    fireEvent.change(field(), { target: { value: "" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waits("Payment Amount", requests);
    fireEvent.change(field(), { target: { value: "2" } });
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("puts every other error of a run there too", async () => {
    await openForm([slot({ default: 0 })], "TaxUnit", [], fixture.root, () => noVersion("credit"));
    await press("Run scenario");
    const bar = screen.getByRole("button", { name: "Run scenario" }).closest<HTMLElement>(".run-actions")!;
    expect(await within(bar).findByRole("alert")).toHaveTextContent(/has no formula version at 2026-11-01/);
  });

  it("asks on a link to one step of the file too", async () => {
    const requests = await openForm([slot()], "TaxUnit", [], fixture.output);
    await waits("Payment Amount", requests);
  });

  it("doesn't wait for a number that the form doesn't ask, nor for a choice that shows its default", async () => {
    const choices = [{ value: 1, label: "One payment" }, { value: 2, label: "Two payments" }];
    const requests = await openForm([slot({ choices }), slot({ name: "read_nowhere" })], "TaxUnit");
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
  });

  it.each(["division by zero", "parameter `payment_standard` has no value for key `0` at 2026-01-01"])("says which number to change where a 0 stops the run, and keeps the form open (%s)", async (message) => {
    let stopped = true;
    const requests = await openForm([slot()], "TaxUnit", [], fixture.root, () => stopped ? Response.json({ error: "runtime_error", message }, { status: 422 }) : computed());
    fireEvent.change(field(), { target: { value: "0" } });
    await press("Run scenario");
    expect((await screen.findAllByText("This can't be calculated with 0 for Payment Amount. Enter another number and run again.")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Run unavailable.")).not.toBeInTheDocument();
    expect(field()).toHaveValue(0);
    stopped = false;
    requests.length = 0;
    fireEvent.change(field(), { target: { value: "3" } });
    expect(screen.queryByText(/^This can't be calculated with 0/)).not.toBeInTheDocument();
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    expect(requests[0]!.facts).toEqual({ payment_amount: 3 });
    expect(screen.queryByText(/^This can't be calculated with 0/)).not.toBeInTheDocument();
  });

  it.each([["credit", true], ["phase_in", false]])("where a 0 stops only %s, names the number only if that is the result asked for", async (stops, names) => {
    const requests = await openForm([slot()], "TaxUnit", [], fixture.root, ({ variables }) =>
      variables.length === 0 || variables.includes(stops) ? Response.json({ error: "runtime_error", message: "division by zero" }, { status: 422 })
        : Response.json({ outputs: Object.fromEntries(variables.map((name) => [name, 7])), trace: [] }), withTraceOnlyRule);
    fireEvent.change(field(), { target: { value: "0" } });
    await press("Run scenario");
    await waitFor(() => expect(requests.length).toBeGreaterThan(1));
    await screen.findByRole("button", { name: names ? "Run scenario" : "Edit inputs" });
    expect(screen.queryAllByText(/^This can't be calculated with 0 for Payment Amount/).length > 0).toBe(names);
  });

  it.each([["credit", true], ["phase_in", false]])("where the API's words stop only %s, says them only if that is the result asked for", async (stops, says) => {
    const words = "The need table has no entry for 12 in January 2026. Its keys range from 1 to 10.";
    const requests = await openForm([slot()], "TaxUnit", [], fixture.root, ({ variables }) =>
      variables.length === 0 || variables.includes(stops) ? Response.json({ error: "withheld_output", message: words }, { status: 422 })
        : Response.json({ outputs: Object.fromEntries(variables.map((name) => [name, 7])), trace: [] }), withTraceOnlyRule);
    fireEvent.change(field(), { target: { value: "12" } });
    await press("Run scenario");
    await waitFor(() => expect(requests.length).toBeGreaterThan(1));
    await screen.findByRole("button", { name: says ? "Run scenario" : "Edit inputs" });
    expect(screen.queryAllByText(words).length > 0).toBe(says);
    expect(screen.queryByText("Run unavailable.")).not.toBeInTheDocument();
  });

  it("asks for the result alone where only its neighbour in a large file stops", async () => {
    const words = "The need table has no entry for 12 in January 2026. Its keys range from 1 to 10.";
    const requests = await openForm([slot()], "TaxUnit", [], fixture.root, ({ variables }) =>
      variables.length === 0 || variables.includes("phase_in") ? Response.json({ error: "withheld_output", message: words }, { status: 422 })
        : Response.json({ outputs: Object.fromEntries(variables.map((name) => [name, 7])), trace: [] }), withUntraceables(11));
    fireEvent.change(field(), { target: { value: "12" } });
    await press("Run scenario");
    await screen.findByRole("button", { name: "Edit inputs" });
    expect(screen.queryByText(words)).not.toBeInTheDocument();
    expect(requests.some(({ variables }) => variables.join() === "credit")).toBe(true);
    expect(requests.at(-1)!.variables).toContain("credit");
  });

  it("asks no more after a refusal of the whole request", async () => {
    const words = "We can't say yet who gets SSI or how much: our rules for it aren't complete.";
    const requests = await openForm([slot()], "TaxUnit", [], fixture.root, () => Response.json({ error: "withheld_output", message: words }, { status: 422 }), withTraceOnlyRule);
    fireEvent.change(field(), { target: { value: "2" } });
    await press("Run scenario");
    expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(1);
  });

  it("keeps the zero-input advice when the recovered result lists only null for the leading rule", async () => {
    await openForm([slot()], "TaxUnit", [], fixture.root, ({ variables }) =>
      variables.includes("credit")
        ? Response.json({ error: "runtime_error", message: "division by zero" }, { status: 422 })
        : Response.json({ outputs: { phase_in: 7, credit: null }, trace: [{ variable: "credit", value: null }] }), withTraceOnlyRule);
    fireEvent.change(field(), { target: { value: "0" } });
    await press("Run scenario");
    expect((await screen.findAllByText("This can't be calculated with 0 for Payment Amount. Enter another number and run again.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  });

  it("keeps the table's refusal when recovery gives only a null leading result", async () => {
    const words = "The need table has no entry for 12 in January 2026. Its keys range from 1 to 10.";
    await openForm([slot()], "TaxUnit", [], fixture.root, ({ variables }) =>
      variables.includes("credit")
        ? Response.json({ error: "withheld_output", message: words }, { status: 422 })
        : Response.json({ outputs: { phase_in: 7, credit: null }, trace: [] }), withTraceOnlyRule);
    fireEvent.change(field(), { target: { value: "12" } });
    await press("Run scenario");
    expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  });

  it.each([true, false])("shows a line that comes late only beside the entries it is about (edited meanwhile: %s)", async (edited) => {
    composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit" }] };
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&selection=${encodeURIComponent(fixture.input)}&view=run`);
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ inputs: [slot()], relationMembership: "convention", relations: [] });
    vi.mocked(fetchRootInputs).mockResolvedValueOnce([slot()]);
    let answer: (response: Response) => void = () => {}, late = false;
    const stopped = () => Response.json({ error: "runtime_error", message: "division by zero" }, { status: 422 });
    const requests = stubCalculate(() => (late ? new Promise<Response>((resolve) => { answer = resolve; }) : computed()));
    render(<GraphViewerApp />);
    await screen.findByRole("button", { name: "Run scenario" });
    fireEvent.change(field(), { target: { value: "3" } });
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Graph" }));
    // The graph's own field stays open while a run is under way.
    const type = (value: string) => fireEvent.change(inspector()!.querySelector("input[type=number]")!, { target: { value } });
    await waitFor(() => expect(answerPlaceholder()).toBeDefined());
    await waitFor(() => expect(document.querySelector(".results-rerun")).toBeInTheDocument());
    type("0");
    late = true;
    requests.length = 0;
    fireEvent.click(document.querySelector(".results-rerun")!);
    await waitFor(() => expect(requests).toHaveLength(1));
    if (edited) type("3");
    late = false;
    vi.stubGlobal("fetch", async () => stopped());
    await act(async () => answer(stopped()));
    await settle();
    expect(screen.queryAllByText(/^This can't be calculated with 0 for Payment Amount/).length > 0).toBe(!edited);
  });

  it("keeps the line when the same fields are read once more", async () => {
    let answer: (slots: RootInputSlot[]) => void = () => {};
    const read = new Promise<RootInputSlot[]>((resolve) => { answer = resolve; });
    const requests = await openForm([slot()], "TaxUnit", [], fixture.root, computed, graph, read);
    await waits("Payment Amount", requests);
    expect(vi.mocked(fetchRootInputs).mock.results.at(-1)?.value).toBe(read);
    await act(async () => answer([slot()]));
    await settle();
    expect(screen.getAllByText(/^Answer this before you run/).length).toBeGreaterThan(0);
  });

  it("doesn't blame a number that isn't 0", async () => {
    await openForm([slot()], "TaxUnit", [], fixture.root, () => Response.json({ error: "runtime_error", message: "division by zero" }, { status: 422 }));
    fireEvent.change(field(), { target: { value: "2" } });
    await press("Run scenario");
    expect(await screen.findByText("Run unavailable.")).toBeInTheDocument();
  });

  it("asks each person for their own", async () => {
    const requests = await openForm([slot({ entity: "Person" })], "Person");
    await waits("Payment Amount", requests);
    await press(/Add person/);
    expect(screen.queryByText(/^Answer this before you run/)).not.toBeInTheDocument();
    await waits("Payment Amount of Person 1, Payment Amount of Person 2", requests);
    for (const [person, value] of [["Person 1", "2"], ["Person 2", "0"]] as const) {
      await press(person);
      fireEvent.change(field(), { target: { value } });
    }
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
  });

  it("asks each item for its own, and nothing where there is none", async () => {
    const relation = describeRelation({ name: "payment_of_tax_unit", kind: "data_relation", data_relation: { arity: 2, arguments: ["TaxUnit", "Payment"] } }, fixture.root)!;
    const requests = await openForm([slot({ entity: "Payment" })], "Payment", [relation]);
    await press("＋ Add payment");
    await waits("Payment Amount of Payment 1", requests);
    await press("Remove Payment 1");
    expect(screen.queryByText(/^Answer this before you run/)).not.toBeInTheDocument();
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
  });
});

describe("a program graph without the final benefit rule", () => {
  const line = "This graph stops before the final benefit.";
  const openSnap = async (benefitRule: string | undefined, view: string) => {
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-ny", "snap")]);
    vi.mocked(fetchInputMeta).mockResolvedValueOnce({ ...amountMeta(3), benefitRule });
    window.history.replaceState({}, "", `/app?program=us-ny%2Fsnap&view=${view}`);
    render(<GraphViewerApp />);
    await screen.findByRole("navigation", { name: "Workspace views" });
    await settle();
  };
  it.each(["map", "structure"])("says so on the %s view", async (view) => {
    await openSnap("us-ny:made/up#snap_benefit", view);
    expect(screen.getByText(line)).toBeInTheDocument();
  });
  it("says nothing on the Run form", async () => {
    await openSnap("us-ny:made/up#snap_benefit", "run");
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });
  it.each([["has the rule", graph.rules[0]!.legalId], ["names no benefit rule", undefined]])("says nothing once the program %s", async (_, rule) => {
    await openSnap(rule, "map");
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  // A run's results can hold the benefit though the graph lacks its rule.
  const benefit = "us-ny:made/up#snap_benefit";
  it.each<[string, string | undefined, Record<string, number>, boolean]>([
    ["leave the benefit out", benefit, { credit: 0 }, true],
    ["hold it under its rule's name", benefit, { credit: 0, snap_benefit: 298 }, false],
    ["hold it under the package's name for it", benefit, { credit: 0, snap_benefit_amount: 298 }, false],
    ["hold it as a rule of the graph", graph.rules[0]!.legalId, { credit: 298 }, false],
    ["come from a program that names no benefit rule", undefined, { credit: 0 }, false],
  ])("tells on the Run view whether the results stop before the benefit: they %s", async (_, rule, outputs, stops) => {
    const said = "These results stop before the final benefit.";
    stubCalculate(() => Response.json({ outputs, trace: [] }));
    await openSnap(rule, "run");
    expect(screen.queryByText(said)).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run scenario" })); });
    await screen.findByText(/^In this run, unanswered facts/);
    expect(screen.queryAllByText(said)).toHaveLength(stops ? 1 : 0);
  });
});

/** Holds each calculate request open; `answer` settles the one sent at `index`. */
function holdCalculate() {
  const waiting: ((response: Response) => void)[] = [];
  const requests = stubCalculate(() => new Promise<Response>((resolve) => { waiting.push(resolve); }));
  return { requests, out: () => waiting.length, answer: (index: number, response: Response) => act(async () => { waiting[index]!(response); }) };
}
const secondFile = "us:statutes/26/24";
/** Leaves the file on screen through Overview for `target`, which holds `file`'s rules and an input of the same name. */
async function openAnother(target = secondFile, file = graph) {
  composedGraph = JSON.parse(JSON.stringify(file).replaceAll(fixture.root, target)) as ProgramGraph;
  overviewFile = target;
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open provision" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
}
const openView = (name: "Run" | "Graph" | "Relationships") => fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name }));
const runButton = () => screen.findByRole("button", { name: "Run scenario" });

it.each([
  ["answer", () => computedCredit(4321)],
  ["error", () => new Response(null, { status: 500 })],
  ["rate limit", () => new Response(null, { status: 429 })],
  ["missing endpoint", () => new Response(null, { status: 404 })],
  ["refusal", () => Response.json({ error: "compile_failed", message: "the first file was refused" }, { status: 422 })],
  ["role refusal", () => Response.json({ error: "relation_roles_required", message: "the first file needs roles" }, { status: 422 })],
])("drops a late %s for the file the visitor left", async (_kind, response) => {
  const run = holdCalculate();
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(await runButton());
  await waitFor(() => expect(run.out()).toBe(1));
  await openAnother();
  // The run left behind doesn't hold the new file's Run button.
  expect(await runButton()).toBeEnabled();
  const catalogReads = vi.mocked(fetchRootCatalog).mock.calls.length;
  await run.answer(0, response());
  await settle();
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  openView("Graph");
  expect(await screen.findByTestId("canvas-evidence")).not.toHaveTextContent("4321");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(/the first file|run failed|Too many runs|isn't available on this deployment/)).not.toBeInTheDocument();
  openView("Run");
  expect(await runButton()).toBeEnabled();
  // It asks nothing more either: no recovery requests, no catalog re-read.
  expect(run.requests).toHaveLength(1);
  expect(vi.mocked(fetchRootCatalog).mock.calls).toHaveLength(catalogReads);
});

it("drops an answer in hand when the visitor leaves during the second batch", async () => {
  // 112 rules to trace, so the run asks twice.
  composedGraph = withUntraceables(110);
  const run = holdCalculate();
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(await runButton());
  await waitFor(() => expect(run.out()).toBe(1));
  await run.answer(0, computedCredit(4321));
  await waitFor(() => expect(run.out()).toBe(2));
  expect(run.requests.map(({ variables }) => variables.length)).toEqual([96, 16]);
  await openAnother();
  // The second batch may fail without costing the run its answer, so a run
  // that stopped only there would still show the first batch's.
  await run.answer(1, computedCredit(4321));
  await settle();
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(await runButton()).toBeEnabled();
  openView("Graph");
  expect(await screen.findByTestId("canvas-evidence")).not.toHaveTextContent("4321");
  expect(run.requests).toHaveLength(2);
});

it("drops a late answer when the same file was left and opened again", async () => {
  const run = holdCalculate();
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(await runButton());
  await waitFor(() => expect(run.out()).toBe(1));
  await openAnother(fixture.root);
  await run.answer(0, computedCredit(4321));
  await settle();
  // Its answers went with the first visit, so its result has none to stand on.
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
});

it.each(["before", "after"])("shows the second file's answer when the first file's comes %s it", async (first) => {
  const run = holdCalculate();
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  fireEvent.click(await runButton());
  await waitFor(() => expect(run.out()).toBe(1));
  await openAnother();
  fireEvent.click(await runButton());
  await waitFor(() => expect(run.out()).toBe(2));
  expect(run.requests.map(({ root }) => root)).toEqual([fixture.root, secondFile]);
  if (first === "before") {
    await run.answer(0, computedCredit(4321));
    // The second file's run is still out, and still holds its button.
    expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Running…" })[0]).toBeDisabled();
    await run.answer(1, computedCredit(8765));
  } else {
    await run.answer(1, computedCredit(8765));
    await screen.findByRole("button", { name: "Dismiss results" });
    await run.answer(0, computedCredit(4321));
  }
  await settle();
  await screen.findByRole("button", { name: "Dismiss results" });
  expect(await runButton()).toBeEnabled();
  openView("Graph");
  expect(await screen.findByTestId("canvas-evidence")).toHaveTextContent("8765");
  expect(screen.getByTestId("canvas-evidence")).not.toHaveTextContent("4321");
});

it("drops a late answer for the program the visitor switched away from", async () => {
  const programs = await openPackage("co-snap", "ny-snap");
  const run = holdCalculate();
  openView("Run");
  fireEvent.click(await runButton());
  await waitFor(() => expect(run.out()).toBe(1));
  vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(9));
  vi.mocked(fetchProgramGraph).mockResolvedValueOnce(withSample(7.25));
  fireEvent.change(programs, { target: { value: "us-ny/ny-snap" } });
  await settle();
  await run.answer(0, computedCredit(4321));
  await settle();
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas-evidence")).not.toHaveTextContent("4321");
  expect(run.requests).toHaveLength(1);
});

const answerSelect = () => inspector()?.querySelector<HTMLSelectElement>("select.node-inspector-answer");
const optionsOf = (select: HTMLSelectElement | null | undefined) => [...(select?.options ?? [])].map((option) => option.text);
const amountChoices = (value: number, choices: number[]): RootInputSlot => ({ ...amountSlot(value), dtype: "integer", choices: choices.map((choice) => ({ value: choice, label: `Tier ${choice}` })) });
const booleanSlot = (value: boolean): RootInputSlot => ({ ...amountSlot(0), dtype: "bool", default: value });
const openInputOnRun = () => window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&selection=${encodeURIComponent(fixture.input)}&view=run`);
const taxUnitGraph = (sample: unknown): ProgramGraph => ({ ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit", sample: sample as number }] });

const temporaryFlag: RootInputSlot = {
  ...booleanSlot(false), default_when_unmentioned: true,
  default_when_unmentioned_from: 2025, default_when_unmentioned_until: 2028,
};

async function openBooleanRun(slot: RootInputSlot, period = "", answer: Parameters<typeof stubCalculate>[0] = computed) {
  composedGraph = taxUnitGraph(undefined);
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=run${period ? `&period=${period}` : ""}`);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce([slot]);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([slot]));
  const requests = stubCalculate(answer);
  render(<GraphViewerApp />);
  await runButton();
  const field = () => screen.getByRole<HTMLSelectElement>("combobox", { name: /^Payment Amount/i });
  const month = (value: string) => fireEvent.change(screen.getByLabelText("Month"), { target: { value } });
  const pick = (value: boolean) => fireEvent.change(field(), {
    target: { value: within(field()).getByRole<HTMLOptionElement>("option", { name: String(value) }).value },
  });
  return { field, month, pick, requests };
}

it("changes an untouched Boolean both ways with the month and sends no fact", async () => {
  const { field, month, requests } = await openBooleanRun(temporaryFlag, "2024-12");
  expect(field()).toHaveDisplayValue("false");
  month("2025-01");
  expect(field()).toHaveDisplayValue("true");
  month("2029-01");
  expect(field()).toHaveDisplayValue("false");
  month("2028-12");
  expect(field()).toHaveDisplayValue("true");
  fireEvent.click(await runButton());
  await screen.findByRole("region", { name: "Result explanation" });
  expect(requests[0]).toMatchObject({ period: "2028-12" });
  expect(requests[0]).toHaveProperty("facts", {});
});

it.each([false, true])("sends a stated %s inside the window and keeps it across both month changes", async (stated) => {
  const { field, month, pick, requests } = await openBooleanRun(temporaryFlag, "2026-03");
  expect(optionsOf(field())).toEqual(["true", "false"]);
  pick(false);
  if (stated) pick(true); // Back to the shown default is still an answer.
  for (const period of ["2026-03", "2029-01", "2028-12"]) {
    month(period);
    expect(field()).toHaveDisplayValue(String(stated));
    fireEvent.click(await runButton());
    const explanation = await screen.findByRole("region", { name: "Result explanation" });
    expect(requests.at(-1)).toMatchObject({ period, facts: { payment_amount: stated } });
    if (period !== "2028-12") fireEvent.click(within(explanation).getByRole("button", { name: "Edit inputs" }));
  }
});

it("uses the runtime's own month for a blank or cleared one, whatever today is, without sending a period", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2031-01-01T00:15:00Z"));
    const { field, month, requests } = await openBooleanRun({
      ...temporaryFlag, default_when_unmentioned_from: 2026, default_when_unmentioned_until: 2026,
    });
    expect(field()).toHaveDisplayValue("true");
    month("2030-12");
    expect(field()).toHaveDisplayValue("false");
    month("");
    expect(field()).toHaveDisplayValue("true");
    fireEvent.click(await runButton());
    await screen.findByRole("region", { name: "Result explanation" });
    expect(requests[0]).not.toHaveProperty("period");
    expect(requests[0]).toHaveProperty("facts", {});
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])("shows the file's own refusal for a blank no_default Boolean and sends %s", async (answer) => {
  const message = "Supply payment_amount for this tax unit.";
  let attempts = 0;
  const { field, pick, requests } = await openBooleanRun(
    { name: "payment_amount", dtype: "bool", entity: "TaxUnit", no_default: true }, "",
    () => ++attempts === 1 ? Response.json({ error: "missing_input", message }, { status: 422 }) : computed(),
  );
  expect(optionsOf(field())).toEqual(["—", "false", "true"]);
  expect(field()).toHaveDisplayValue("—");
  fireEvent.click(await runButton());
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(requests[0]).toHaveProperty("facts", {});
  pick(answer);
  expect(field()).toHaveDisplayValue(String(answer));
  fireEvent.click(await runButton());
  await screen.findByRole("region", { name: "Result explanation" });
  expect(requests[1]).toMatchObject({ facts: { payment_amount: answer } });
});

it.each([
  ["a Boolean", { ...amountSlot(0), dtype: "bool", default: true } as RootInputSlot, ["default — true", "false"], "true"],
  ["a choice", amountChoices(1, [1, 2]), ["default — Tier 1", "Tier 2"], "1"],
])("answers %s in Graph as in Run once a retry recovers its type", async (_kind, slot, options, shown) => {
  // The graph itself has no sample to type the input by.
  composedGraph = taxUnitGraph(undefined);
  openInputOnRun();
  const outage = new Error("The runtime could not check this source (503).");
  vi.mocked(fetchRootInputs).mockRejectedValueOnce(outage);
  vi.mocked(fetchRootCatalog).mockRejectedValueOnce(outage);
  stubCalculate(computed);
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  const retry = await screen.findByRole("button", { name: "Try again" });
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([slot]));
  fireEvent.click(retry);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(inspector()).not.toBeNull());
  expect(optionsOf(answerSelect())).toEqual(options);
  expect(defaultRow()).toBe(shown);
});

it.each(["first", "last"])("types an input in Graph from the readiness read when the inputs read fails %s, and lets a later one only withdraw", async (failure) => {
  composedGraph = taxUnitGraph(undefined);
  openInputOnRun();
  const inputs = Promise.withResolvers<RootInputSlot[]>();
  const catalog = Promise.withResolvers<RootCatalog>();
  vi.mocked(fetchRootInputs).mockImplementationOnce(() => inputs.promise);
  vi.mocked(fetchRootCatalog).mockImplementationOnce(() => catalog.promise);
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  await settle();
  const fail = () => act(async () => inputs.reject(new Error("inputs request failed")));
  if (failure === "first") await fail();
  await act(async () => catalog.resolve(catalogWithInputs([amountChoices(1, [1, 2])])));
  if (failure === "last") await fail();
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(optionsOf(answerSelect())).toEqual(["default — Tier 1", "Tier 2"]));
  refuse = true;
  await reReadAnswering([amountChoices(2, [1, 2])]);
  expect(optionsOf(answerSelect())).toEqual(["—", "Tier 1", "Tier 2"]);
  expect(defaultRow()).toBeUndefined();
});

it.each([
  { first: "names a default a re-read moves", reads: [[amountChoices(1, [1, 2])], [amountChoices(2, [1, 2])]], shown: ["—", "Tier 1", "Tier 2"] },
  { first: "lists no inputs", reads: [[], [amountChoices(2, [1, 2])]], shown: ["default — Tier 2", "Tier 1"] },
])("settles on the same choices in Graph and Run when the first readiness read $first and the inputs read fails after both", async ({ reads: [first, second], shown }) => {
  composedGraph = taxUnitGraph(undefined);
  openInputOnRun();
  const inputs = Promise.withResolvers<RootInputSlot[]>();
  vi.mocked(fetchRootInputs).mockImplementationOnce(() => inputs.promise);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(first!));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  const open = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name }));
  open("Graph");
  await waitFor(() => expect(document.querySelector(".results-rerun")).not.toBeNull());
  refuse = true;
  await reReadAnswering(second!);
  await act(async () => inputs.reject(new Error("inputs request failed")));
  expect(optionsOf(answerSelect())).toEqual(shown);
  open("Run");
  const field = await screen.findByRole<HTMLSelectElement>("combobox", { name: /^Payment Amount/i });
  expect(field.selectedOptions[0]?.text).toBe(shown[0]!.replace("default — ", ""));
});

it("keeps the second file's default when the first file's inputs read fails after the visitor left", async () => {
  composedGraph = taxUnitGraph(undefined);
  const inputs = Promise.withResolvers<RootInputSlot[]>();
  const second = [amountSlot(4)];
  vi.mocked(fetchRootInputs).mockImplementationOnce(() => inputs.promise).mockResolvedValueOnce(second);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([amountSlot(9)])).mockResolvedValueOnce(catalogWithInputs(second));
  stubCalculate(computed);
  render(<GraphViewerApp />);
  // The first file's catalog is in, and its inputs read is still out.
  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  expect(await runButton()).toBeEnabled();
  await openAnother(secondFile, withSample(7.25));
  // The canvas exists once Graph has been opened.
  openView("Graph");
  await screen.findByTestId("canvas-defaults");
  const shown = { run: "4", relationships: "4", canvas: { payment_amount: 4 } };
  expect(await shownDefaults()).toEqual(shown);
  await act(async () => inputs.reject(new Error("inputs request failed")));
  await settle();
  expect(await shownDefaults()).toEqual(shown);
});

it("shows a number typed before the card turned yes/no as the yes it runs as", async () => {
  composedGraph = taxUnitGraph(undefined);
  openInputOnRun();
  const inputs = Promise.withResolvers<RootInputSlot[]>();
  vi.mocked(fetchRootInputs).mockImplementationOnce(() => inputs.promise);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs([booleanSlot(false)]));
  const requests = stubCalculate(computed);
  render(<GraphViewerApp />);
  fireEvent.click(await runButton());
  await screen.findByRole("button", { name: "Dismiss results" });
  openView("Graph");
  await waitFor(() => expect(answerPlaceholder()).toBeDefined());
  fireEvent.change(inspector()!.querySelector("input[type=number]")!, { target: { value: "1" } });
  await act(async () => inputs.reject(new Error("inputs request failed")));
  expect(optionsOf(answerSelect())).toEqual(["default — false", "true"]);
  expect(answerSelect()).toHaveValue("true");
  openView("Relationships");
  const relationships = within(screen.getByRole("region", { name: "Immediate dependencies" }));
  expect(relationships.getByRole("combobox")).toHaveValue("true");
  fireEvent.click(relationships.getByRole("button", { name: "Run again" }));
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toMatchObject({ facts: { payment_amount: 1 } });
});

it("keeps an applied choice's default out of sight once a re-read disagrees, and never shows the new one", async () => {
  composedGraph = taxUnitGraph(undefined);
  openInputOnRun();
  const applied = [amountChoices(1, [1, 2])];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(applied);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(applied));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("button", { name: "Dismiss results" });
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(optionsOf(answerSelect())).toEqual(["default — Tier 1", "Tier 2"]));
  refuse = true;
  await reReadAnswering([amountChoices(3, [1, 2, 3])]);
  expect(optionsOf(answerSelect())).toEqual(["—", "Tier 1", "Tier 2"]);
  expect(defaultRow()).toBeUndefined();
  expect(screen.getByTestId("canvas-defaults")).toHaveTextContent("{}");
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  const field = await screen.findByRole<HTMLSelectElement>("combobox", { name: /^Payment Amount/i });
  expect(optionsOf(field)).toEqual(["—", "Tier 1", "Tier 2", "Tier 3"]);
  expect(field.value).toBe("");
});

it("ranks a file's qualified false trace over a lower true sibling when its qualified output is null", async () => {
  composedGraph = regF38Led;
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(regF38)}&view=run`);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(boolSlots(regF1006_38));
  const summit = `${regF38}#duplicative_dispute`;
  stubCalculate(() => Response.json({ outputs: { [summit]: null, collection_overshadows_disclosed_rights: true }, trace: [{ variable: summit, value: false }] }));
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  const explanation = await screen.findByRole("region", { name: "Result explanation" });
  expect(within(explanation).getByRole("heading", { level: 3 })).toHaveTextContent(/^Duplicative Dispute\s*False$/);
});

it("keeps both known errors in place through a phone-width run and names only imported files", async () => {
  vi.stubGlobal("innerWidth", 375);
  const issue = "https://github.com/TheAxiomFoundation/rulespec-be/issues/157";
  const knownErrors = [
    { file: fixture.root, text: "The highest refundable credit per child is 570 euros here. A law of December 2025 made it 550 for income of 2025 and 2026.", issue, rules: ["cap"] },
    { file: "be:statutes/income_tax/movable_withholding/rates", text: "Up to 1,050 euros of a person's savings interest a year stays untaxed here. A law of December 2025 made it 1,020 for income of 2025 and 2026.", issue, rules: ["exemption"] },
  ];
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ ...conventionCatalog, knownErrors });
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=run`);
  stubCalculate(() => computedCredit(42));
  render(<GraphViewerApp />);
  const notes = (await screen.findAllByText("Known error.")).map(el => el.closest("p")!);
  expect(notes).toHaveLength(2);
  expect(notes[0]).toHaveTextContent("Known error. " + knownErrors[0].text);
  expect(notes[1]).toHaveTextContent("Income Tax — Movable Withholding — Rates (Belgium)");
  expect(notes[1]).toHaveTextContent(knownErrors[1].text);
  for (const note of notes) {
    expect(note.closest('[role="status"]')).toBeTruthy();
    expect(within(note).getByRole("link")).toHaveAttribute("href", issue);
  }
  fireEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
  await screen.findByRole("region", { name: "Result explanation" });
  expect(screen.getAllByText("Known error.")).toHaveLength(2);
  screen.getAllByText("Known error.").forEach((el, i) => expect(el.closest("p")).toBe(notes[i]));
});

describe("calendar days in a scenario", () => {
  const day = "2026-01-16";
  const date = { name: "application_date", dtype: "date", default: "2026-01-01", entity: "Household" };
  const slots = [
    date, { name: "initial_application_month", dtype: "bool", default: false, entity: "Household" },
    { name: "household_size", dtype: "integer", entity: "Household" },
    { name: "employee_wages_received", dtype: "decimal", entity: "Household" },
  ];
  const withInputs = (fields: RootInputSlot[]) => {
    const inputs = fields.map(({ name, entity }) => ({
      name, entity, fileLegalId: fixture.root, legalId: `${fixture.root}#input.${name}`,
    }));
    return { ...graph, inputs, rules: [{ ...graph.rules[0]!, inputDeps: inputs.map(input => input.legalId) }] };
  };
  const open = async (answer: () => Response, ask?: string) => {
    composedGraph = snapGraph(slots.map(({ name }) => name));
    const program = pkg("us-co", "co-snap");
    const api = await vi.importActual<typeof import("./api")>("./api");
    vi.stubGlobal("fetch", async () => Response.json({ data: { package: {
      entities: [{ entity: "Household", inputs: slots }], default_period: "2026-01",
      sample_request: { household: { entities: { Household: { h: {} } } } },
      questions: ask ? [{ name: date.name, entity: date.entity, ask }] : [],
    } } }));
    vi.mocked(fetchInputMeta).mockResolvedValueOnce(await api.fetchInputMeta(program));
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([program]);
    window.history.replaceState({}, "", "/app?program=us-co%2Fco-snap&view=run");
    const requests = stubCalculate(answer);
    render(<GraphViewerApp />);
    const form = within(await screen.findByRole("region", { name: "Household inputs" }));
    const field = form.getByLabelText<HTMLInputElement>(/^Application Date/i);
    expect(field).toHaveAttribute("type", "date");
    expect(field).toHaveValue("");
    return { requests, form, field };
  };
  const change = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
  const run = () => fireEvent.click(screen.getByRole("button", { name: "Run scenario" }));

  it.each([false, true])("leaves an empty day out of the request (cleared: %s)", async cleared => {
    const { requests, field } = await open(() => snapAnswer(298));
    if (cleared) {
      change(field, day);
      expect(field).toHaveValue(day);
      change(field, "");
    }
    run();
    await screen.findByRole("region", { name: "Result explanation" });
    expect(requests[0]).toHaveProperty("values", {});
  });

  it("asks for Colorado's application date beside the field and records the January 16 run", async () => {
    const { requests, form, field } = await open(() => snapAnswer(153));
    const first = form.getByLabelText(/^Initial Application Month/i);
    const hint = "The first month’s amount depends on the day you applied. Enter the application date.";
    expect(field.closest("label")).not.toHaveTextContent(hint);
    change(first, "true");
    expect(field.closest("label")).toHaveTextContent(hint);
    change(first, "");
    expect(field.closest("label")).not.toHaveTextContent(hint);
    change(first, "true");
    change(form.getByLabelText(/^Household Size/i), "1");
    change(form.getByLabelText(/^Employee Wages Received/i), "0");
    change(field, day);
    expect(field.closest("label")).not.toHaveTextContent(hint);
    run();
    const result = await screen.findByRole("region", { name: "Result explanation" });
    expect(requests[0]).toMatchObject({
      jurisdiction: "us-co", program_id: "co-snap",
      values: { household_size: 1, employee_wages_received: 0, initial_application_month: true, application_date: day },
    });
    expect(result.querySelector(".result-summary")).toHaveTextContent("153");
    expect(within(result).getByText("Application Date", { selector: ".result-input span" }).parentElement)
      .toHaveTextContent(`${day}Submitted input`);
    fireEvent.click(graphTab());
    await settle();
    const adjustment = document.querySelector(".results-adjust-field input[type=date]");
    expect(adjustment).toHaveValue(day);
  });

  it.each(["2026-02-01", "2027-01-03", "0026-01-16"])("sends no first month with a day that can't belong to it (%s)", async other => {
    const { requests, form, field } = await open(() => snapAnswer(0));
    change(form.getByLabelText(/^Initial Application Month/i), "true");
    change(field, other);
    run();
    expect(await screen.findByRole("alert")).toHaveTextContent("this run is for January 2026, so a first month needs a day in January 2026");
    expect(requests).toHaveLength(0);
    change(field, day);
    expect(screen.queryByRole("alert")).toBeNull();
    run();
    await screen.findByRole("region", { name: "Result explanation" });
    expect(requests[0]).toHaveProperty("values", { initial_application_month: true, application_date: day });
  });

  it("uses the program's own question in place of the local prompt", async () => {
    const ask = "Your first payment depends on when you applied. Enter that date.";
    const { form, field } = await open(computed, ask);
    change(form.getByLabelText(/^Initial Application Month/i), "true");
    expect(field.closest("label")).toHaveTextContent(ask);
    expect(screen.queryByText(/The first month’s amount/)).toBeNull();
  });

  it("keeps the service's reason when it names application_date", async () => {
    const reason = "Please give application_date to determine the first payment.";
    const { form } = await open(() => Response.json({
      outputs: {}, trace: [], withheld: [{ outputs: ["snap_benefit_amount"], reason }],
    }));
    change(form.getByLabelText(/^Initial Application Month/i), "true");
    run();
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(/The first month’s amount/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit inputs" }));
    expect(form.getByLabelText(/^Application Date/i).closest("label")).toHaveTextContent(reason);
  });

  it("doesn't record a result against a day the route left out", async () => {
    const { field } = await open(() => Response.json({ outputs: { snap_benefit_amount: 298 }, trace: [], dropped: [date.name] }));
    change(field, day);
    run();
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn’t use the date for Application Date/i);
    expect(screen.queryByRole("region", { name: "Result explanation" })).toBeNull();
  });

  it("keeps a second person's day with that person in the request and record", async () => {
    const fields = [{ ...date, name: "notice_day", entity: "Person" }];
    composedGraph = withInputs(fields);
    vi.mocked(fetchRootInputs).mockResolvedValueOnce(fields);
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(fields));
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=run`);
    const requests = stubCalculate(computed);
    render(<GraphViewerApp />);
    fireEvent.click(await screen.findByRole("button", { name: /Add person/ }));
    fireEvent.click(screen.getByRole("button", { name: "Person 2" }));
    change(await screen.findByLabelText(/^Notice Day/i, { selector: 'input[type="date"]' }), day);
    run();
    const result = await screen.findByRole("region", { name: "Result explanation" });
    expect(requests[0]).toHaveProperty("facts", {});
    expect(requests[0]).toHaveProperty("people", { person_2: { notice_day: day } });
    expect(result).toHaveTextContent(day);
  });

  it("shares a file's date between Relationships and Run, separately from the run month", async () => {
    const fields = [{ ...date, name: "notice_day" }];
    composedGraph = withInputs(fields);
    vi.mocked(fetchRootInputs).mockResolvedValueOnce(fields);
    vi.mocked(fetchRootCatalog).mockResolvedValueOnce(catalogWithInputs(fields));
    window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(fixture.root)}&view=structure&period=2026-01`);
    const requests = stubCalculate(computed);
    render(<GraphViewerApp />);
    await screen.findByRole("button", { name: "Run scenario" });
    const field = await screen.findByLabelText(/^Notice Day/i, { selector: 'input[type="date"]' });
    expect(field).toHaveAttribute("type", "date");
    expect(field).toHaveValue("");
    change(field, day);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const input = await screen.findByLabelText(/^Notice Day/i);
    expect(input).toHaveAttribute("type", "date");
    expect(input).toHaveValue(day);
    expect(screen.getByLabelText("Month")).toHaveValue("2026-01");
    run();
    const result = await screen.findByRole("region", { name: "Result explanation" });
    expect(requests[0]).toMatchObject({ root: fixture.root, period: "2026-01", facts: { notice_day: day } });
    expect(result).toHaveTextContent(day);
  });
});

describe("a question that a program asks beside its inputs", () => {
  const name = "lives_on_a_boat";
  const ask = "Does the household live on a boat?";
  const press = (label: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name: label })); });
  const open = async (questions?: Record<string, string>) => {
    composedGraph = { ...graph, inputs: [{ ...graph.inputs[0]!, entity: "Household" }] };
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-co", "co-snap")]);
    vi.mocked(fetchInputMeta).mockResolvedValueOnce({
      dtypes: { payment_amount: "number", ...(questions && { [name]: "bool" }) },
      defaults: { payment_amount: 0 },
      defaultEntities: new Map([["payment_amount", "Household"], [name, "Household"]]),
      unconfirmed: questions ? { [name]: true } : {},
      questions,
    });
    window.history.replaceState({}, "", "/app?program=us-co%2Fco-snap&view=run");
    const requests = stubCalculate(computed);
    render(<GraphViewerApp />);
    const household = within(await screen.findByRole("region", { name: "Household inputs" }));
    return { requests, household };
  };

  it.each([
    ["no answer", [], {}],
    ["a no", ["false"], { [name]: false }],
    ["a yes", ["true"], { [name]: true }],
    ["an answer taken back", ["true", ""], {}],
  ])("starts blank beside its text, and a run goes out with %s", async (_, picks, values) => {
    const { requests, household } = await open({ [name]: ask });
    const field = household.getByRole<HTMLSelectElement>("combobox", { name: /^Lives On A Boat/i });
    expect(field).toHaveValue("");
    expect(within(field).getAllByRole("option").map(({ textContent }) => textContent)).toEqual(["—", "false", "true"]);
    expect(field.closest("label")).toHaveTextContent(ask);
    for (const value of picks) fireEvent.change(field, { target: { value } });
    await press("Run scenario");
    await waitFor(() => expect(requests).not.toHaveLength(0));
    expect(requests[0]).toEqual({ jurisdiction: "us-co", program_id: "co-snap", values, variables: expect.any(Array) });
    expect(await screen.findByText(/^In this run, unanswered facts/))
      .toHaveTextContent("In this run, unanswered facts count as zero or false, unless the program sets another default or needs your answer.");
  });

  it("isn't there for a program without questions", async () => {
    const { household } = await open();
    expect(household.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getAllByText("0 inputs answered · unanswered facts count as zero or false, unless the program sets another default")).not.toHaveLength(0);
  });
});

describe("a program that gives no answer for some results", () => {
  const waits = { outputs: ["na_benefit", "benefit_amount"], reason: "The benefit needs a table that this program doesn't have." };
  const open = { outputs: ["work_test"], reason: "Two rules disagree for this household." };
  const refused = () => Response.json({ error: "withheld_output" }, { status: 422 });
  const contradictory = () => Response.json({ error: "contradictory_answer" }, { status: 422 });
  const dismiss = () => screen.queryByRole("button", { name: "Dismiss results" });
  const amount = () => screen.findByRole<HTMLInputElement>("spinbutton", { name: /^Payment amount$/i });
  const press = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[0]!); });
    await settle();
  };
  const reads = () => [vi.mocked(fetchInputMeta), vi.mocked(fetchProgramGraph)].map((mock) => mock.mock.calls.at(-1)?.[1]);

  it("prints the API's reasons with every name, before a run and beside its result", async () => {
    await openPackage("co-snap", "ny-snap", { ...amountMeta(3), withheld: [waits] });
    expect(screen.getAllByText(waits.reason)).toHaveLength(1);
    expect(screen.getByText("No answer for: Na Benefit, Benefit Amount")).toBeInTheDocument();
    stubCalculate(() => Response.json({ outputs: { credit: 4321 }, trace: [], withheld: [waits, open] }));
    openView("Run");
    await press("Run scenario");
    expect(dismiss()).toBeInTheDocument();
    expect(screen.getAllByText(waits.reason)).toHaveLength(1);
    expect(screen.getByText(open.reason)).toBeInTheDocument();
  });

  it("clears the last result as soon as Run is pressed", async () => {
    await openPackage("co-snap", "ny-snap");
    const run = holdCalculate();
    openView("Run");
    await press("Run scenario");
    await run.answer(0, computedCredit(4321));
    await settle();
    expect(dismiss()).toBeInTheDocument();
    await press("Run scenario");
    expect(run.out()).toBe(2);
    expect(dismiss()).not.toBeInTheDocument();
    openView("Graph");
    expect(await screen.findByTestId("canvas-evidence")).not.toHaveTextContent("4321");
    // The way to run again stays where the result was.
    expect(screen.getByText("Calculating…")).toBeInTheDocument();
    await run.answer(1, new Response(null, { status: 429 }));
    await settle();
    expect(screen.getByText("The last run gave no result.")).toBeInTheDocument();
    await press("Run again");
    await run.answer(2, computedCredit(8765));
    await waitFor(() => expect(dismiss()).toBeInTheDocument());
    expect(screen.getByTestId("canvas-evidence")).toHaveTextContent("8765");
  });

  it.each([
    ["a refusal of such a result", refused, PROGRAM_CHANGED],
    ["an answer that contradicts itself", contradictory, ANSWER_CONTRADICTS],
    ["a value beside its own refusal", () => Response.json({ outputs: { credit: 8765 }, trace: [], withheld: [{ outputs: ["credit"], reason: "Open." }] }), ANSWER_CONTRADICTS],
    ["a value for one person beside its own refusal", () => Response.json({ outputs: {}, trace: [{ variable: "credit", value: null, instances: [{ entity_id: "p1", value: 8765 }] }], withheld: [{ outputs: ["credit"], reason: "Open." }] }), ANSWER_CONTRADICTS],
    ["a missing fact", () => missingInput("household_size"), "This program has no default for Household Size. Answer it and run again."],
    ["more answers than a run takes", () => Response.json({ error: "too_many_answers" }, { status: 422 }), TOO_MANY_ANSWERS],
    ["a rate limit", () => new Response(null, { status: 429 }), "Too many runs in the last minute — wait a moment and run again."],
    ["an outage", () => new Response(null, { status: 500 }), "run failed (500)"],
  ])("leaves no number after %s", async (_, second, message) => {
    let answer = () => computedCredit(4321);
    await runPackage(() => answer());
    expect(dismiss()).toBeInTheDocument();
    answer = second;
    await press("Run scenario");
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(dismiss()).not.toBeInTheDocument();
    openView("Graph");
    expect(await screen.findByTestId("canvas-evidence")).not.toHaveTextContent(/4321|8765/);
  });

  it("says that the program has changed, reloads it when told to, and leaves the run to the visitor, with the household entered", async () => {
    let answer = refused;
    const requests = await runPackage(() => answer());
    expect(requests).toHaveLength(1);
    fireEvent.change(await amount(), { target: { value: "1000" } });
    await press("Run scenario");
    expect(requests).toHaveLength(2);
    expect(screen.getAllByText(PROGRAM_CHANGED).length).toBeGreaterThan(0);
    expect(requests[1]).not.toHaveProperty("fresh");

    answer = () => Response.json({ outputs: { credit: 4321 }, trace: [], withheld: [waits] });
    vi.mocked(fetchInputMeta).mockResolvedValueOnce({ ...amountMeta(3), withheld: [waits], defaultPeriod: "2027-10" });
    await press("Reload the program");
    expect(await screen.findByText("This run is for October 2027.")).toBeInTheDocument();
    expect(reads()).toEqual([{ fresh: true }, { fresh: true }]);
    expect(requests).toHaveLength(2);
    expect(dismiss()).not.toBeInTheDocument();
    expect(screen.queryByText(PROGRAM_CHANGED)).not.toBeInTheDocument();
    expect(screen.getByText(waits.reason)).toBeInTheDocument();
    expect(await amount()).toHaveValue(1000);
    await press("Run scenario");
    await waitFor(() => expect(dismiss()).toBeInTheDocument());
    expect(requests).toHaveLength(3);
    expect(requests[2]).toMatchObject({ values: { payment_amount: 1000 }, fresh: true });
    expect(screen.getByText(waits.reason)).toBeInTheDocument();
  });

  it("offers the reload when the program needs an answer that the form has no field for, and asks for it then", async () => {
    const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
    // Arizona while it withholds every result that uses the input.
    const partial = {
      ...amountMeta(3),
      dtypes: { ...amountMeta(3).dtypes, [name]: "integer" }, defaults: { payment_amount: 3, [name]: 292 }, defaultEntities: new Map([["payment_amount", "TaxUnit"], [name, "Household"]]),
      unconfirmed: { [name]: true as const }, placeholders: {}, withheld: [waits],
    };
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-az", "snap")]);
    vi.mocked(fetchInputMeta).mockResolvedValueOnce(partial);
    window.history.replaceState({}, "", "/app?program=us-az%2Fsnap&view=run");
    const requests = stubCalculate(() => missingInput(name));
    render(<GraphViewerApp />);
    expect(await amount()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Household" })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("292");
    await press("Run scenario");
    expect(requests).toHaveLength(1);
    expect((await screen.findAllByText(PROGRAM_NEEDS_MORE)).length).toBeGreaterThan(0);
    vi.mocked(fetchInputMeta).mockResolvedValueOnce({ ...partial, placeholders: { [name]: "The maximum monthly SNAP allotment for the household’s size" } });
    await press("Reload the program");
    expect(reads()).toEqual([{ fresh: true }, { fresh: true }]);
    expect(screen.queryByText(PROGRAM_NEEDS_MORE)).not.toBeInTheDocument();
    await press("Household");
    expect(await screen.findByRole("spinbutton", { name: /^Thrifty Food Plan Amount For Budgetary Unit Size/ })).toHaveValue(null);
    await press("Run scenario");
    expect((await screen.findAllByText(/^Answer this before you run: Thrifty Food Plan Amount/)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(1);
  });

  it("keeps another program's answer when only a traced rule lacks an input of that name", async () => {
    await runPackage(({ variables }) => variables.length > 0 ? missingInput("thrifty_food_plan_amount_for_budgetary_unit_size") : computedCredit(1175));
    await waitFor(() => expect(dismiss()).toBeInTheDocument());
    expect(screen.queryByText(PROGRAM_NEEDS_MORE)).not.toBeInTheDocument();
  });

  it("keeps the household when the program couldn't be read again", async () => {
    let answer = refused;
    const requests = await runPackage(() => answer());
    fireEvent.change(await amount(), { target: { value: "1000" } });
    await press("Run scenario");
    vi.mocked(fetchInputMeta).mockResolvedValueOnce({ dtypes: {}, defaults: {} });
    await press("Reload the program");
    expect(await amount()).toHaveValue(1000);
    expect(requests).toHaveLength(2);

    answer = () => computedCredit(4321);
    await press("Run scenario");
    await waitFor(() => expect(dismiss()).toBeInTheDocument());
    expect(requests[2]).toMatchObject({ values: { payment_amount: 1000 }, fresh: true });
  });

  it("reads the next program in the ordinary way when the visitor leaves during a reload", async () => {
    const programs = await openPackage("co-snap", "ny-snap");
    const requests = stubCalculate(refused);
    openView("Run");
    await press("Run scenario");
    const late = Promise.withResolvers<ProgramGraph>();
    vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(3));
    vi.mocked(fetchProgramGraph).mockReturnValueOnce(late.promise);
    await press("Reload the program");
    vi.mocked(fetchInputMeta).mockResolvedValueOnce(amountMeta(9));
    vi.mocked(fetchProgramGraph).mockResolvedValueOnce(withSample(7.25));
    fireEvent.change(programs, { target: { value: "us-ny/ny-snap" } });
    await settle();
    await act(async () => late.resolve(withSample(7.25)));
    await settle();
    expect(requests).toHaveLength(1);
    expect(reads()).toEqual([{ fresh: false }, { fresh: false }]);
    await press("Run scenario");
    expect(requests[1]).toMatchObject({ jurisdiction: "us-ny" });
    expect(requests[1]).not.toHaveProperty("fresh");
  });

  it("changes no result when the program's details arrive after it", async () => {
    const late = Promise.withResolvers<Awaited<ReturnType<typeof fetchInputMeta>>>();
    vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-co", "co-snap")]);
    vi.mocked(fetchInputMeta).mockReturnValueOnce(late.promise);
    window.history.replaceState({}, "", "/app?program=us-co%2Fco-snap&view=structure");
    stubCalculate(() => Response.json({ outputs: {}, trace: [], withheld: [{ outputs: ["credit"], reason: open.reason }] }));
    render(<GraphViewerApp />);
    fireEvent.click(await runButton());
    await settle();
    openView("Graph");
    await waitFor(() => expect(dismiss()).toBeInTheDocument());
    await act(async () => late.resolve(amountMeta(3)));
    await settle();
    expect(dismiss()).toBeInTheDocument();
    expect(screen.getAllByText(open.reason)).toHaveLength(1);
    expect(JSON.parse((await screen.findByTestId("canvas-evidence")).textContent!)[fixture.output].value).toBeNull();
  });

  it("shows a file's refusal in the API's words, once, and leaves Run in place", async () => {
    const message = "Output credit waits for the date of the notice.";
    const requests = stubCalculate(() => Response.json({ error: "withheld_output", message }, { status: 422 }));
    render(<GraphViewerApp />);
    fireEvent.click(await screen.findByRole("button", { name: "Run" }));
    await press("Run scenario");
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(1);
    // No program stands behind a file: there is only Run.
    expect(screen.queryByRole("button", { name: "Reload the program" })).not.toBeInTheDocument();
    expect(await runButton()).toBeEnabled();
  });
});

it("Back opens the previous file at its rule and Forward returns to the next file", async () => {
  openTiedFile();
  stubCalculate(summitOnly);
  render(<GraphViewerApp />);
  await pick(/^Dispute Collection Must Cease/);
  await screen.findByRole("navigation", { name: "Workspace views" });
  const address = window.location.href;
  const state = window.history.state;
  findRule("Duplicative Dispute");
  overviewFile = fixture.root;
  composedGraph = graph;
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open provision" }));
  await screen.findByRole("navigation", { name: "Workspace views" });
  const next = window.location.href;
  const length = window.history.length;
  const replace = vi.spyOn(window.history, "replaceState");
  try {
    composedGraph = regF1006_38;
    await goBack();
    await waitFor(() => expect(h1()).toHaveTextContent("Dispute Collection Must Cease"));
    expect(window.location.href).toBe(address);
    expect(window.history.state).toEqual(state);
    composedGraph = graph;
    await traverse(() => window.history.forward());
    await waitFor(() => expect(h1()).toHaveTextContent("Credit"));
    expect(window.location.href).toBe(next);
    expect(window.history.length).toBe(length);
    expect(replace).not.toHaveBeenCalled();
  } finally {
    replace.mockRestore();
  }
});

const creditAddress = `/app?compose=${encodeURIComponent(fixture.root)}`;

it("Back shows the overview and Forward opens its file", async () => {
  overviewFile = fixture.root;
  window.history.replaceState({ visit: 1 }, "", "/app");
  window.history.pushState({}, "", creditAddress);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run" });
  await goBack();
  expect(await screen.findByRole("button", { name: "Open provision" })).toBeInTheDocument();
  expect(window.history.state).toEqual({ visit: 1 });
  await traverse(() => window.history.forward());
  await waitFor(() => expect(h1()).toHaveTextContent("Credit"));
});

it.each(["Back", "Forward"])("names the country chosen in the overview after %s", async (press) => {
  overviewFile = fixture.root;
  const entries = press === "Back" ? ["/app", creditAddress] : [creditAddress, "/app"];
  window.history.replaceState({}, "", entries[0]);
  window.history.pushState({}, "", entries[1]);
  if (press === "Forward") await goBack();
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run" });
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-co", "one"), pkg("nz", "three")]);
  await (press === "Back" ? goBack() : traverse(() => window.history.forward()));
  fireEvent.change(await screen.findByRole("combobox", { name: "Country" }), { target: { value: "nz" } });
  await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/app?country=nz"));
});

it("doesn't open the overview when Back leads to another page of the site", async () => {
  overviewFile = fixture.root;
  window.history.replaceState({}, "", "/receipt");
  window.history.pushState({}, "", creditAddress);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run" });
  await goBack();
  expect(window.location.pathname).toBe("/receipt");
  expect(h1()).toHaveTextContent("Credit");
  expect(screen.queryByRole("button", { name: "Open provision" })).not.toBeInTheDocument();
});

it("keeps the previous file open when the next file finishes loading after Back", async () => {
  const { fetchComposedGraph } = await import("./api");
  window.history.replaceState({}, "", creditAddress);
  window.history.pushState({}, "", `/app?compose=${encodeURIComponent(regF38)}`);
  let finish!: () => void;
  vi.mocked(fetchComposedGraph).mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ graph: regF1006_38, files: [regF38], truncated: false });
  }));
  render(<GraphViewerApp />);
  await goBack();
  await waitFor(() => expect(h1()).toHaveTextContent("Credit"));
  await act(async () => finish());
  expect(h1()).toHaveTextContent("Credit");
  expect(screen.queryByRole("region", { name: "Choose a rule" })).not.toBeInTheDocument();
});

it("opens a fresh Run form in each file on Back and Forward", async () => {
  stubCalculate(() => computedCredit(4321));
  window.history.replaceState({}, "", `/app?compose=${encodeURIComponent(secondFile)}&view=run`);
  window.history.pushState({}, "", creditAddress + "&view=run");
  render(<GraphViewerApp />);
  fireEvent.click(await screen.findByRole("button", { name: "＋ Add payment" }));
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1000" } });
  fireEvent.click(await runButton());
  await screen.findByRole("button", { name: "Dismiss results" });
  composedGraph = JSON.parse(JSON.stringify(graph).replaceAll(fixture.root, secondFile));
  await goBack();
  const expectFresh = async () => {
    await screen.findByRole("button", { name: "＋ Add payment" });
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  };
  await expectFresh();
  composedGraph = graph;
  await traverse(() => window.history.forward());
  await expectFresh();
});

it("Back opens the previous file's text in Read", async () => {
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("/source")
    ? { heading: "Credit", blocks: [{ anchor: "a", body: "Text of the credit provision", refs: [] }] }
    : { content: "" }));
  window.history.replaceState({}, "", creditAddress + "&view=read");
  window.history.pushState({}, "", `/app?compose=${encodeURIComponent(regF38)}`);
  composedGraph = regF1006_38;
  render(<GraphViewerApp />);
  await choice();
  composedGraph = graph;
  await goBack();
  expect(await screen.findByText("Text of the credit provision")).toBeInTheDocument();
});

it("Back opens the program named by the address", async () => {
  window.history.replaceState({}, "", "/app?program=us-co%2Fone");
  window.history.pushState({}, "", creditAddress);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run" });
  vi.mocked(fetchAllPrograms).mockResolvedValueOnce([pkg("us-ny", "two"), pkg("us-co", "one"), pkg("nz", "three")]);
  await goBack();
  expect(await screen.findByTestId("program-switch-select")).toHaveValue("us-co/one");
});

it("Back opens the tied rule saved on the entry when the address names only its file", async () => {
  const state = { axiomEntrySelections: [`${regF38}#dispute_collection_must_cease`], visit: 3 };
  window.history.replaceState(state, "", `/app?compose=${encodeURIComponent(regF38)}`);
  window.history.pushState({}, "", creditAddress);
  render(<GraphViewerApp />);
  await screen.findByRole("button", { name: "Run" });
  composedGraph = regF1006_38;
  await goBack();
  await waitFor(() => expect(h1()).toHaveTextContent("Dispute Collection Must Cease"));
  expect(window.history.state).toEqual(state);
  expect(new URLSearchParams(window.location.search).has("selection")).toBe(false);
});

describe("keeping a file's own answer while asking in parts", () => {
  const root = "us:statutes/26/22", names = ["a", "b", "c", "d"];
  const month = beginsLater["names the month"];
  const amounts = () => ({ error: "withheld_output", message: "We don't have all the amounts that this request needs for January 2026." });
  const rent = "This result needs the household's rent.";
  const withheld = () => Response.json({ error: "withheld_output", message: rent }, { status: 422 });
  const outage = () => Response.json({ message: "Runtime unavailable." }, { status: 503 });
  const limited = () => new Response(null, { status: 429 });
  const offline = () => { throw new TypeError("No connection"); };
  const timeout = () => { throw new DOMException("Timed out", "TimeoutError"); };
  const tooManyRuns = "Too many runs in the last minute — wait a moment and run again.";
  const timedOut = "The run timed out — the engine didn't answer. Try again.";
  const kept = async () => {
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(`${root}#a`)).toBe(0);
    expect(screen.queryAllByText(/Too many runs|needs the household's rent|Runtime unavailable|run timed out|No connection/)).toHaveLength(0);
  };
  const stopped = async (message: string) => {
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  };

  describe.each([
    ["a rate limit", limited],
    ["a withheld result", withheld],
    ["an outage", outage],
    ["a timeout", timeout],
  ] as const)("keeps the result after %s", (_, fail) => {
    it("stops on the first part", async () => {
      const requests = await runFile(root, names, ["a"], ["d"], month, root, n => n === 3 ? fail() : undefined);
      await kept();
      expect(requests.map(r => r.variables)).toEqual([names, [], ["b", "c"]]);
    });

    it("stops on the last request", async () => {
      const requests = await runFile(root, names, ["a"], ["d"], month, root, n => n === 4 ? fail() : undefined);
      await kept();
      expect(requests.map(r => r.variables)).toEqual([names, [], ["b", "c"], ["a", "b", "c"]]);
    });

    it("stops on the second try without a named rule", async () => {
      const requests = await runFile(root, names, ["a"], ["b", "c"], beginsLater["names the rule"], root, n => n === 4 ? fail() : undefined);
      await kept();
      expect(requests.map(r => r.variables)).toEqual([names, [], ["a", "c", "d"], ["a", "d"]]);
    });
  });

  it("keeps the answer when its deadline passes and the next request times out", async () => {
    const limit = new AbortController();
    const timer = vi.spyOn(AbortSignal, "timeout");
    try {
      const requests = await runFile(root, names, ["a"], ["d"], beginsLater["names the rule"], root, n => {
        if (n === 1) timer.mockReturnValueOnce(limit.signal);
        if (n === 2) {
          // A clone can buffer a chunk before anyone reads the answer.
          const bytes = new TextEncoder().encode(JSON.stringify({ outputs: { a: 0 }, trace: [] }));
          let offset = 0;
          return new Response(new ReadableStream<Uint8Array>({
            start(stream) { limit.signal.addEventListener("abort", () => stream.error(limit.signal.reason)); },
            pull(stream) {
              stream.enqueue(bytes.subarray(offset, offset + 1));
              if (++offset === bytes.length) stream.close();
            },
          }, { highWaterMark: 0 }));
        }
        if (n === 3) {
          limit.abort();
          return timeout();
        }
      });
      await kept();
      expect(requests.map(r => r.variables)).toEqual([names, [], ["a", "b", "c"]]);
    } finally {
      timer.mockRestore();
    }
  });

  it("keeps the result when the first part loses its connection", async () => {
    const requests = await runFile(root, names, ["a"], ["d"], month, root, n => n === 3 ? offline() : undefined);
    await kept();
    expect(requests.map(r => r.variables)).toEqual([names, [], ["b", "c"]]);
  });

  const opened = `${root}#a`, chosen = `${root}#b`;
  it.each([
    ["the refusal", withheld, rent],
    ["the rate limit", limited, tooManyRuns],
    ["the outage", outage, "Runtime unavailable."],
    ["the lost connection", offline, "No connection"],
    ["the timeout", timeout, timedOut],
  ] as const)("shows %s when only the opened rule answered and the visitor chose another", async (_, fail, message) => {
    const requests = await runFile(root, names, names, ["d"], month, opened, n => n === 3 ? fail() : undefined, chosen);
    await stopped(message);
    expect(requests.map(r => r.variables)).toEqual([["b", "a", "c", "d"], ["a"], ["b", "c"]]);
  });

  it("shows the refusal when only a successful probe of the opened rule is on hand", async () => {
    // An amount begins later. No outputs-only request runs, but one part
    // asks for exactly the opened rule and leaves its answer for reuse.
    const requests = await runFile(root, names, names, ["b"], amounts, opened, n => n === 6 ? withheld() : undefined, chosen);
    await stopped(rent);
    expect(requests.map(r => r.variables)).toEqual([
      ["b", "a", "c", "d"], ["b", "a"], ["c", "d"], ["b"], ["a"], ["c", "d", "a"],
    ]);
  });

  it.each([
    ["is unreadable", () => new Response("not JSON")],
    ["has no trace array", () => Response.json({ outputs: { a: 0 }, trace: {} })],
  ] as const)("shows the refusal when the opened rule's saved answer %s", async (_, answer) => {
    const requests = await runFile(root, names, names, ["b"], amounts, opened, n => {
      if (n === 4) return answer();
      return n === 5 ? withheld() : undefined;
    });
    await stopped(rent);
    expect(requests.map(r => r.variables)).toEqual([names, ["a", "b"], ["c", "d"], ["a"], ["c", "d", "a"]]);
  });

  it("requires the file's leading result when no rule was chosen", async () => {
    const requests = await runFile(root, names, ["b"], ["d"], month, root, n => n === 3 ? withheld() : undefined);
    await stopped(rent);
    expect(requests.map(r => r.variables)).toEqual([names, [], ["a", "c"]]);
  });

  it.each([
    ["a false output", false, [], false],
    ["a zero recorded only for a person", null, [{ variable: chosen, value: null, instances: [{ entity_id: "person:1:1", value: 0 }] }], 0],
    ["only null values", null, [{ variable: "b", value: null, instances: [{ entity_id: "person:1:1", value: null }] }], null],
    ["another file's trace", null, [{ variable: "b", value: 7, sources: ["us:statutes/26/23#b"] }], null],
  ] as const)("checks the chosen rule for a value when the saved answer has %s", async (_, output, trace, expected) => {
    const requests = await runFile(root, names, names, ["d"], month, opened, n => {
      if (n === 2) return Response.json({ outputs: { a: 0, b: output }, trace });
      return n === 3 ? withheld() : undefined;
    }, chosen);
    if (expected === null) await stopped(rent);
    else {
      await kept();
      const result = JSON.parse(screen.getByTestId("canvas-evidence").textContent!)[opened];
      expect(result.children).toContainEqual(expect.objectContaining({ legalId: chosen, value: expected }));
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    }
    expect(requests.map(r => r.variables)).toEqual([["b", "a", "c", "d"], ["a"], ["c"]]);
  });

  it.each([
    ["contradictory_answer", ANSWER_CONTRADICTS, 422],
    ["too_many_answers", TOO_MANY_ANSWERS, 422],
    ["relation_roles_required", "Choose roles.", 422],
    ["missing endpoint", "Running composed views isn't available on this deployment yet.", 404],
  ] as const)("shows no result after %s on the first part", async (error, message, status) => {
    const requests = await runFile(root, names, ["a"], ["d"], month, root,
      n => n === 3 ? Response.json({ error, message }, { status }) : undefined);
    await stopped(message);
    expect(requests).toHaveLength(3);
  });

  it.each([1, 2])("shows the refusal before an own answer on request %i", async (count) => {
    const requests = await runFile(root, names, ["a"], ["d"], month, root, n => n === count ? withheld() : undefined);
    await stopped(rent);
    expect(requests).toHaveLength(count);
    expect(await runButton()).toBeEnabled();
  });

  // A traced input is missing, but the program's default outputs compute.
  const programWithParts = (part: (n: number) => Response) => {
    let count = 0;
    return runPackage(() => {
      count += 1;
      if (count === 1) return missingInput("household_size");
      return count === 2 ? computed() : part(count);
    });
  };

  it("shows that a program changed when a part is withheld", async () => {
    const requests = await programWithParts(withheld);
    await stopped(PROGRAM_CHANGED);
    expect(requests.map(r => r.variables)).toEqual([["credit"], [], ["credit"]]);
  });

  it.each([
    ["a rate limit", limited, tooManyRuns],
    ["no connection", offline, "No connection"],
    ["a timeout", timeout, timedOut],
  ] as const)("stops a program on %s while probing a part", async (_, fail, message) => {
    const requests = await programWithParts(fail);
    await stopped(message);
    expect(requests.map(r => r.variables)).toEqual([["credit"], [], ["credit"]]);
  });

  it("leaves out a program's part on 503 and keeps the missing fact notice", async () => {
    const requests = await programWithParts(outage);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(fixture.output)).toBe(0);
    expect(screen.getByText(/^In this run, unanswered facts/)).toHaveTextContent(
      "Some rules were left out, because at least one of them needs an answer for Household Size.",
    );
    expect(screen.queryByText("Runtime unavailable.")).not.toBeInTheDocument();
    expect(requests.map(r => r.variables)).toEqual([["credit"], [], ["credit"]]);
  });

  it("keeps a program's default outputs when the final combined request hits the rate limit", async () => {
    const requests = await programWithParts(n => n === 3 ? computedCredit(42) : limited());
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(fixture.output)).toBe(0);
    expect(screen.queryByText(tooManyRuns)).not.toBeInTheDocument();
    expect(requests.map(r => r.variables)).toEqual([["credit"], [], ["credit"], ["credit"]]);
  });

  it.each([429, 503])("keeps the opened rule's own answer after %i", async (status) => {
    const requests = await runFile(root, names, names, ["b"], amounts, `${root}#a`, n => {
      if (n === 3) return new Response(null, { status: 502 });
      if (n === 7) return status === 503 ? outage() : new Response(null, { status });
      return undefined;
    });
    await kept();
    expect(requests.map(r => r.variables)).toEqual([names, ["a", "b"], ["c", "d"], ["a"], ["c"], ["d"], ["a", "c", "d"]]);
  });

  const many = Array.from({ length: 100 }, (_, i) => `rule_${i}`);
  const focus = `${root}#rule_0`;
  it("leaves out rules beyond 96 after 20 requests", async () => {
    const late = many.filter((_, i) => i % 16 === 1);
    const requests = await runFile(root, many, many, late, amounts, focus,
      n => n === 18 ? new Response(null, { status: 502 }) : undefined);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(focus)).toBe(0);
    expect(requests).toHaveLength(20);
    expect(requests.slice(-2).map(r => r.variables)).toEqual([[], ["rule_0"]]);
    expect(requests.flatMap(r => r.variables).filter(name => many.slice(96).includes(name))).toEqual([]);
  });

  it("asks for rules beyond 96 as request 20 after reusing the opened rule's answer", async () => {
    // Two late amounts split the first few names down to rule_0 alone.
    // The combined trace fails, then the file's outputs lack a rule for
    // the month. The root check reuses that single-rule probe.
    const requests = await runFile(root, many, many, ["rule_1", "rule_3"], amounts, focus, n => {
      if (n === 18) return new Response(null, { status: 502 });
      if (n === 19) return Response.json(month(), { status: 422 });
      return undefined;
    });
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(focus)).toBe(0);
    expect(requests).toHaveLength(20);
    expect(requests[0]!.variables).toEqual(many.slice(0, 96));
    expect(requests.filter(r => r.variables.length === 1 && r.variables[0] === "rule_0")).toHaveLength(1);
    expect(requests[17]!.variables).toContain("rule_0");
    expect(requests.slice(-2).map(r => r.variables)).toEqual([[], many.slice(96)]);
  });

  it.each([
    ["too_many_answers", TOO_MANY_ANSWERS],
    ["contradictory_answer", ANSWER_CONTRADICTS],
    ["invalid_household", "Correct the household."],
  ])("stops on %s in the second batch even with a leading value", async (error, message) => {
    const requests = await runFile(root, many, many, [], amounts, focus,
      n => n === 2 ? Response.json({ error, message }, { status: 422 }) : undefined);
    await stopped(message);
    expect(requests.map(r => r.variables)).toEqual([many.slice(0, 96), many.slice(96)]);
  });

  it.each([
    ["withheld_output", rent, true],
    ["withheld_output", rent, false],
    ["mirror_unavailable", "The mirror is unavailable.", true],
    ["mirror_unavailable", "The mirror is unavailable.", false],
  ] as const)("checks for a leading value on %s in the second batch (%s, answered: %s)", async (error, message, answered) => {
    const requests = await runFile(root, many, many, [], amounts, focus, n => {
      if (n === 1) return Response.json({ outputs: { rule_0: answered ? 0 : null, rule_1: 7 }, trace: [] });
      return Response.json({ error, message }, { status: 422 });
    });
    if (answered) {
      await screen.findByRole("button", { name: "Dismiss results" });
      expect(shownValue(focus)).toBe(0);
      expect(screen.queryByText(message)).not.toBeInTheDocument();
    } else {
      await stopped(message);
      if (error === "mirror_unavailable") expect(screen.getByText("Run unavailable.")).toBeInTheDocument();
    }
    expect(requests.map(r => r.variables)).toEqual([many.slice(0, 96), many.slice(96)]);
  });

  it("keeps the leading value when the second batch has an unreadable body", async () => {
    const requests = await runFile(root, many, many, [], amounts, focus,
      n => n === 2 ? new Response("not JSON") : undefined);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(shownValue(focus)).toBe(0);
    expect(requests).toHaveLength(2);
  });

  it("asks for rules beyond 96 when the first request succeeds", async () => {
    const requests = await runFile(root, many, many, [], amounts, focus);
    await screen.findByRole("button", { name: "Dismiss results" });
    expect(requests.map(r => r.variables)).toEqual([many.slice(0, 96), many.slice(96)]);
  });
});

it("shows a part's refusal before the opened rule has answered", async () => {
  const root = "us:statutes/26/22", names = ["a", "b", "c", "d"];
  const message = "This result needs the household's rent.";
  const requests = await runFile(root, names, names, ["b"],
    () => ({ error: "withheld_output", message: "We don't have all the amounts that this request needs for January 2026." }),
    `${root}#a`, n => n === 2 ? Response.json({ error: "withheld_output", message }, { status: 422 }) : undefined);
  expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Dismiss results" })).not.toBeInTheDocument();
  expect(requests.map(r => r.variables)).toEqual([names, ["a", "b"]]);
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describeRelation } from "@/lib/axiom/runtime/relation-roles";
import type { ProgramGraph } from "./types";
import { GraphViewerApp } from "./viewer-app";
import { fetchAllPrograms, fetchInputMeta, fetchProgramGraph, fetchRootCatalog, fetchRootInputs, type RootCatalog, type RootInputSlot } from "./api";
import type { RecentRule } from "./library-state";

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
  fetchProgramGraph: vi.fn(async () => graph),
  fetchInputMeta: vi.fn(async () => ({ dtypes: {}, defaults: {} })),
  fetchComposedGraph: vi.fn(async () => ({ graph: composedGraph, files: [fixture.root], truncated: false })),
  fetchRootInputs: vi.fn(async () => [{ name: "payment_amount", dtype: "decimal", default: 0, entity: "Payment" }]),
  fetchRootCatalog: vi.fn(async () => ({ inputs: [], relationMembership: "explicit", relations: [describeRelation({ name: "payment_of_tax_unit", kind: "data_relation", data_relation: { arity: 2, arguments: ["TaxUnit", "Payment"] } }, fixture.root)] })),
}));
// Keep the real scenario controls and Relationships view; jsdom has no canvas layout.
vi.mock("./InteractiveRuleGraph", async () => {
  const { createContext, useEffect } = await import("react");
  return {
  InputEditContext: createContext(null),
  initialCollapse: () => new Set(),
  InteractiveRuleGraph: ({ onReady, traces }: { onReady?: () => void; traces: unknown }) => {
    useEffect(() => { onReady?.(); }, [onReady]);
    return <output data-testid="canvas-evidence">{JSON.stringify(traces)}</output>;
  },
  };
});
vi.mock("./inspector-mini-graph", () => ({ InspectorMiniGraph: () => null }));
vi.mock("./corpus-library", () => ({
  CorpusLibrary: ({ active, onPick }: { active: boolean; onPick: (target: string, recent: RecentRule) => void }) => active ? (
    <button type="button" onClick={() => onPick(fixture.root, { target: fixture.root, selection: fixture.input, title: "Payment amount", view: "map", visitedAt: 0 })}>Reopen payment scope</button>
  ) : null,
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

it("keeps the previous month's results marked stale when a run at another month fails", async () => {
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
  // The 2027-01 outputs stay on screen, still marked as another question's.
  expect(screen.getByRole("button", { name: "Dismiss results" })).toBeInTheDocument();
  expect(screen.getByText(stale)).toBeInTheDocument();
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
  // Relationships' Run household reaches the same guard.
  const views = screen.getByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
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
  expect(screen.getByText("blank runs the runtime's default month")).toBeInTheDocument();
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
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
  // The graph stage is hidden and inert here; the error must show where
  // the user ran.
  const relationships = screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships).findByRole("alert")).toHaveTextContent(/has no formula version at 2026-11-01\. Set the Month field/);
});

it("keeps a rollback 404's error in Relationships after Run household folds away", async () => {
  // A convention-mode scope with no added members: the 404 means the
  // deployment lost the root endpoint, so run readiness clears.
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce({ inputs: [], relationMembership: "convention", relations: [] });
  const requests = stubCalculate(() => new Response(null, { status: 404 }));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
  const relationships = screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships).findByRole("alert")).toHaveTextContent("Running composed views isn't available on this deployment yet.");
  expect(screen.queryByRole("button", { name: "Run household" })).not.toBeInTheDocument();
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
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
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
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
  const relationships = () => screen.getByRole("region", { name: "Immediate dependencies" });
  expect(await within(relationships()).findByRole("alert")).toHaveTextContent("no longer declared");
  expect(requests).toHaveLength(1);
  // Meanwhile a partial month makes the guard's message the current error.
  fireEvent.click(within(views).getByRole("button", { name: "Run" }));
  const month = screen.getByLabelText("Month") as HTMLInputElement;
  Object.defineProperty(month, "validity", { configurable: true, value: { badInput: true } });
  fireEvent.change(month, { target: { value: "" } });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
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
  await waitFor(() => expect(new URL(window.location.href).searchParams.has("period")).toBe(false));
});

// The inspector's "Default" row and its answer field, on the Graph view. The
// law file's sample (7.25) differs from every default a runtime source names.
const withSample = (sample: number): ProgramGraph => ({ ...graph, inputs: [{ ...graph.inputs[0]!, entity: "TaxUnit", sample }] });
const amountSlot = (value: number): RootInputSlot => ({ name: "payment_amount", dtype: "decimal", default: value, entity: "TaxUnit" });
const amountMeta = (value: number) => ({ dtypes: { payment_amount: "number" }, defaults: { payment_amount: value }, defaultEntities: new Map([["payment_amount", "TaxUnit"]]) });
const conventionCatalog = (inputs: RootInputSlot[]) => ({ inputs, relationMembership: "convention" as const, relations: [] });
const inspector = () => document.querySelector(".node-inspector");
const inspectorRow = (label: string) => [...(inspector()?.querySelectorAll("dt") ?? [])].find((term) => term.textContent === label)?.nextElementSibling?.textContent;
const defaultRow = () => inspectorRow("Default");
const sampleRow = () => inspectorRow("Sample");
const answerPlaceholder = () => inspector()?.querySelector<HTMLInputElement>("input[type=number]")?.placeholder;
const refusedRelation = () => Response.json({ error: "unknown_relation", message: "Relation payment_of_tax_unit is no longer declared." }, { status: 422 });

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
/** Makes a refused run ask for a catalog re-read that answers `inputs`, and waits for it. */
async function reReadAnswering(inputs: RootInputSlot[]) {
  const reads = vi.mocked(fetchRootCatalog).mock.calls.length;
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(inputs));
  fireEvent.click(document.querySelector(".results-rerun")!);
  await waitFor(() => expect(vi.mocked(fetchRootCatalog).mock.calls.length).toBe(reads + 1));
  await settle();
}

async function runComposedInspector() {
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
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

it("withholds a TaxUnit default when an agreeing catalog also names a different Person default", async () => {
  composedGraph = withSample(7.25);
  const slots = [amountSlot(1), { ...amountSlot(2), entity: "Person" }];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(slots));
  stubCalculate(computed);
  render(<GraphViewerApp />);
  await runComposedInspector();
  expect(defaultRow()).toBeUndefined();
  expect(answerPlaceholder()).toBe("answer…");
});

it.each(["fails", "outlives the active scope"] as const)("uses an earlier successful empty re-read when the newer read %s", async (outcome) => {
  composedGraph = withSample(7.25);
  const slots = [amountSlot(1)];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(slots));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  await runComposedInspector();
  expect(answerPlaceholder()).toBe("default — 1");

  refuse = true;
  const earlier = Promise.withResolvers<RootCatalog>();
  const later = Promise.withResolvers<RootCatalog>();
  await startReRead(earlier.promise);
  await startReRead(later.promise);
  await act(async () => earlier.resolve(conventionCatalog([])));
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
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  const current = [amountSlot(9)];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(current);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(current));
  fireEvent.click(await screen.findByRole("button", { name: "Reopen payment scope" }));
  refuse = false;
  await runComposedInspector();
  expect(answerPlaceholder()).toBe("default — 9");
  await act(async () => later.resolve(conventionCatalog([])));
  expect(answerPlaceholder()).toBe("default — 9");
  expect(defaultRow()).toBe("9");
});

it("labels a sample equal to a withdrawn runtime default as Sample", async () => {
  composedGraph = withSample(1);
  const slots = [amountSlot(1)];
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(slots);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(slots));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  await runComposedInspector();
  expect(defaultRow()).toBe("1");
  expect(answerPlaceholder()).toBe("default — 1");

  refuse = true;
  await reReadAnswering([amountSlot(2)]);
  expect(answerPlaceholder()).toBe("answer…");
  expect(defaultRow()).toBeUndefined();
  expect(sampleRow()).toBe("1");
});

const companionSlot: RootInputSlot = { name: "payment_amount", dtype: "text", default: "x", entity: "Person" };
const reReads = [
  { change: "changes a shared default", applied: [amountSlot(1), companionSlot], checked: [amountSlot(2), companionSlot] },
  { change: "lists no inputs", applied: [amountSlot(1)], checked: [] },
];

it.each(reReads)("withdraws the shown default when a later catalog $change", async ({ applied, checked }) => {
  composedGraph = withSample(7.25);
  vi.mocked(fetchRootInputs).mockResolvedValueOnce(applied);
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(applied));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
  fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
  await waitFor(() => expect(answerPlaceholder()).toBe("default — 1"));
  expect(defaultRow()).toBe("1");
  // A re-read that agrees leaves the default named.
  refuse = true;
  await reReadAnswering(applied);
  expect(answerPlaceholder()).toBe("default — 1");
  expect(defaultRow()).toBe("1");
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
  vi.mocked(fetchRootCatalog).mockResolvedValueOnce(conventionCatalog(applied));
  let refuse = false;
  stubCalculate(() => (refuse ? refusedRelation() : computed()));
  render(<GraphViewerApp />);
  const views = await screen.findByRole("navigation", { name: "Workspace views" });
  fireEvent.click(within(views).getByRole("button", { name: "Relationships" }));
  fireEvent.click(await screen.findByRole("button", { name: "Run household" }));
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
  expect(await screen.findByRole("spinbutton", { name: /^Payment amount$/i })).toHaveValue(1);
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
  await screen.findByText(/New York graph request failed/);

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

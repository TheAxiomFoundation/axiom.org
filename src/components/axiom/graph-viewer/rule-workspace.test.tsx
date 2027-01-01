import { readFileSync } from "node:fs";
import { clearReaderCache } from "./reader-cache";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { neighborhood, RuleWorkspace, type WorkspaceView } from "./rule-workspace";
import { PAUSED_FILES } from "@/lib/axiom/runtime/paused-files";
import type { ProgramGraph, RuleNode } from "./types";

beforeEach(() => {
  clearReaderCache();
  // The navigation trail lives in session storage per graph; each test
  // opens its graph fresh.
  window.sessionStorage.clear();
});

const rule = (id: string, deps: string[] = []): RuleNode => ({ legalId: id, name: id, fileLegalId: "test", kind: null, entity: null, dtype: null, period: null, unit: null, source: null, ruleDeps: deps, inputDeps: [], relationDeps: [] });
const graph: ProgramGraph = { rules: [rule("result", ["shared", "missing"]), rule("shared"), rule("other", ["shared"])], inputs: [], relations: [], ownOutputs: ["result"], terminalOutputs: ["result"] };

function Harness({ data = graph }: { data?: ProgramGraph }) {
  const [id, setId] = useState("result");
  const [view, setView] = useState<WorkspaceView>("structure");
  return <RuleWorkspace graph={data} selectedId={id} onSelect={setId} view={view} onViewChange={setView} scopeLabel="Test scope" truncated runReady={false} scenario={null} valueOf={(id) => id === "result" ? false : undefined} hasRun stale={false} />;
}

describe("rule workspace", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  });
  it("says why a scope cannot run instead of silently dropping the Run tab", () => {
    const reason = "This source needs each person's relationship roles, and the connected runtime cannot take them yet.";
    const { rerender } = render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="map" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady={false} runUnavailableReason={reason} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
    expect(screen.getByText(reason).closest("[role=status]")?.textContent).toContain("Run unavailable.");
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    // A runnable scope shows no refusal, even if a stale reason lingers.
    rerender(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="map" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady runUnavailableReason={reason} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
    expect(screen.queryByText(reason)).toBeNull();
    expect(screen.getByRole("button", { name: "Run" })).toBeTruthy();
  });
  it("says in plain words why a file cannot be calculated, and keeps the technical text closed", () => {
    // The first card of the library, on December 29, 2026.
    const reason = "This subtree does not compile to an executable program: failed to load RuleSpec module `us:statutes/26/32`: RuleSpec module `us:policies/irs/rev-proc-2025-32/earned-income-credit` declares removed plural `corpus_citation_paths`; every source/proof node must declare exactly one singular `corpus_citation_path`";
    const props = { graph, selectedId: "result", onSelect: vi.fn(), view: "map" as WorkspaceView, onViewChange: vi.fn(), scopeLabel: "Test", truncated: false, runReady: false, scenario: null, hasRun: false, stale: false, valueOf: () => undefined };
    const { rerender } = render(<RuleWorkspace {...props} runUnavailableReason={reason} />);
    const note = screen.getByText("Run unavailable.").closest<HTMLElement>("[role=status]")!;
    expect(screen.getByText("Run unavailable.").parentElement).toHaveTextContent(
      /^Run unavailable\. Axiom can't calculate this yet: one of the rule files it needs is still in an older format\. You can read the rules here and see how they connect\.$/,
    );
    expect(note.querySelector("details")!.open).toBe(false);
    expect(within(note).getByText("Technical details").tagName).toBe("SUMMARY");
    expect(note.querySelector("details p")).toHaveTextContent(reason);
    expect(note.querySelector("details p")).not.toBeVisible();
    // The sentence on a paused file is written for the visitor: it stands alone.
    const [{ reason: paused }] = PAUSED_FILES;
    rerender(<RuleWorkspace {...props} runUnavailableReason={paused} />);
    expect(screen.getByText("Run unavailable.").parentElement).toHaveTextContent(`Run unavailable. ${paused}`, { normalizeWhitespace: false });
    expect(note.querySelector("details")).toBeNull();
  });
  it("links the public issue after the reason, where the refusal names one", () => {
    const issue = "https://github.com/TheAxiomFoundation/rulespec-be/issues/174";
    const props = { graph, selectedId: "result", onSelect: vi.fn(), view: "map" as WorkspaceView, onViewChange: vi.fn(), scopeLabel: "Test", truncated: false, runUnavailableReason: "Runs are paused.", scenario: null, hasRun: false, stale: false, valueOf: () => undefined };
    const { rerender } = render(<RuleWorkspace {...props} runReady={false} />);
    const line = () => within(screen.getByText("Run unavailable.").closest<HTMLElement>("[role=status]")!);
    expect(line().queryByRole("link")).toBeNull();
    rerender(<RuleWorkspace {...props} runReady={false} runUnavailableIssue={issue} />);
    expect(line().getByRole("link", { name: /^See the issue on GitHub/ })).toHaveAttribute("href", issue);
    // A scope that can run links no issue.
    rerender(<RuleWorkspace {...props} runReady runUnavailableIssue={issue} />);
    expect(screen.queryByRole("link", { name: /^See the issue on GitHub/ })).toBeNull();
  });
  it("keeps a known error beside a result after a refused run, and shows none before the first run of a refused file", () => {
    const knownErrors = [{ file: "test", text: "The cap is 570 euros here.", issue: "https://github.com/example", rules: ["cap"] }];
    const props = { graph, selectedId: "result", onSelect: vi.fn(), view: "map" as WorkspaceView, onViewChange: vi.fn(), scopeLabel: "Test", truncated: false, scenario: null, stale: false, valueOf: () => undefined, knownErrors };
    const { rerender } = render(<RuleWorkspace {...props} runReady={false} hasRun={false} />);
    expect(screen.queryByText("Known error.")).toBeNull();
    rerender(<RuleWorkspace {...props} runReady={false} hasRun />);
    expect(screen.getByText("Known error.").closest("[role=status]")).toHaveTextContent("The cap is 570 euros here.");
    rerender(<RuleWorkspace {...props} runReady hasRun={false} />);
    expect(screen.getByText("Known error.")).toBeTruthy();
    const { container } = render(<RuleWorkspace {...props} runReady hasRun knownErrors={[]} />);
    expect(container.querySelector(".workspace-known-errors")).toBeNull();
  });
  it("shows the known errors of one file in one status, in their order, each with its issue", () => {
    const failed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const note = (file: string, text: string, issue: number) => ({ file, text, issue: `https://github.com/example/issues/${issue}`, rules: ["tax"] });
    const own = [{ ...note("us:statutes/26/3101/a", "The limit is missing.", 1), about: "the limit" }, { ...note("us:statutes/26/3101/a", "The agreement is missing.", 2), about: "the agreement" }];
    const props = { graph, rootTarget: "us:statutes/26/3101/a", selectedId: "result", onSelect: vi.fn(), view: "map" as WorkspaceView, onViewChange: vi.fn(), scopeLabel: "Test", truncated: false, scenario: null, stale: false, valueOf: () => undefined, runReady: true, hasRun: false };
    const statuses = () => [...document.querySelectorAll(".workspace-known-errors > [role=status]")].map((status) => [...status.querySelectorAll("p")].map((line) => line.textContent));
    const { rerender } = render(<RuleWorkspace {...props} knownErrors={own} />);
    expect(statuses()).toEqual([["Known error. The limit is missing. See the issue on GitHub ↗", "The agreement is missing. See the issue on GitHub ↗"]]);
    expect([...document.querySelectorAll(".workspace-known-errors a")].map((link) => link.getAttribute("href"))).toEqual(own.map(({ issue }) => issue));
    // Each link's name says which issue it opens.
    for (const { about, issue } of own) expect(screen.getByRole("link", { name: `See the issue on GitHub about ${about}` })).toHaveAttribute("href", issue);
    // A file that the run takes in is named once. Another file has a status of its own, also with the same words.
    rerender(<RuleWorkspace {...props} rootTarget="us:statutes/26/1" knownErrors={[own[0]!, note("us:statutes/26/1", own[0]!.text, 3), own[1]!]} />);
    const [taken, root] = statuses();
    expect(statuses()).toHaveLength(2);
    expect(taken).toEqual([expect.stringMatching(/^Known error\. In .*3101.*: The limit is missing\./), "The agreement is missing. See the issue on GitHub ↗"]);
    expect(root).toEqual(["Known error. The limit is missing. See the issue on GitHub ↗"]);
    expect(failed.mock.calls.flat().join(" ")).not.toContain("same key");
    failed.mockRestore();
  });
  it("puts known errors above the heading, the form and the result on a wide screen", () => {
    // jsdom lays nothing out, so this reads the rows that the stylesheet gives.
    const css = readFileSync("src/components/axiom/graph-viewer/workspace.css", "utf8");
    const row = (name: string, notes: boolean) => {
      const rules = css.split("}").filter((block) => block.includes("grid-row") && block.includes(` .${name}`) && block.includes('[data-workspace-view="run"]') && block.includes(":has(.workspace-known-errors)") === notes);
      expect(rules).toHaveLength(1);
      return Number(/grid-row: (\d)/.exec(rules[0])?.[1]);
    };
    expect(row("workspace-known-errors", true)).toBeGreaterThan(row("workspace-views", false));
    for (const name of ["workspace-subject", "workspace-stale", "workspace-run", "exec-panel"]) {
      expect(row(name, true)).toBe(row(name, false) + 1);
      expect(row(name, true)).toBeGreaterThan(row("workspace-known-errors", true));
    }
  });
  it("lands a link asking for Run in Run while the run check is still out", () => {
    window.history.replaceState({}, "", "/app?selection=result&view=run");
    const onViewChange = vi.fn();
    const props = { graph, selectedId: "result", onSelect: vi.fn(), view: "map" as WorkspaceView, onViewChange, scopeLabel: "Test", truncated: false, scenario: <p>scenario form</p>, hasRun: false, stale: false, valueOf: () => undefined };
    const { rerender } = render(<RuleWorkspace {...props} runReady={false} runChecking />);
    // Not ready is not "cannot run" while the check is out.
    expect(onViewChange).toHaveBeenCalledWith("run");
    rerender(<RuleWorkspace {...props} view="run" runReady={false} runChecking />);
    const views = screen.getByRole("navigation", { name: "Workspace views" });
    expect(within(views).getByRole("button", { name: "Run" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 2, name: "Scenario" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Checking whether this scope can run…");
    expect(screen.queryByText("scenario form")).toBeNull();
    rerender(<RuleWorkspace {...props} view="run" runReady runChecking={false} />);
    expect(screen.getByText("scenario form")).toBeInTheDocument();
    // On another view the check adds no Run tab of its own.
    rerender(<RuleWorkspace {...props} view="map" runReady={false} runChecking />);
    expect(within(views).queryByRole("button", { name: "Run" })).toBeNull();
  });
  it("records a step out of Run the user takes while the run check is still out", () => {
    window.history.replaceState({}, "", "/app?selection=result&view=run");
    function Checking() {
      const [view, setView] = useState<WorkspaceView>("run");
      return <RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view={view} onViewChange={setView} scopeLabel="Test" truncated={false} runReady={false} runChecking scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />;
    }
    render(<Checking />);
    const before = window.history.length;
    // Leaving a refused Run is a correction; leaving one still checking is
    // the user's own step, which Back returns from.
    fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Graph" }));
    expect(window.history.length).toBe(before + 1);
    expect(new URLSearchParams(window.location.search).get("view")).toBe("map");
  });
  it("keeps a link asking for Run in Run when the check could not answer, and asks again on request", () => {
    window.history.replaceState({}, "", "/app?selection=result&view=run");
    const onViewChange = vi.fn(), onRetryRunCheck = vi.fn();
    const props = { graph, selectedId: "result", onSelect: vi.fn(), onViewChange, scopeLabel: "Test", truncated: false, scenario: <p>scenario form</p>, hasRun: false, stale: false, valueOf: () => undefined, runReady: false, runCheckFailed: true, onRetryRunCheck };
    const { rerender } = render(<RuleWorkspace {...props} view="map" />);
    expect(onViewChange).toHaveBeenCalledWith("run");
    rerender(<RuleWorkspace {...props} view="run" />);
    expect(within(screen.getByRole("navigation", { name: "Workspace views" })).getByRole("button", { name: "Run" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("status")).toHaveTextContent("The runtime could not check whether this scope can run.");
    expect(screen.queryByText("scenario form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetryRunCheck).toHaveBeenCalledOnce();
  });
  it("keeps Run reachable from every workspace view during an unanswered recheck after a result", () => {
    const view = fc.constantFrom<WorkspaceView>("map", "read", "structure");
    fc.assert(fc.property(view, fc.boolean(), (view, checking) => {
      const workspace = render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view={view} onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady={false} runChecking={checking} runCheckFailed={!checking} scenario={null} hasRun stale={false} valueOf={() => 0} />);
      try {
        const tabs = within(workspace.getByRole("navigation", { name: "Workspace views" }));
        expect(tabs.getByRole("button", { name: "Run" })).toBeEnabled();
      } finally {
        workspace.unmount();
      }
    }), { numRuns: 12, examples: [["structure", false]] });
  });
  it("falls back to the graph for a link asking for Run in a scope that cannot run", () => {
    window.history.replaceState({}, "", "/app?selection=result&view=run");
    const onViewChange = vi.fn();
    render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="structure" onViewChange={onViewChange} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
    expect(onViewChange).toHaveBeenCalledWith("map");
    expect(onViewChange).not.toHaveBeenCalledWith("run");
  });
  it("keeps shared dependencies and relation edges without duplicating a dependency", () => {
    const data = { ...graph, rules: [{ ...graph.rules[0]!, inputDeps: ["shared"], relationDeps: ["people"] }, ...graph.rules.slice(1)] };
    expect(neighborhood(data, "result").dependencies).toEqual(["shared", "missing", "people"]);
    expect(neighborhood(data, "shared").consumers.map((item) => item.legalId)).toEqual(["result", "other"]);
    expect(neighborhood(data, "people").consumers.map((item) => item.legalId)).toEqual(["result"]);
  });
  it("walks a relationship and returns to the previous selection", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Rule Shared Not reported/i }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Shared");
    expect(new URLSearchParams(window.location.search).get("selection")).toBe("shared");
    fireEvent.click(screen.getByRole("button", { name: "Back to previous rule" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Result"));
    expect(screen.getByRole("button", { name: "Back to previous rule" })).toBeDisabled();
  });
  it("distinguishes false from not evaluated and exposes missing scope", () => {
    render(<Harness />);
    expect(screen.getByText("False")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Outside loaded scope Missing/ })).toBeDisabled();
    expect(screen.getByText(/This graph is partial/)).toBeInTheDocument();
  });
  it("bounds a large neighborhood with an explicit expansion", () => {
    const deps = Array.from({ length: 20 }, (_, i) => `dep_${i}`);
    render(<Harness data={{ ...graph, rules: [rule("result", deps), ...deps.map((id) => rule(id))] }} />);
    expect(screen.queryByRole("button", { name: /Rule Dep 10 /i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show 12 more · 14 hidden" }));
    expect(screen.getByRole("button", { name: /Rule Dep 10 /i })).toBeInTheDocument();
  });
  it("shows only the selected RuleSpec definition in Read", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ filePath: "test.yaml", content: "format: rulespec/v1\nrules:\n  - name: result\n    kind: derived\n  - name: sibling\n    kind: input" }) } as Response));
    render(<Harness data={{ ...graph, rules: [{ ...rule("result"), formula: "2 * 3" }] }} />);
    expect(screen.queryByRole("button", { name: "Logic" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByRole("region", { name: "RuleSpec YAML" })).toHaveTextContent("name: result");
    expect(screen.queryByRole("region", { name: "Encoded formula" })).not.toBeInTheDocument();
  });
  it("connects formula operands to their dependencies and follows them", () => {
    render(<Harness data={{ ...graph, rules: [{ ...rule("result", ["shared"]), formula: "shared + 1" }, rule("shared")] }} />);
    const operand = screen.getByRole("button", { name: "Shared · No scalar value reported" });
    fireEvent.focus(operand);
    expect(screen.getByRole("button", { name: "Rule Shared Not reported" })).toHaveClass("is-highlighted");
    fireEvent.click(operand);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Shared");
  });
  it("returns from Read to the graph with the same selected node", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    fireEvent.click(screen.getByRole("button", { name: "Read" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to previous view" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Graph" })).toHaveAttribute("aria-current", "page"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Result");
  });
  it("offers scope search and hides unavailable execution", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: "other" } });
    fireEvent.click(screen.getByRole("button", { name: "Other Rule" }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Other");
    expect(screen.queryByRole("button", { name: "Run" })).not.toBeInTheDocument();
  });
});

describe("rule workspace: source reader and pointer affordances", () => {
  const named = (id: string, deps: string[] = []): RuleNode => ({ ...rule(id, deps), name: id.split("#").at(-1)!, fileLegalId: "us:statutes/26/32" });
  const sourced: ProgramGraph = {
    rules: [{ ...named("us:statutes/26/32#result", ["us:statutes/26/32#shared"]), source: "26 USC 32", formula: "shared + 1" }, named("us:statutes/26/32#shared")],
    inputs: [{ legalId: "us:statutes/26/32#age", name: "input.age", kind: "input", dtype: "int" } as unknown as ProgramGraph["inputs"][number]],
    relations: [{ legalId: "us:statutes/26/32#members", name: "members", kind: "relation" } as unknown as ProgramGraph["relations"][number]],
    ownOutputs: ["us:statutes/26/32#result"], terminalOutputs: ["us:statutes/26/32#result"],
  };
  function SourcedHarness({ view: initial = "read" }: { view?: WorkspaceView }) {
    const [id, setId] = useState("us:statutes/26/32#result");
    const [view, setView] = useState<WorkspaceView>(initial);
    return <RuleWorkspace graph={sourced} selectedId={id} onSelect={setId} view={view} onViewChange={setView} scopeLabel="EITC" truncated={false} runReady={false} scenario={null} valueOf={() => 1} hasRun stale={false} />;
  }
  const source = { citationPath: "us/statute/26/32", heading: "Earned income", officialUrl: "https://law.example/32", effectiveDate: "2026-01-01", focusAnchor: "b", truncated: true, blocks: [
    { anchor: "a", heading: "In general", body: "Text A", citationPath: "us/statute/26/32/a", refs: [] },
    { anchor: "b", heading: "Definitions", body: "Text B", citationPath: "us/statute/26/32/b", refs: [] },
  ] };
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  });
  it("opens source references inside Read and restores the original source on Back", async () => {
    window.history.replaceState({}, "", "/app?compose=us%3Astatutes%2F26%2F32&view=read");
    const originalUrl = window.location.href;
    const path = "us-ny/regulation/18-nycrr/387.10";
    const linkedSource = { ...source, blocks: [{ anchor: "root", heading: null, body: "section 387.10", citationPath: source.citationPath, refs: [{ direction: "outgoing", citation_text: "section 387.10", pattern_kind: "section", confidence: 1, start_offset: 0, end_offset: 13, other_citation_path: path, other_provision_id: "resolved", other_heading: null, target_resolved: true }] }] };
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve({ ok: true, json: async () => url.includes("/rulespec?") ? { content: "rules:\n  - name: result\n    kind: derived\n" } : url.endsWith(path) ? { ...source, heading: "Income limits", blocks: [{ anchor: "root", body: "Referenced income limits", refs: [] }] } : linkedSource })));
    render(<SourcedHarness />);
    const link = await screen.findByRole("link", { name: "section 387.10" });
    expect(link.getAttribute("href")).toContain("/app?");
    fireEvent.click(link);
    expect(await screen.findByText("Referenced income limits")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("source")).toBe(path);
    expect(screen.queryByRole("region", { name: "RuleSpec YAML" })).not.toBeInTheDocument();
    act(() => {
      window.history.replaceState({}, "", originalUrl);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByRole("link", { name: "section 387.10" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "RuleSpec YAML" })).toBeInTheDocument();
  });
  it("waits for both responses and reuses them when reopening", async () => {
    let finish!: (value: unknown) => void;
    const fetcher = vi.fn((url: string) => url.includes("/api/axiom/source")
      ? Promise.resolve({ ok: true, json: async () => source })
      : new Promise(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    const first = render(<SourcedHarness />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.queryByText("Text A")).not.toBeInTheDocument();
    await act(async () => { finish({ ok: true, json: async () => ({ content: "rules:\n  - name: result\n    kind: derived\n" }) }); });
    expect(screen.getByText("Text A")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "RuleSpec YAML" })).toHaveTextContent("name: result");
    first.unmount();
    render(<SourcedHarness />);
    expect(screen.queryByRole("status", { name: "Loading rule" })).not.toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("renders the fetched provision with its subsections, date, and partial notice", async () => {
    const fetcher = vi.fn((url: string) => Promise.resolve(url.includes("/api/axiom/source") ? { ok: true, json: async () => source } : { ok: false }));
    vi.stubGlobal("fetch", fetcher);
    const { unmount } = render(<SourcedHarness />);
    expect(await screen.findByText("Effective 2026-01-01")).toBeInTheDocument();
    expect(fetcher.mock.calls.map(([url]) => String(url))).toContain("/api/axiom/source/us/statute/26/32");
    expect(screen.getByRole("navigation", { name: "Source subsections" })).toHaveTextContent("Definitions");
    expect(screen.getByRole("link", { name: /Official source/ })).toHaveAttribute("href", "https://law.example/32");
    expect(screen.getByText(/partially loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/Current official source text/)).not.toBeInTheDocument();
    unmount();
  });
  it("labels live official text and retries both the provision and the RuleSpec file", async () => {
    let calls = 0;
    const fetcher = vi.fn((url: string) => {
      calls += 1;
      if (url.includes("/api/axiom/source")) return Promise.resolve(calls > 2 ? { ok: true, json: async () => ({ ...source, origin: "official-live", blocks: [] }) } : { ok: false });
      return Promise.resolve({ ok: false });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<SourcedHarness />);
    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    for (const button of screen.getAllByRole("button", { name: "Try again" })) fireEvent.click(button);
    expect(await screen.findByText(/Current official source text/)).toBeInTheDocument();
    expect(screen.getByText("No provision text is available for this source.")).toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes("/api/axiom/rulespec"))).toHaveLength(2);
  });
  it("closes the rule finder on Escape and on focus leaving it", () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    render(<SourcedHarness view="structure" />);
    fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
    const input = screen.getByRole("textbox", { name: "Search this scope" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Search this scope" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Find a rule" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search this scope" }), { target: { value: "age" } });
    expect(within(screen.getByRole("region", { name: "Find a rule in this scope" })).getByRole("button", { name: /age/i })).toBeInTheDocument();
    fireEvent.blur(screen.getByRole("textbox", { name: "Search this scope" }), { relatedTarget: document.body });
    expect(screen.queryByRole("textbox", { name: "Search this scope" })).not.toBeInTheDocument();
  });
  it("highlights a dependency from the formula and from the neighbor column, then opens Read", () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    render(<SourcedHarness view="structure" />);
    const operand = screen.getByRole("button", { name: "Shared = 1" });
    const neighbor = screen.getByRole("button", { name: /^Rule Shared/ });
    fireEvent.mouseEnter(operand);
    expect(neighbor).toHaveClass("is-highlighted");
    fireEvent.mouseLeave(operand);
    expect(neighbor).not.toHaveClass("is-highlighted");
    fireEvent.focus(operand);
    expect(neighbor).toHaveClass("is-highlighted");
    fireEvent.blur(operand);
    fireEvent.mouseEnter(neighbor);
    expect(operand).toHaveClass("is-highlighted");
    fireEvent.mouseLeave(neighbor);
    fireEvent.focus(neighbor);
    expect(operand).toHaveClass("is-highlighted");
    fireEvent.blur(neighbor);
    expect(operand).not.toHaveClass("is-highlighted");
    fireEvent.click(screen.getByRole("button", { name: /Read this rule/ }));
    expect(screen.getByRole("button", { name: "Read" })).toHaveAttribute("aria-current", "page");
  });
});

it("edits a dependency and reruns without leaving Relationships", () => {
  const onRun = vi.fn(), onSelect = vi.fn(), onEdit = vi.fn();
  const data = { ...graph, rules: [{...rule("result"), inputDeps: ["input.amount"]}], inputs: [{legalId: "input.amount", name: "amount", fileLegalId: "test"}] };
  render(<RuleWorkspace graph={data} selectedId="result" onSelect={onSelect} view="structure" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady scenario={null} hasRun stale={false} valueOf={() => 0} onRun={onRun} renderInput={id => id === "input.amount" ? <label>Amount<input type="number" defaultValue={0} onChange={event => onEdit(Number(event.target.value))} /></label> : null} />);
  fireEvent.change(screen.getByRole("spinbutton", {name: "Amount"}), {target: {value: "500"}});
  expect(onEdit).toHaveBeenCalledWith(500);
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Run again"}));
  expect(onRun).toHaveBeenCalledOnce();
});

it("shows the selected boolean result inside its own named result panel", () => {
  window.history.replaceState({}, "", "/");
  render(<Harness />);
  const result = screen.getByRole("region", {name: "Result for Result"});
  expect(within(result).getByText("False")).toBeInTheDocument();
  expect(screen.queryByText(/Selected result:/)).not.toBeInTheDocument();
});
it("keeps per-entity results distinct and labels stale values", () => {
  render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="structure" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady scenario={null} hasRun stale valueOf={() => ({person_1: false, person_2: true})} />);
  const result = screen.getByRole("region", {name: "Result for Result"});
  expect(within(result).getByText("Previous result")).toBeInTheDocument();
  expect(within(result).getByText("Person 1")).toBeInTheDocument();
  expect(within(result).getByText("Person 2")).toBeInTheDocument();
  expect(screen.getByRole("button", {name: "Rule Shared Person 1: False · Person 2: True"})).toBeInTheDocument();
  expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
  expect(within(result).getByText("True")).toBeInTheDocument();
});

it("returns to the library when Back is pressed on a newly opened graph", () => {
  window.history.replaceState({}, "", "/app?compose=test");
  const onOverview = vi.fn();
  render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="map" onViewChange={vi.fn()} onOverview={onOverview} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
  const back = screen.getByRole("button", {name: "Back to library"});
  expect(back).toBeEnabled();
  fireEvent.click(back);
  expect(onOverview).toHaveBeenCalledOnce();
});

it("steps backward through result checks, views and external node selections in order", async () => {
  function NavigationHarness() {
    const [id, setId] = useState("result");
    const [view, setView] = useState<WorkspaceView>("run");
    const [trail, setTrail] = useState<string[]>([]);
    return <>
      <button onClick={() => setTrail(["result", "shared"])}>Inspect result check</button>
      <button onClick={() => { setId("shared"); setView("map"); }}>Follow check in graph</button>
      <button onClick={() => setId("other")}>Select graph neighbor</button>
      <output aria-label="navigation state">{JSON.stringify({id,view,trail})}</output>
      <RuleWorkspace graph={graph} selectedId={id} onSelect={setId} view={view} onViewChange={setView} explanationTrail={trail} onExplanationTrailChange={setTrail} scopeLabel="Test" truncated={false} runReady scenario={<p>Results</p>} valueOf={() => 0} hasRun stale={false} />
    </>;
  }
  render(<NavigationHarness />);
  fireEvent.click(screen.getByRole("button", {name:"Inspect result check"}));
  fireEvent.click(screen.getByRole("button", {name:"Follow check in graph"}));
  fireEvent.click(screen.getByRole("button", {name:"Select graph neighbor"}));
  const state = () => screen.getByLabelText("navigation state");
  fireEvent.click(screen.getByRole("button", {name:"Back to previous rule"}));
  await waitFor(() => expect(state()).toHaveTextContent(JSON.stringify({id:"shared",view:"map",trail:["result","shared"]})));
  fireEvent.click(screen.getByRole("button", {name:"Back to previous view"}));
  await waitFor(() => expect(state()).toHaveTextContent(JSON.stringify({id:"result",view:"run",trail:["result","shared"]})));
  fireEvent.click(screen.getByRole("button", {name:"Back to previous rule"}));
  await waitFor(() => expect(state()).toHaveTextContent(JSON.stringify({id:"result",view:"run",trail:[]})));
  expect(screen.getByRole("button", {name:"Back to previous rule"})).toBeDisabled();
  // The browser's forward walks the same steps the other way.
  act(() => window.history.forward());
  await waitFor(() => expect(state()).toHaveTextContent(JSON.stringify({id:"result",view:"run",trail:["result","shared"]})));
});

it("records only the user's own moves as steps; the graph settling replaces the current one", () => {
  const { rerender } = render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="structure" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
  const before = window.history.length;
  // No click, tap or key: an opening pick, a run landing.
  rerender(<RuleWorkspace graph={graph} selectedId="shared" onSelect={vi.fn()} view="structure" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
  expect(window.history.length).toBe(before);
  expect(new URLSearchParams(window.location.search).get("selection")).toBe("shared");
  expect(screen.getByRole("button", {name: "Back to previous rule"})).toBeDisabled();
});

it("highlights Run again only while a previous result needs recalculating", () => {
 const props = {graph, selectedId:"result", onSelect:vi.fn(), view:"structure" as const, onViewChange:vi.fn(), scopeLabel:"Test", truncated:false, runReady:true, scenario:null, valueOf:()=>false, hasRun:true, onRun:vi.fn()};
 const {rerender} = render(<RuleWorkspace {...props} stale={false} />);
 expect(screen.getByRole("button", {name:"Run again"})).not.toHaveClass("workspace-run-needed");
 rerender(<RuleWorkspace {...props} stale />);
 const button = screen.getByRole("button", {name:"Run again"});
 expect(button).toHaveClass("workspace-run-needed");
 fireEvent.click(button);
 expect(props.onRun).toHaveBeenCalledOnce();
 rerender(<RuleWorkspace {...props} stale running />);
 expect(screen.getByRole("button", {name:"Running…"})).toBeDisabled();
 expect(screen.getByRole("button", {name:"Running…"})).not.toHaveClass("workspace-run-needed");
 rerender(<RuleWorkspace {...props} stale={false} />);
 expect(screen.getByRole("button", {name:"Run again"})).not.toHaveClass("workspace-run-needed");
});

it("shows the selected parameter's declared constant even without a run", () => {
 const data = {...graph, rules:[{...rule("age_limit"), kind:"parameter", formula:"13"}]};
 render(<RuleWorkspace graph={data} selectedId="age_limit" onSelect={vi.fn()} view="structure" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
 const panel = screen.getByRole("region", {name:"Result for Age Limit"});
 expect(within(panel).getByText("Parameter value")).toBeInTheDocument();
 expect(within(panel).getByText("13")).toBeInTheDocument();
 expect(within(panel).queryByText("Not reported")).not.toBeInTheDocument();
});

 it("does not navigate or rewrite the URL when the active Graph tab is clicked", () => {
  const onViewChange = vi.fn();
  render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="map" onViewChange={onViewChange} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
  onViewChange.mockClear();
  const replace = vi.spyOn(window.history, "replaceState");
  fireEvent.click(screen.getByRole("button", {name:"Graph"}));
  expect(onViewChange).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
  replace.mockRestore();
 });

it("leaves the current file's trail alone when Back names another file", () => {
  window.history.replaceState({}, "", "/app?compose=first");
  const onSelect = vi.fn();
  render(<RuleWorkspace graph={graph} rootTarget="first" selectedId="result" onSelect={onSelect} view="map" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady scenario={null} hasRun={false} stale={false} valueOf={() => undefined} />);
  const trail = JSON.stringify(window.sessionStorage);
  act(() => {
    window.history.replaceState({}, "", "/app?compose=second&selection=shared");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(onSelect).not.toHaveBeenCalled();
  expect(JSON.stringify(window.sessionStorage)).toBe(trail);
});

describe("rule workspace header", () => {
 it("puts the view tabs in the app header's slot and marks only the current view", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const slot = document.createElement("div");
  document.body.appendChild(slot);
  render(<RuleWorkspace graph={graph} selectedId="result" onSelect={vi.fn()} view="read" onViewChange={vi.fn()} scopeLabel="Test" truncated={false} runReady={false} scenario={null} hasRun={false} stale={false} valueOf={() => undefined} headerSlot={slot} subjectExtras={<span>conflict badge</span>} />);
  const tabs = within(slot).getByRole("navigation", { name: "Workspace views" });
  expect(within(tabs).getByRole("button", { name: "Read" }).getAttribute("aria-current")).toBe("page");
  // Graph is an ordinary tab: not marked while another view is open.
  expect(within(tabs).getByRole("button", { name: "Graph" }).getAttribute("aria-current")).toBeNull();
  expect(screen.getByText("conflict badge")).toBeTruthy();
  slot.remove();
 });
});

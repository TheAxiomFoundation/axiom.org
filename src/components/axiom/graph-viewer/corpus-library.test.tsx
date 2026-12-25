import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CorpusLibrary, libraryEntries } from "./corpus-library";
import { readRecentRules, readRunCapabilities, rememberRule, rememberRunCapability } from "./library-state";
import { filterViewModules, type CorpusModule } from "@/lib/axiom/corpus-field";
import corpusSubtrees from "@/lib/axiom/corpus-subtrees.json";

vi.mock("./library-bubbles", () => ({ LibraryBubbles: ({ modules: suppliedModules, onPick }: { modules: CorpusModule[]; onPick: (target: string) => void }) => <><button onClick={() => onPick(suppliedModules[0]!.target)}>Pick first</button><div data-testid="filtered-map">{suppliedModules.map((item) => item.target).join(",")}</div></> }));
const modules: CorpusModule[] = [
  { target: "us:statutes/26/32", jurisdiction: "us", bucket: "statutes", ruleCount: 24, linkedRuleCount: 24, importCount: 2, headlineRule: "eitc" },
  { target: "us-co:regulations/10/4", jurisdiction: "us-co", bucket: "regulations", ruleCount: 90, linkedRuleCount: 90, importCount: 0, headlineRule: "snap_eligibility" },
];
const props = { modules, active: true, mode: "list" as const, onModeChange: vi.fn(), onPick: vi.fn(), country: "us", countries: [{ id: "us", label: "United States" }], onCountryChange: vi.fn() };
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); vi.stubGlobal("scrollTo", vi.fn()); });

describe("law library", () => {
  it("uses recognizable names and searches across jurisdiction and subject words", () => {
    expect(libraryEntries(modules)[0]!.title).toBe("Earned income tax credit");
    render(<CorpusLibrary {...props} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Colorado SNAP" } });
    expect(screen.getByText("SNAP Eligibility")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Earned income tax credit.*26 USC/ })).not.toBeInTheDocument();
  });
  it("never infers executable capability from size and shares filters with the map", () => {
    rememberRunCapability(modules[0]!.target, true);
    const { rerender } = render(<CorpusLibrary {...props} />);
    fireEvent.change(screen.getByLabelText("Jurisdiction"), { target: { value: "us" } });
    expect(screen.getByText("Run available")).toBeInTheDocument();
    expect(screen.queryByText("SNAP Eligibility")).not.toBeInTheDocument();
    rerender(<CorpusLibrary {...props} mode="field" />);
    expect(screen.getByTestId("filtered-map").textContent).toBe(modules[0]!.target);
  });
  it("doesn't say that a paused file can run, or one that takes it in, after an earlier run", () => {
    const paused = "be:statutes/disability/allowances";
    const linked = "be-bru:statutes/family_benefits/eligibility";
    const plain = "be:statutes/income_tax/benefits/company_car";
    const rows = filterViewModules(corpusSubtrees.modules as unknown as CorpusModule[], "be").filter(({ target }) => [paused, linked, plain].includes(target));
    expect(rows).toHaveLength(3);
    for (const { target } of rows) rememberRunCapability(target, true);
    render(<CorpusLibrary {...props} modules={rows} country="be" countries={[{ id: "be", label: "Belgium" }]} />);
    expect(rows.every(({ target }) => readRunCapabilities()[target]?.available)).toBe(true);
    expect(screen.getAllByText("Run available")).toHaveLength(1);
  });
  it("matches complete citation numbers rather than numeric substrings", () => {
    render(<CorpusLibrary {...props} modules={[...modules, { ...modules[0]!, target: "us:statutes/26/3231", headlineRule: "railroad_compensation" }]} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "26 USC 32" } });
    expect(screen.getByRole("button", { name: /Earned income tax credit.*26 USC/ })).toBeInTheDocument();
    expect(screen.queryByText("Railroad Compensation")).not.toBeInTheDocument();
  });
  it("preserves filters on a round trip and resumes the stored rule and view", () => {
    rememberRule({ target: modules[0]!.target, selection: `${modules[0]!.target}#eitc_allowed`, title: "EITC Allowed", view: "read" });
    const { rerender } = render(<CorpusLibrary {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /EITC Allowed/ }));
    expect(props.onPick).toHaveBeenCalledWith(modules[0]!.target, expect.objectContaining({ view: "read", selection: expect.stringContaining("#eitc_allowed") }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Colorado" } });
    rerender(<CorpusLibrary {...props} active={false} />);
    rerender(<CorpusLibrary {...props} active />);
    expect(screen.getByRole("searchbox")).toHaveValue("Colorado");
  });
  it("explains an empty search and resets it", () => {
    render(<CorpusLibrary {...props} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no matching rule" } });
    expect(screen.getByText("No matching provisions")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all provisions" }));
    expect(screen.getByText("SNAP Eligibility")).toBeInTheDocument();
  });
});

describe("library browser storage", () => {
  it("deduplicates recent provisions while updating their selected rule", () => {
    rememberRule({ target: modules[0]!.target, selection: "first", view: "read", title: "First" });
    rememberRule({ target: modules[0]!.target, selection: "second", view: "structure", title: "Second" });
    expect(readRecentRules()).toHaveLength(1);
    expect(readRecentRules()[0]!.selection).toBe("second");
  });
  it("rejects corrupt storage and expires run checks", () => {
    localStorage.setItem("axiom-library-recent-v1", "{broken");
    expect(readRecentRules()).toEqual([]);
    localStorage.setItem("axiom-library-runs-v1", JSON.stringify({ [modules[0]!.target]: { available: true, checkedAt: Date.now() - 86400001 } }));
    expect(readRunCapabilities()).toEqual({});
  });
});

describe("library toolbar, paging, and map picks", () => {
  it("clears the search, switches views, toggles filters, and changes country", () => {
    const { container } = render(<CorpusLibrary {...props} countries={[{ id: "us", label: "United States" }, { id: "uk", label: "United Kingdom" }]} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Colorado" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: /Map/ }));
    expect(props.onModeChange).toHaveBeenCalledWith("field");
    fireEvent.click(screen.getByRole("button", { name: /List/ }));
    expect(props.onModeChange).toHaveBeenCalledWith("list");
    // library.css hides the toggle at desktop widths, so it has no accessible name here.
    const toggle = container.querySelector<HTMLButtonElement>(".library-filter-toggle")!;
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByLabelText("Jurisdiction"), { target: { value: "us-co" } });
    expect(toggle).toHaveTextContent("Active");
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "uk" } });
    expect(props.onCountryChange).toHaveBeenCalledWith("uk");
    expect(screen.getByLabelText("Jurisdiction")).toHaveValue("all");
  });
  it("opens a starter, a result row, and pages through long lists", () => {
    const many = Array.from({ length: 45 }, (_, index) => ({ ...modules[1]!, target: `us-co:regulations/10/${index}`, headlineRule: `rule_${index}` }));
    render(<CorpusLibrary {...props} modules={[...modules, ...many]} />);
    fireEvent.click(within(screen.getByRole("region", { name: "Start exploring" })).getByRole("button", { name: /Earned income tax credit/ }));
    expect(props.onPick).toHaveBeenLastCalledWith(modules[0]!.target, undefined);
    fireEvent.click(screen.getByRole("button", { name: /Earned income tax credit.*26 USC/ }));
    expect(props.onPick).toHaveBeenLastCalledWith(modules[0]!.target, undefined);
    expect(screen.queryByText("SNAP Eligibility")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Show 40 more/ }));
    expect(screen.getByText("SNAP Eligibility")).toBeInTheDocument();
  });
  it("forwards a map pick and restores the list's scroll position on return", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const { rerender } = render(<CorpusLibrary {...props} mode="field" />);
    fireEvent.click(screen.getByRole("button", { name: "Pick first" }));
    expect(props.onPick).toHaveBeenLastCalledWith(modules[0]!.target, undefined);
    rerender(<CorpusLibrary {...props} mode="field" active={false} />);
    rerender(<CorpusLibrary {...props} mode="field" active />);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    vi.unstubAllGlobals();
  });
});

it("groups the list by jurisdiction with the country-level law first and no count or icon clutter", () => {
 render(<CorpusLibrary {...props} modules={[modules[0]!, {...modules[1]!,headlineRule:"a_colorado_rule"}]} />);
 const groups=screen.getAllByRole("region",{name:/provisions$/});
 expect(groups[0]).toHaveAccessibleName("Federal provisions");
 expect(screen.getByLabelText("Jurisdiction")).toHaveValue("all");
 expect(screen.queryByText(/24 rules/)).not.toBeInTheDocument();
 expect(screen.queryByText(/2 imports/)).not.toBeInTheDocument();
 expect(groups[0]!.querySelector("svg")).toBeNull();
});

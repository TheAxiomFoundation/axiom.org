import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { paceLine, ProgramStates } from "./program-states";
import type { StateRow, StatesProjection } from "@/lib/axiom/program-states";

const NOW = Date.parse("2026-12-16T15:00:00Z");

const row = (over: Partial<StateRow>): StateRow => ({
  id: "us-vt/snap",
  jurisdiction: "us-vt",
  label: "Vermont",
  documents: 32,
  held: 32,
  whole: 0,
  provisions: 879,
  landed: 84,
  refused: 10,
  notTried: 781,
  other: 4,
  pace: 21,
  comparison: null,
  finished: false,
  ...over,
});

const projection: StatesProjection = {
  program: "snap",
  rows: [
    row({ id: "us-co/snap", jurisdiction: "us-co", label: "Colorado", documents: 2, held: 2, whole: 2, provisions: 50, landed: 50, refused: 0, notTried: 0, other: 0, pace: 0, finished: true, comparison: { generated_at: "2026-07-01T12:00:00Z", households: 200, households_matching: 199, report_url: "https://example.org/co" } }),
    row({}),
    row({ id: "us-tx/snap", jurisdiction: "us-tx", label: "Texas", documents: 286, held: 0, provisions: 0, landed: 0, refused: 0, notTried: 0, other: 0, pace: null }),
    row({ id: "us-wy/snap", jurisdiction: "us-wy", label: "Wyoming", documents: 0, held: 0, provisions: 0, landed: 0, refused: 0, notTried: 0, other: 0, pace: null }),
  ],
  finished: 1,
  open: 1,
  left: 795,
  noText: 2,
  pace: 21,
  statesPerWeek: 21 / 795,
};

describe("ProgramStates", () => {
  it("shows each state's documents, provisions, comparison and status", () => {
    render(<ProgramStates projection={projection} title="SNAP" target={null} referenceMs={NOW} />);
    const table = screen.getByRole("table", { name: "SNAP by state" });
    const vermont = within(table).getByRole("row", { name: /^Vermont/ });
    expect(vermont.textContent).toContain("32 · 879 provisions");
    expect(vermont.textContent).toContain("all in the corpus");
    expect(vermont.textContent).toContain("0 of 32");
    expect(vermont.textContent).toContain("84 landed · 10 refused · 781 not tried");
    expect(vermont.textContent).toContain("4 deferred or in work");
    expect(vermont.textContent).toContain("Open");
    expect(within(vermont).getByRole("link", { name: "Vermont" }).getAttribute("href")).toBe("/ops?tab=programs&bundle=us-vt/snap");
    const colorado = within(table).getByRole("row", { name: /^Colorado/ });
    expect(colorado.textContent).toContain("Finished");
    // 199 of 200 is not 100%.
    expect(within(colorado).getByRole("link", { name: "99% of households match" }).getAttribute("href")).toBe("https://example.org/co");
    expect(colorado.textContent).toContain("Jul 1, 2026");
    expect(within(table).getByRole("row", { name: /^Texas/ }).textContent).toContain("0 in the corpus");
    expect(within(table).getByRole("row", { name: /^Wyoming/ }).textContent).toContain("None listed");
  });

  it("leads with the count of finished states and the pace", () => {
    render(<ProgramStates projection={projection} title="SNAP" target={null} referenceMs={NOW} />);
    const section = screen.getByRole("region", { name: "SNAP by state" });
    expect(section.textContent).toContain("1 of 4 states finished.");
    expect(section.textContent).toContain("1 state open with 795 provisions left; 2 states with a document the corpus does not hold.");
    expect(section.textContent).toContain("21 state provisions landed per week over the last 4 weeks, about <0.1 states a week.");
    expect(section.querySelector("output")).toBeNull();
  });

  it("says what a target date needs", () => {
    const target = NOW + 10 * 7 * 86_400_000;
    const { container } = render(
      <ProgramStates projection={projection} title="SNAP" target={target} keep={{ program: "tanf" }} referenceMs={NOW} />
    );
    // Setting a date keeps the grid's program.
    expect((container.querySelector('input[name="program"]') as HTMLInputElement).value).toBe("tanf");
    expect(screen.getByRole("status").textContent).toBe("Needs 80 provisions a week (0.1 states a week) for 10 weeks: 3.8 times the pace now");
    expect((screen.getByLabelText("Target date") as HTMLInputElement).value).toBe("2027-02-24");
  });

  it("links only an https report, and survives a comparison with no counts or date", () => {
    const odd = { generated_at: "not a date", households: 0, households_matching: Number.NaN, report_url: "javascript:alert(1)" };
    render(<ProgramStates projection={{ ...projection, rows: [row({ comparison: odd })] }} title="SNAP" target={null} referenceMs={NOW} />);
    const vermont = screen.getByRole("row", { name: /^Vermont/ });
    expect(vermont.textContent).toContain("Report");
    expect(vermont.textContent).not.toMatch(/NaN|Invalid/);
    expect(within(vermont).queryByRole("link", { name: "Report" })).toBeNull();
  });

  it("renders nothing without rows", () => {
    const { container } = render(<ProgramStates projection={null} title="SNAP" target={null} referenceMs={NOW} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("paceLine", () => {
  it("says so when the pace is not known", () => {
    expect(paceLine({ ...projection, pace: null, statesPerWeek: null })).toBe("Pace not known");
    expect(paceLine({ ...projection, pace: 0, statesPerWeek: 0 })).toBe("0 state provisions landed per week over the last 4 weeks, about 0 states a week");
  });
});

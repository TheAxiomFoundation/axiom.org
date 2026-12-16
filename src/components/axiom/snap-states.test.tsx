import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SnapStates } from "./snap-states";
import type { ScreenerParity } from "@/lib/axiom/screener-parity";
import type { SnapProjection, SnapStateRow } from "@/lib/axiom/snap-states";

const NOW = Date.parse("2026-12-16T15:00:00Z");

function row(overrides: Partial<SnapStateRow>): SnapStateRow {
  return {
    jurisdiction: "us-vt",
    bundleId: "us-vt/snap",
    kinds: [{ kind: "manual", documents: 32, units: 879 }],
    documents: 32,
    held: 32,
    excluded: 1,
    units: 879,
    landed: 84,
    deferred: 1,
    partly: 2,
    refused: 10,
    inProgress: 0,
    notTried: 782,
    remaining: 794,
    wholeDocuments: 3,
    whole: false,
    programFile: null,
    parity: null,
    finished: false,
    recentLandings: 12,
    lastLandedAt: "2026-12-09T20:00:00Z",
    ...overrides,
  };
}

const parity = {
  households: 1444,
  households_matching: 1417,
  report_url: "https://example.test/report",
  generated_at: "2026-08-07T19:17:01Z",
} as ScreenerParity;

const projection: SnapProjection = {
  weeks: [0, 4, 142, 176, 100, 60, 23, 8].map((landings, i) => ({ landings, ending: new Date(NOW - (7 - i) * 7 * 86_400_000).toISOString() })),
  pace: 47.75,
  longPace: 64.1,
  statesLeft: 50,
  remaining: 30_000,
  unitsPerState: 600,
  statesPerWeek: 0.08,
  finish: { from: "2035-12-01T00:00:00Z", to: "2038-12-01T00:00:00Z" },
  target: null,
};

describe("SnapStates", () => {
  const rows = [
    row({}),
    row({
      jurisdiction: "us-co",
      bundleId: "us-co/snap",
      kinds: [
        { kind: "regulation", documents: 1, units: 289 },
        { kind: "other", documents: 3, units: 12 },
      ],
      documents: 4,
      held: 4,
      wholeDocuments: 4,
      whole: true,
      programFile: true,
      parity,
      finished: true,
    }),
    row({ jurisdiction: "us-az", bundleId: "us-az/snap", documents: 44, held: 13, programFile: false }),
    row({ jurisdiction: "us-wv", bundleId: "us-wv/snap", kinds: [], documents: 0, held: 0, units: 0, lastLandedAt: null, recentLandings: 0 }),
  ];

  it("leads with the count of finished states and the projection", () => {
    render(<SnapStates rows={rows} projection={projection} target={null} collectedAt="2026-12-16T14:57:04Z" referenceMs={NOW} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/SNAP by state · 1 of 4 finished/);
    const table = screen.getByRole("table", { name: "SNAP states: pace and projection" });
    expect(within(table).getByText("48 units").closest("tr")?.textContent).toMatch(/last 4 weeks \(100 to .*8 to Dec 16\); 64 over 8 weeks/);
    expect(within(table).getByText("0.08 states a week").closest("td")?.textContent).toMatch(/between Nov 2035 and Nov 2038/);
    expect(within(table).getByText(/50 states, 30,000 units \(600 a/)).toBeTruthy();
    // The owner sets the target date with a plain form on the same address.
    const input = within(table).getByLabelText("Target date") as HTMLInputElement;
    expect(input.type).toBe("date");
    expect(input.form?.getAttribute("action")).toBe("/ops");
  });

  it("shows each state's documents, units and what it lacks", () => {
    render(<SnapStates rows={rows} projection={projection} target={null} collectedAt={null} referenceMs={NOW} />);
    const table = screen.getByRole("table", { name: "SNAP by state" });
    const cells = (name: string) =>
      [...within(table).getByRole("rowheader", { name }).closest("tr")!.querySelectorAll("td")].map((td) => td.textContent);

    expect(within(table).getByRole("link", { name: "Vermont" }).getAttribute("href")).toBe("/ops?tab=programs&bundle=us-vt/snap&count=documents");
    expect(cells("Vermont")).toEqual([
      "879 in 32 manual documents",
      "All",
      "879",
      "842 partly",
      "1",
      "10",
      "782",
      "No3 of 32",
      "Not recorded",
      "None",
      "Dec 9, 202612 in 4 weeks",
    ]);
    expect(cells("Colorado").slice(7, 10)).toEqual(["Yes", "Yes", "1,417 of 1,444 households match (Aug 2026)"]);
    expect(cells("Colorado")[0]).toBe("289 in 1 regulation document12 in 3 other documents");
    expect(cells("Arizona")[1]).toBe("13 of 44");
    expect(cells("Arizona")[8]).toBe("No");
    expect(cells("West Virginia").slice(0, 2)).toEqual(["None listed", "None"]);
    expect(cells("West Virginia")[10]).toBe("None");
    // By name, not by code.
    expect(within(table).getAllByRole("rowheader").map((th) => th.textContent)).toEqual(["Arizona", "Colorado", "Vermont", "West Virginia"]);
  });

  it("says what a target date needs, and shows no date without a pace", () => {
    render(
      <SnapStates
        rows={rows}
        projection={{
          ...projection,
          pace: 0,
          statesPerWeek: null,
          finish: null,
          target: { date: "2027-06-30", weeks: 28, unitsPerWeek: 1071.4, statesPerWeek: 1.79, timesPace: null },
        }}
        target="2027-06-30"
        collectedAt={null}
        referenceMs={NOW}
      />
    );
    const table = screen.getByRole("table", { name: "SNAP states: pace and projection" });
    expect(within(table).getByText("No projection")).toBeTruthy();
    expect(within(table).getByText("1,071 units a week (1.8 states a week)").parentElement?.textContent).toMatch(/to finish by Jun 30, 2027$/);
    expect((within(table).getByLabelText("Target date") as HTMLInputElement).value).toBe("2027-06-30");
  });
});

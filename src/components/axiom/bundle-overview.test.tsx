import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BundleOverview, stateLayerLine } from "./bundle-overview";
import type { TierCounts } from "@/lib/axiom/program-bundles";
import type { BundleSummary } from "@/lib/axiom/program-bundles-data";

const counts = (complete: number, documents: number, encoded: number, provisions: number): TierCounts => ({
  documents,
  excluded: 0,
  byStatus: { complete, unvalidated: 0, partly: 0, not_started: documents - complete, not_in_corpus: 0 },
  provisions,
  byProvisionState: { encoded, unvalidated: 0, partly: 0, deferred: 0, in_progress: 0, failed: 0, not_started: provisions - encoded },
  units: 0,
  byUnitState: { encoded: 0, unvalidated: 0, partly: 0, deferred: 0, in_progress: 0, failed: 0, not_encoded: 0, not_in_corpus: 0 },
});

const bundle = (jurisdiction: string, program: string, title: string, screener: TierCounts, full: TierCounts): BundleSummary => ({
  id: `${jurisdiction}/${program}`,
  title,
  program,
  jurisdiction,
  counts: { screener, full },
});

const bundles = [
  bundle("us", "snap", "SNAP: federal law", counts(1, 56, 40, 155), counts(1, 144, 55, 1059)),
  bundle("us-az", "snap", "Arizona SNAP", counts(1, 58, 68, 527), counts(4, 187, 71, 1212)),
  bundle("us-ca", "snap", "California SNAP", counts(4, 60, 70, 600), counts(5, 190, 80, 1300)),
  bundle("us", "medicaid", "Medicaid: federal law", counts(0, 115, 10, 143), counts(1, 416, 97, 8061)),
  bundle("us-az", "medicaid", "Arizona Medicaid", counts(0, 120, 1, 2), counts(2, 450, 97, 8100)),
];

describe("BundleOverview", () => {
  it("shows documents partly encoded, and those the corpus lacks, beside the complete ones", () => {
    // LIHEAP's shape: one document complete, two partly encoded, one the corpus does not hold.
    const started = counts(1, 32, 47, 217);
    started.byStatus = { complete: 1, unvalidated: 0, partly: 2, not_started: 28, not_in_corpus: 1 };
    const { container } = render(
      <BundleOverview bundles={[bundle("us", "liheap", "LIHEAP: federal law", started, started)]} initialCount="documents" />
    );
    const federal = within(screen.getByRole("table", { name: "LIHEAP by state" })).getByRole("link", { name: "Federal law" });
    expect(federal.closest("tr")).toHaveTextContent(
      "3%1 complete (1 validated) · 2 partly · 28 not started · 1 not in the corpus"
    );
    // The bar: a done segment, a lighter partly one, and the documents not in the corpus at its end.
    const bar = federal.closest("tr")!.querySelector("td span[aria-hidden]")!;
    expect([...bar.children].map((segment) => (segment as HTMLElement).style.width)).toEqual(["3.125%", "6.25%", "3.125%"]);
    expect(screen.getByRole("button", { name: /^LIHEAP/ })).toHaveAttribute(
      "title",
      "LIHEAP: 1 of 32 documents complete, 2 partly (1 validated), across the federal law and 0 states"
    );
    // Provisions say how many of them are encoded, with no partly segment.
    fireEvent.click(screen.getByRole("radio", { name: "Provisions" }));
    expect(federal.closest("tr")).toHaveTextContent("22%47 of 217 Tier 1 provisions (47 validated)");
    expect(container.querySelectorAll("td span[aria-hidden] > span")).toHaveLength(2);
  });

  it("counts what rests on a validation waiver as done, and apart as not validated", () => {
    const waived = counts(3, 10, 0, 0);
    // Two of the three complete documents rest on waived modules.
    waived.byStatus = { ...waived.byStatus, complete: 1, unvalidated: 2 };
    render(
      <BundleOverview
        bundles={[
          bundle("us", "snap", "SNAP: federal law", waived, waived),
          bundle("us-az", "snap", "Arizona SNAP", waived, waived),
        ]}
        initialCount="documents"
      />
    );
    const federal = within(screen.getByRole("table", { name: "SNAP by state" })).getByRole("link", { name: "Federal law" });
    expect(federal.closest("tr")).toHaveTextContent("30%3 complete (1 validated) · 7 not started");
  });

  it("lists the programs by their completeness, and the chosen program's federal law and states", () => {
    render(<BundleOverview bundles={bundles} initialCount="documents" />);
    const programs = screen.getByRole("list", { name: "Programs" });
    expect(within(programs).getByRole("button", { name: /SNAP/ })).toHaveAttribute("aria-pressed", "true");
    // Every document once: the federal law (1 of 56), Arizona's own (0 of 2), California's own (3 of 4).
    const snap = within(programs).getByRole("button", { name: /SNAP/ });
    expect(snap).toHaveTextContent("SNAP6%");
    expect(snap).toHaveAttribute(
      "title",
      "SNAP: 4 of 62 documents complete (4 validated), across the federal law and 2 states"
    );
    const table = screen.getByRole("table", { name: "SNAP by state" });
    const rows = within(table).getAllByRole("row").slice(1);
    // The federal law first, then the states in alphabetical order.
    expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
      "Federal lawshared by every state",
      "Arizona",
      "California",
    ]);
    // Arizona: its own layer (0 of 2, 3 of 43), then the bundle with the federal law (1 of 58, 4 of 187).
    expect(rows[1]).toHaveTextContent(
      "2%State layer: 0 of 2 documents complete (0%)With federal law: 1 of 58 (2%, 1 validated)" +
        "2%State layer: 3 of 43 documents complete (7%, 3 validated)With federal law: 4 of 187 (2%, 4 validated)"
    );
    // The federal law's own row stays as it was.
    expect(rows[0]).toHaveTextContent("2%1 complete (1 validated) · 55 not started<1%1 complete (1 validated) · 143 not started");
    expect(within(rows[1]).getByRole("link", { name: "Arizona" })).toHaveAttribute(
      "href",
      "/ops?tab=programs&bundle=us-az/snap&count=documents"
    );
    // The programs in alphabetical order too.
    expect(within(programs).getAllByRole("button").map((b) => b.textContent?.replace(/\d+%$/, ""))).toEqual([
      "Medicaid",
      "SNAP",
    ]);
  });

  it("opens on provisions, with each state's own layer beside its bundle, and switches count and program", () => {
    render(<BundleOverview bundles={bundles} />);
    expect(screen.getByRole("radio", { name: "Provisions" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Documents" })).toHaveAttribute("aria-checked", "false");
    // The lead says what the number counts, and that the state layer is apart.
    expect(screen.getByText(/^Provisions encoded, as each bundle's page counts them/)).toHaveTextContent(
      "A state's bundle includes the program's federal law: the bar and the percentage count that bundle, and each state's row also shows the state layer alone (the state's own documents, without the federal law)."
    );
    const table = screen.getByRole("table", { name: "SNAP by state" });
    const arizona = within(table).getByRole("link", { name: "Arizona" });
    // Provisions is the count a bundle's page opens in, so the link names none.
    expect(arizona).toHaveAttribute("href", "/ops?tab=programs&bundle=us-az/snap");
    // Arizona's own layer: its bundle less the federal law (68 - 40 of 527 - 155; 71 - 55 of 1,212 - 1,059).
    expect(arizona.closest("tr")).toHaveTextContent(
      "13%State layer: 28 of 372 Tier 1 provisions (8%, 28 validated)With federal law: 68 of 527 (13%, 68 validated)" +
        "6%State layer: 16 of 153 provisions (10%, 16 validated)With federal law: 71 of 1,212 (6%, 71 validated)"
    );
    // The federal law's row is one layer, and stays as it was.
    expect(within(table).getByRole("link", { name: "Federal law" }).closest("tr")).toHaveTextContent(
      "26%40 of 155 Tier 1 provisions (40 validated)5%55 of 1,059 provisions (55 validated)"
    );
    fireEvent.click(screen.getByRole("radio", { name: "Documents" }));
    expect(arizona).toHaveAttribute("href", "/ops?tab=programs&bundle=us-az/snap&count=documents");
    expect(arizona.closest("tr")).toHaveTextContent("State layer: 0 of 2 documents complete (0%)With federal law: 1 of 58 (2%, 1 validated)");
    fireEvent.click(within(screen.getByRole("list", { name: "Programs" })).getByRole("button", { name: /Medicaid/ }));
    expect(screen.getByRole("table", { name: "Medicaid by state" })).toBeInTheDocument();
  });

  it("gives the programs' completeness in either tier", () => {
    render(<BundleOverview bundles={bundles} initialCount="documents" />);
    const toggle = screen.getByRole("radiogroup", { name: "Completeness, by tier" });
    fireEvent.click(within(toggle).getByRole("radio", { name: "Tier 2" }));
    // The federal law (1 of 144), Arizona's own (3 of 43), California's own (4 of 46).
    expect(within(screen.getByRole("list", { name: "Programs" })).getByRole("button", { name: /SNAP/ })).toHaveAttribute(
      "title",
      "SNAP: 8 of 233 documents complete (8 validated), across the federal law and 2 states"
    );
  });

  it("views by state: the federal law and each state count only their own documents", () => {
    render(<BundleOverview bundles={bundles} initialCount="documents" />);
    fireEvent.click(screen.getByRole("radio", { name: "By state" }));
    const list = screen.getByRole("list", { name: "Jurisdictions" });
    const federal = within(list).getByRole("button", { name: /Federal law/ });
    expect(federal).toHaveAttribute("aria-pressed", "true");
    // SNAP's federal law (1 of 56) and Medicaid's (0 of 115).
    expect(federal).toHaveAttribute("title", "Federal law: 1 of 171 documents complete (1 validated), the federal law of 2 programs");
    const federalTable = screen.getByRole("table", { name: "Federal law by program" });
    expect(within(federalTable).getByRole("link", { name: "SNAP" })).toHaveAttribute(
      "href",
      "/ops?tab=programs&bundle=us/snap&count=documents"
    );
    fireEvent.click(within(list).getByRole("button", { name: /Arizona/ }));
    // Arizona's own: SNAP 0 of 2 (1 of 58 less the federal 1 of 56), Medicaid 0 of 5.
    expect(within(list).getByRole("button", { name: /Arizona/ })).toHaveAttribute(
      "title",
      "Arizona: 0 of 7 documents complete (0 validated), the state's own documents in 2 programs"
    );
    const arizona = screen.getByRole("table", { name: "Arizona by program" });
    const snap = within(arizona).getByRole("link", { name: "SNAP" });
    expect(snap).toHaveAttribute("href", "/ops?tab=programs&bundle=us-az/snap&count=documents");
    expect(snap.closest("tr")).toHaveTextContent("SNAP0%0 complete · 2 not started7%3 complete (3 validated) · 40 not started");
  });

  it("counts a document several programs hold once by state, as the collector counted it", () => {
    // SNAP's and Medicaid's federal law share documents: 171 rows, 150 distinct documents.
    const distinct = { screener: counts(1, 150, 40, 260), full: counts(2, 500, 120, 8500) };
    const withDistinct = bundles.map((b) => (b.jurisdiction === "us" ? { ...b, counts: { ...b.counts, jurisdiction: distinct } } : b));
    render(<BundleOverview bundles={withDistinct} initialCount="documents" />);
    fireEvent.click(screen.getByRole("radio", { name: "By state" }));
    expect(within(screen.getByRole("list", { name: "Jurisdictions" })).getByRole("button", { name: /Federal law/ })).toHaveAttribute(
      "title",
      "Federal law: 1 of 150 documents complete (1 validated), the federal law of 2 programs, each document once"
    );
  });

  it("marks a state layer with no documents of its own in a tier, and says how old the numbers are", () => {
    // Arizona's Tier 1 is the federal law's 56 documents and nothing of its own.
    const stateless = [
      bundle("us", "snap", "SNAP: federal law", counts(1, 56, 40, 155), counts(1, 144, 55, 1059)),
      { ...bundle("us-az", "snap", "Arizona SNAP", counts(1, 56, 40, 155), counts(4, 187, 71, 1212)), collected_at: "2026-10-06T12:00:00Z" },
      bundle("us-dc", "snap", "District of Columbia SNAP", counts(1, 58, 40, 160), counts(1, 150, 55, 1100)),
    ];
    render(<BundleOverview bundles={stateless} referenceMs={Date.parse("2026-10-06T12:20:00Z")} />);
    const table = screen.getByRole("table", { name: "SNAP by state" });
    const arizonaRow = within(table).getByRole("link", { name: "Arizona" }).closest("tr");
    // No percentage for a layer that holds nothing in the tier; Tier 2 has Arizona's own documents.
    expect(arizonaRow).toHaveTextContent(
      "26%No state documents in Tier 1With federal law: 40 of 155 (26%, 40 validated)" +
        "6%State layer: 16 of 153 provisions (10%, 16 validated)With federal law: 71 of 1,212 (6%, 71 validated)"
    );
    // A state layer with documents and nothing encoded yet: 0%, with no validated count.
    expect(within(table).getByRole("link", { name: "District of Columbia" }).closest("tr")).toHaveTextContent(
      "State layer: 0 of 5 Tier 1 provisions (0%)With federal law: 40 of 160 (25%, 40 validated)"
    );
    fireEvent.click(screen.getByRole("radio", { name: "Documents" }));
    expect(arizonaRow).toHaveTextContent("2%No state documents in Tier 1With federal law: 1 of 56 (2%, 1 validated)");
    expect(screen.getByText(/Updated 20m ago\./)).toBeInTheDocument();
    // DC is not a state.
    expect(screen.getByRole("button", { name: /^SNAP/ }).getAttribute("title")).toMatch(/across the federal law and 1 state and DC$/);
    fireEvent.click(screen.getByRole("radio", { name: "By state" }));
    fireEvent.click(within(screen.getByRole("list", { name: "Jurisdictions" })).getByRole("button", { name: /Arizona/ }));
    expect(within(screen.getByRole("table", { name: "Arizona by program" })).getByRole("link", { name: "SNAP" }).closest("tr")).toHaveTextContent(
      "SNAP—No state documents"
    );
  });

  it("says a state's own layer in words: its share, that the tier holds none of it, or that nothing is counted", () => {
    const share = { done: 11, total: 19, validated: 9, partly: 0, missing: 0 };
    const text = (line: string) => line.replace(/\u00a0/g, " ");
    expect(text(stateLayerLine(share, "provisions", "Tier 1 provisions", "Tier 1"))).toBe(
      "State layer: 11 of 19 Tier 1 provisions (58%, 9 validated)"
    );
    expect(text(stateLayerLine({ ...share, partly: 2, missing: 1 }, "documents", "documents", "Tier 2"))).toBe(
      "State layer: 11 of 19 documents complete (58%, 9 validated) · 2 partly · 1 not in the corpus"
    );
    expect(text(stateLayerLine({ ...share, done: 0, total: 1, validated: 0, partly: 1 }, "documents", "documents", "Tier 1"))).toBe(
      "State layer: 0 of 1 document complete (0%) · 1 partly"
    );
    expect(stateLayerLine({ ...share, done: 0, total: 0, validated: 0, stateless: true }, "provisions", "Tier 1 provisions", "Tier 1")).toBe(
      "No state documents in Tier 1"
    );
    // A read between the collector's batches (a new federal row, an old state row) gives no numbers below zero.
    expect(stateLayerLine({ ...share, done: -3, total: -5, validated: -3 }, "provisions", "provisions", "Tier 2")).toBe(
      "State layer: counts are being refreshed"
    );
    // Documents of its own whose provisions the corpus cannot count yet: no percentage either.
    expect(stateLayerLine({ ...share, done: 0, total: 0, validated: 0 }, "provisions", "provisions", "Tier 2")).toBe(
      "State layer: no provisions counted yet"
    );
  });

  it("shows a state's bundle as before when its program has no federal bundle to take away", () => {
    render(<BundleOverview bundles={[bundle("us-az", "snap", "Arizona SNAP", counts(1, 58, 68, 527), counts(4, 187, 71, 1212))]} />);
    const row = within(screen.getByRole("table", { name: "SNAP by state" })).getByRole("link", { name: "Arizona" }).closest("tr");
    expect(row).toHaveTextContent("13%68 of 527 Tier 1 provisions (68 validated)6%71 of 1,212 provisions (71 validated)");
    expect(row).not.toHaveTextContent("State layer");
  });
});

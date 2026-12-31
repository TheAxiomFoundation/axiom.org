import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import Page, { metadata } from "@/app/verify/page";
import ValidationPage from "@/app/validation/page";
import { closureMeaning, goldenHousehold, openIssues, surfaces, usEvidenceRows } from "@/lib/verify-data";
import { PENDING_OUTPUTS, RULE_COVERAGE, snapQcAsOf, SOUTHMOD_FACTS, UNCONNECTED_AS_OF } from "@/lib/verification-evidence";

describe("Verify page", () => {
  it("shows a non-empty as-of stamp for every verify and validation evidence row", () => {
    const verify = render(<Page />).container;
    const validation = render(<ValidationPage />).container;
    const check = (page: HTMLElement, stamps: (string | undefined)[]) => {
      for (const stamp of stamps) {
        expect(stamp).toMatch(/^(As of|Runs? of) [A-Z][a-z]+ \d{1,2}, \d{4}[:,] .+\.$/);
      }
      expect(Array.from(page.querySelectorAll("[data-as-of]"), el => el.textContent)).toEqual(stamps);
    };
    check(verify, [
      ...["corpus", "oracles"].map(id => surfaces.find(s => s.id === id)?.asOf),
      ...usEvidenceRows.map(row => row.asOf),
      goldenHousehold.asOf, goldenHousehold.ledgerAsOf, PENDING_OUTPUTS.asOf,
      closureMeaning.asOf, ...openIssues.map(issue => issue.asOf),
    ]);
    check(validation, [RULE_COVERAGE.asOf, SOUTHMOD_FACTS.asOf, snapQcAsOf("all"), UNCONNECTED_AS_OF]);
    for (const row of usEvidenceRows) {
      expect(within(verify).getByText(row.scale).closest("tr")).toHaveTextContent(row.asOf);
    }
  });

  it("is indexable for the US launch", () => {
    expect(metadata.robots).toBeUndefined();
    expect(metadata.description).toMatch(/^US launch verification evidence/);
  });

  it("opens with what the reader does on the page", () => {
    render(<Page />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Run the checks behind our claims");
    expect(screen.queryByText(/trust it/i)).not.toBeInTheDocument();
  });

  it("keeps the launch evidence US-only and uses the committed figures", () => {
    render(<Page />);

    expect(
      screen.getByText(
        "The corpus includes other jurisdictions, but this launch reports US verification only.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("2,144 comparisons")).toBeInTheDocument();
    expect(screen.getByText("100% of mismatches explained under the conformance predicate.")).toHaveTextContent(
      "Run of July 26, 2026, on PolicyEngine-US 1.705.1, rulespec-us ca2d424 and the Enhanced CPS.",
    );
    expect(
      screen.getByText("856 real FY 2024 administrative cases"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("3,881,635 distinct comparisons"),
    ).toBeInTheDocument();
    expect(screen.getByText("3,881,635 distinct comparisons").closest("tr")).toHaveTextContent(
      "Run of October 14, 2026, on PolicyEngine-US 1.729.0, rulespec-us 172bf04, rules engine 0.1.2 and the pinned populace-us 2024 dataset (f0af251).",
    );

    expect(screen.queryByText(/Belgium/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/United Kingdom/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/EUROMOD/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/UKMOD/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/policyengine-uk/i)).not.toBeInTheDocument();
    expect(screen.queryByText("3,881,635")).not.toBeInTheDocument();
    expect(screen.queryByText("99.52%")).not.toBeInTheDocument();
  });

  it("shows the released tuple and the honest API and certificate states", () => {
    render(<Page />);

    expect(
      screen.getByRole("heading", {
        name: "Released golden household",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Stranger-path reproducible")).toBeInTheDocument();
    expect(screen.getByText("As of July 26, 2026: rules engine 0.1.1 and program-artifacts-59a10dab866e.")).toBeInTheDocument();
    expect(screen.getByText("As of July 27, 2026: axiom-api 5994dd3.")).toBeInTheDocument();
    expect(screen.getByText("snap_eligible")).toBeInTheDocument();
    expect(screen.getByText("holds")).toBeInTheDocument();
    expect(screen.getByText("snap_allotment")).toBeInTheDocument();
    expect(screen.getByText("478")).toBeInTheDocument();
    expect(screen.getByText("snap_net_income")).toBeInTheDocument();
    expect(screen.getByText("226")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Certificate — certified: 0 — the API's certified ledger is empty\. A program certifies only when axiom-oracles computes all four premises \(conformant, exercised, closed, executable\) true with zero open defects; this program's certificate reads unavailable because no producer computes closed or executable yet\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Certified")).not.toBeInTheDocument();

    const apiArticle = screen
      .getByRole("heading", { name: "Hosted API" })
      .closest("article");
    expect(apiArticle).not.toBeNull();
    expect(within(apiArticle!).getByText("Developer preview")).toBeInTheDocument();
    expect(
      within(apiArticle!).getByText(/Developer preview, not Launched\./),
    ).toBeInTheDocument();
    expect(within(apiArticle!).queryByText("Launched")).not.toBeInTheDocument();
    expect(screen.getByText(/api\.snap_net_income=226\.5/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /As of December 14, 2026: the daily production check \(axiom-api 7136859\), which fails on any snap_net_income other than 226, passed\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/"snap_net_income": 226$/)).toBeInTheDocument();
    expect(screen.getByText(/axiom-api#115/)).toBeInTheDocument();
    // Every program in the current manifest carries artifact_format_version,
    // so the compatibility-contract entry met its exit condition.
    expect(screen.queryByText(/compatibility contract/i)).not.toBeInTheDocument();
  });

  it("scopes the SNAP QC row to the six compared values and untested eligibility", () => {
    render(<Page />);

    expect(
      screen.getByText("Colorado SNAP QC benefit replay"),
    ).toBeInTheDocument();
    const row = screen.getByText(/^All 856 match at zero tolerance/);
    expect(row).toHaveTextContent(
      /four intermediate values in the file: gross income, the standard and excess-shelter deductions, and net income/,
    );
    // The maximum allotment is checked against a typed FY 2024 table; the
    // file's BENMAX is never read (axiom-oracles snap_qc_compare.py _LABELS).
    expect(row).toHaveTextContent(
      /The maximum allotment matches USDA.s FY 2024 table in all 856/,
    );
    expect(row).toHaveTextContent(/eligibility is untested/);
    expect(row).toHaveTextContent("Run of September 23, 2026, on rulespec-us f43dec5 and USDA's FY 2024 QC file.");
    expect(screen.queryByText(/federal computation/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/stage by stage/i)).not.toBeInTheDocument();
  });

  it("keeps repo closure separate from acknowledged program incompleteness", () => {
    render(<Page />);

    expect(
      screen.getByRole("heading", {
        name: "Closure: what the repository encodes",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Repo closure is the completeness predicate for the law in a declared root. It is not program closure, and it does not claim that a composed program is complete.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "10 CCR 2506-1" })).toBeInTheDocument();
    expect(screen.getByText("290")).toBeInTheDocument();
    expect(screen.getByText("290").closest("section")).toHaveTextContent(
      "As of August 7, 2026: axiom-oracles 1093621, axiom-corpus bf97b17 and rulespec-us 1158ba5.",
    );
    expect(screen.getByText("281")).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "7 CFR 273" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "7 USC ch. 51" })).toBeInTheDocument();
    expect(screen.getAllByText("Published debt")).toHaveLength(2);
    expect(screen.getByText("23")).toBeInTheDocument();
    expect(screen.getByText("267")).toBeInTheDocument();
    expect(screen.getByText("544")).toBeInTheDocument();
    expect(
      screen.getByText("acknowledged_incomplete: snap_eligible"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open the public closure ledger" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/TheAxiomFoundation/axiom-oracles/tree/main/closure/universes/us-co-snap",
    );
  });
});

it("says that only the first check needs an account", () => {
  const { container } = render(<Page />);
  expect(container.querySelector("#check > p")).toHaveTextContent(
    "Only the first check needs an account: GitHub's gh asks you to sign in. The hosted API gives you a trial key without one."
  );
  expect(surfaces.map(s => /^gh /m.test(s.check))).toEqual(surfaces.map((_, i) => i === 0));
  expect(screen.getByText(
    "Get a trial key with one request, without signing up."
  )).toBeInTheDocument();
});

import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import type { RuleReference } from "@/lib/supabase";
import type { InlineReference } from "@/lib/axiom/inline-references";

vi.mock("next/link", () => ({
  default: ({ children, href, title }: { children: React.ReactNode; href: string; title?: string }) => (
    <a href={href} title={title}>
      {children}
    </a>
  ),
}));

import { citationTreeCrumb, formatCitationLabel, ReferencesPanel } from "./references-panel";

const ref = (overrides: {
  direction?: "outgoing" | "incoming";
  other_citation_path: string;
  other_heading?: string | null;
  target_resolved?: boolean;
  citation_text?: string;
}): RuleReference => ({
  direction: overrides.direction ?? "outgoing",
  citation_text: overrides.citation_text ?? "42 U.S.C. 9902",
  pattern_kind: "usc",
  confidence: 1,
  start_offset: 0,
  end_offset: 10,
  other_citation_path: overrides.other_citation_path,
  other_provision_id: overrides.target_resolved === false ? null : "some-uuid",
  other_heading: overrides.other_heading ?? null,
  target_resolved: overrides.target_resolved ?? true,
});

describe("formatCitationLabel", () => {
  it("formats US statute without subsections", () => {
    expect(formatCitationLabel("us/statute/7/2014")).toBe("7 USC § 2014");
  });
  it("formats US statute with subsection chain", () => {
    expect(formatCitationLabel("us/statute/26/32/a/1")).toBe(
      "26 USC § 32 (a)(1)"
    );
  });
  it("formats CFR part-only", () => {
    expect(formatCitationLabel("us/regulation/7/273")).toBe(
      "7 CFR Part 273"
    );
  });
  it("formats CFR section", () => {
    expect(formatCitationLabel("us/regulation/7/273/9")).toBe(
      "7 CFR § 273.9"
    );
  });
  it("formats CFR section with subsection chain", () => {
    expect(formatCitationLabel("us/regulation/7/273/9/a/1")).toBe(
      "7 CFR § 273.9 (a)(1)"
    );
  });
  it("formats CFR subpart", () => {
    expect(formatCitationLabel("us/regulation/7/273/subpart-d")).toBe(
      "7 CFR 273 Subpart D"
    );
  });
  it("formats state statutes", () => {
    expect(formatCitationLabel("us-ny/statute/tax/606")).toBe(
      "NY tax § 606"
    );
    expect(formatCitationLabel("us-co/statute/crs/39-26-202")).toBe(
      "CO CRS § 39-26-202"
    );
  });
  it("falls back to the raw path for unknown shapes", () => {
    expect(formatCitationLabel("some/weird/path")).toBe("some/weird/path");
  });
  it("does not mislabel state regulations as CFR", () => {
    expect(
      formatCitationLabel("us-nh/regulation/he-w-700/He-W 734.01")
    ).toBe("NH reg. He-W 734.01");
    expect(formatCitationLabel("us-nh/regulation/he-w-700/He-W 734.01/a")).toBe(
      "NH reg. He-W 734.01 (a)"
    );
  });
});

describe("citationTreeCrumb", () => {
  it.each([
    ["us/statute/26/63", "US Federal › Statutes › Title 26 › § 63"],
    ["us-co/statute/39/22", "CO › Statutes › Title 39 › § 22"],
    ["us-ma/statute/62/6", "MA › Statutes › 62 › § 6"],
  ])("says Title only where the law has Titles: %s", (path, crumb) => {
    expect(citationTreeCrumb(path)).toBe(crumb);
  });
});

describe("ReferencesPanel", () => {
  it("renders nothing when both ref lists are empty", () => {
    const { container } = render(
      <ReferencesPanel outgoing={[]} incoming={[]} />
    );
    expect(
      container.querySelector("[data-testid='references-panel']")
    ).toBeNull();
  });

  it("renders outgoing references with citation labels + headings", () => {
    render(
      <ReferencesPanel
        outgoing={[
          ref({
            direction: "outgoing",
            other_citation_path: "us/statute/42/9902/2",
            other_heading: "Definitions",
          }),
          ref({
            direction: "outgoing",
            other_citation_path: "us/regulation/7/273/9",
            other_heading: "Income and deductions",
          }),
        ]}
        incoming={[]}
      />
    );
    expect(screen.getByText("References")).toBeInTheDocument();
    expect(screen.getByText("42 USC § 9902 (2)")).toBeInTheDocument();
    expect(screen.getByText("Definitions")).toBeInTheDocument();
    expect(screen.getByText("7 CFR § 273.9")).toBeInTheDocument();
    expect(screen.getByText("Income and deductions")).toBeInTheDocument();
    expect(
      screen.getByText(/This rule cites 2 other rules/)
    ).toBeInTheDocument();
  });

  it("pluralizes correctly for a single reference", () => {
    render(
      <ReferencesPanel
        outgoing={[
          ref({ direction: "outgoing", other_citation_path: "us/statute/42/9902" }),
        ]}
        incoming={[]}
      />
    );
    expect(
      screen.getByText(/This rule cites 1 other rule\./)
    ).toBeInTheDocument();
  });

  it("renders incoming references as a referenced-by list", () => {
    render(
      <ReferencesPanel
        outgoing={[]}
        incoming={[
          ref({
            direction: "incoming",
            other_citation_path: "us/regulation/7/273/9",
            other_heading: "Income and deductions",
          }),
        ]}
      />
    );
    expect(screen.getByText("Referenced by")).toBeInTheDocument();
    expect(screen.getByText("7 CFR § 273.9")).toBeInTheDocument();
    expect(
      screen.getByText(/1 other rule cites this one\./)
    ).toBeInTheDocument();
  });

  it("carries the cited text on incoming links so the target can verify the mark", () => {
    render(
      <ReferencesPanel
        outgoing={[]}
        incoming={[
          ref({
            direction: "incoming",
            other_citation_path: "us/statute/31/9502",
            citation_text: "26 U.S.C. 3101",
          }),
        ]}
      />
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute(
      "href",
      `/us/statute/31/9502?mark=0-10&mt=${encodeURIComponent("26 U.S.C. 3101")}`
    );
  });

  it("marks unresolved outgoing targets as pending", () => {
    render(
      <ReferencesPanel
        outgoing={[
          ref({
            direction: "outgoing",
            other_citation_path: "us/statute/99/9999",
            target_resolved: false,
            other_heading: null,
          }),
        ]}
        incoming={[]}
      />
    );
    expect(screen.getByText("pending")).toBeInTheDocument();
  });

  it("marks inferred outgoing references", () => {
    render(
      <ReferencesPanel
        outgoing={[
          {
            ...ref({
              direction: "outgoing",
              other_citation_path: "us-co/statute/crs/39-26-202",
              target_resolved: true,
            }),
            inferred: true,
          } satisfies InlineReference,
        ]}
        incoming={[]}
      />
    );
    expect(screen.getByText("CO CRS § 39-26-202")).toBeInTheDocument();
    expect(screen.getByText("inferred")).toBeInTheDocument();
  });
});

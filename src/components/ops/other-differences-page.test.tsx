import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import OpsOtherDifferencesPage, { metadata } from "@/app/ops/known-differences/other-programs/page";
import { knownDifferences, knownDifferencesHref, otherDifferences } from "@/lib/axiom/known-differences";

describe("differences of programs without a list of their own", () => {
  it("numbers the rows in order, and each example shows two different results", () => {
    expect(otherDifferences.rows.map((row) => row.n)).toEqual(otherDifferences.rows.map((_, i) => i + 1));
    for (const row of otherDifferences.rows) {
      expect(row.law.length).toBeGreaterThan(0);
      expect(row.examples.length).toBeGreaterThan(0);
      for (const example of row.examples) expect(example.program).not.toBe(example.correct);
      for (const id of row.bundles) expect(knownDifferences(id)).toBeNull();
    }
  });

  it("links each named program to its row", () => {
    for (const id of ["us-ny/snap", "us-ca/snap", "us-co/snap"])
      expect(knownDifferencesHref(id)).toBe("/ops/known-differences/other-programs#row-1");
    expect(knownDifferencesHref("us-az/snap")).toBe("/ops/known-differences/us-az/snap");
    expect(knownDifferencesHref("us-tx/snap")).toBeNull();
  });

  it("shows the amounts, what to do instead and the fix, and stays out of search", () => {
    const { container } = render(<OpsOtherDifferencesPage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Other programs: where our rules and the law differ");
    const row = container.querySelector<HTMLElement>("#row-1")!;
    // Each link of a program page ends at a row of this page.
    for (const id of otherDifferences.rows.flatMap((other) => other.bundles))
      expect(container.querySelector(`#${knownDifferencesHref(id)!.split("#")[1]}`)).not.toBeNull();
    expect(container).toHaveTextContent("This list is not complete");
    expect(row).toHaveTextContent("Program $298");
    expect(row).toHaveTextContent("Correct $306");
    expect(row).toHaveTextContent("Do not use these programs for October 2026 or later.");
    expect(row).toHaveTextContent("No fix date yet");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

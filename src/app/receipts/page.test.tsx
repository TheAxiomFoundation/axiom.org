import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import ReceiptsPage, { metadata } from "./page";

describe("receipts evidence page", () => {
  it("renders the receipts headline and the package cross-link", () => {
    render(<ReceiptsPage />);

    expect(
      screen.getByRole("heading", { name: /we show our receipts/i })
    ).toBeInTheDocument();

    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/receipt");
  });

  it("links every receipt row to a public surface", () => {
    render(<ReceiptsPage />);

    for (const name of [
      "The receipt package",
      "Releases",
      "Encodings",
      "Validation",
      "Certification",
    ]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }

    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(
      "https://github.com/TheAxiomFoundation/axiom-rules-engine/releases"
    );
    expect(hrefs).toContain("https://github.com/TheAxiomFoundation/rulespec-us");
    expect(hrefs).toContain("https://github.com/TheAxiomFoundation/axiom-oracles");
    // The certification row links the live ledger itself, not a claim
    // about it (empty since issue: ledger bootstrap-empty).
    expect(hrefs).toContain("/api/axiom/certified");
    expect(screen.getByText(/That ledger is empty/)).toBeInTheDocument();
    expect(screen.queryByText(/certifies itself|grants it by hand|not granted/)).not.toBeInTheDocument();
    // Each ledger entry carries an evidence mode, computed or attested.
    // Neither means a person signed it, so the row must not say so.
    expect(screen.getByText(/records its evidence mode, computed or attested/)).toBeInTheDocument();
    expect(screen.queryByText(/human signature|human-signed|signed by a/i)).not.toBeInTheDocument();
  });
});

it("explains what readers can check in Axiom's records", () => {
  render(<ReceiptsPage />);
  const intro = "Here is how you can check Axiom's records yourself, and what each check covers.";
  expect(metadata.description).toBe(intro);
  expect(screen.getByText(intro)).toBeInTheDocument();
  expect(screen.getByText(/for publishers who sign and time-stamp their releases\. It checks offline whether the files that a policy covers in one Git commit still match those records\. We don't publish our own law texts and rule files that way yet\./)).toBeInTheDocument();
  expect(screen.getByText(/What an offline check of signed records can establish, and what it can't\. The paper was written for an earlier version of the package\./)).toBeInTheDocument();
  expect(screen.getByText(/nearly all modules carry companion tests/)).toBeInTheDocument();
});

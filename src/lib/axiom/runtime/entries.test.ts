import { describe, expect, it } from "vitest";
import { ENTRY_HELP, entryStop } from "./entries";

const LOSS = "taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception";

it("says how to count an entry, and nothing about our own files", () => {
  const sentences = Object.values(ENTRY_HELP).flatMap((fields) => Object.values(fields));
  expect(sentences).toHaveLength(6);
  for (const sentence of sentences) {
    expect(sentence).toMatch(/^[A-Z].*\.$/);
    expect(sentence).not.toMatch(/error|wrong|too (?:little|low|high|much)|Axiom/i);
  }
});

describe("net earnings above the year's base (26 USC 1401)", () => {
  const stop = (earnings: number, period?: string) => entryStop("us:statutes/26/1401", { self_employment_income: earnings }, period);
  it.each([
    ["2024-12", 168_600, "$168,600 for 2024"],
    ["2025-01", 176_100, "$176,100 for 2025"],
    ["2026-07", 184_500, "$184,500 for 2026"],
    // A run without a month is one of January 2026.
    [undefined, 184_500, "$184,500 for 2026"],
    // Before 2024 the base was lower. A later one isn't in the files yet.
    ["2019-01", 168_600, "$168,600 for 2019"],
    ["2027-01", 184_500, "$184,500 for 2027"],
  ])("%s", (period, base, named) => {
    expect(stop(base, period)).toBeNull();
    expect(stop(base + 0.01, period)).toBe(`Axiom can't calculate this tax yet when net earnings are above ${named}.`);
  });
});

describe("what the net investment income tax can't take in (26 USC 1411)", () => {
  const stop = (facts: Record<string, number>) => entryStop("us:statutes/26/1411#net_investment_income_tax", { adjusted_gross_income: 400_000, ...facts });
  it("names the entry", () => {
    expect(stop({})).toBeNull();
    expect(stop({ qualified_plan_distributions: 1 })).toBe("Axiom can't calculate this tax yet when there are payouts from a retirement plan.");
    expect(stop({ self_employment_income_subject_to_1401_b: 1 })).toBe("Axiom can't calculate this tax yet when there is self-employment income.");
  });

  it("takes a net loss up to what the law lets count", () => {
    expect(stop({ [LOSS]: -3_000 })).toBeNull();
    expect(stop({ [LOSS]: -3_001 })).toBe("Axiom can't calculate this tax yet when a net loss from selling investments is above $3,000.");
    expect(stop({ filing_status: 2, [LOSS]: -1_500 })).toBeNull();
    expect(stop({ filing_status: 2, [LOSS]: -1_501 })).toBe("Axiom can't calculate this tax yet when a net loss from selling investments is above $1,500.");
  });

  // Single, joint, separate, head of household, surviving spouse.
  it.each([[0, 200_000], [1, 250_000], [2, 125_000], [3, 200_000], [4, 250_000]])("leaves the $0 up to the threshold of status %i", (filing_status, threshold) => {
    const facts = { filing_status, qualified_plan_distributions: 40_000 };
    expect(stop({ ...facts, adjusted_gross_income: threshold })).toBeNull();
    expect(stop({ ...facts, adjusted_gross_income: threshold + 1 })).not.toBeNull();
    expect(stop({ ...facts, adjusted_gross_income: threshold, foreign_earned_income_excluded_from_gross_income: 1 })).not.toBeNull();
  });
});

it("stops no other file", () => {
  expect(entryStop("us:statutes/26/21", { self_employment_income: 1e9, adjusted_gross_income: 1e9, qualified_plan_distributions: 1 })).toBeNull();
});

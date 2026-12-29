import { describe, expect, it, vi } from "vitest";
import type { CalculateResult } from "./api";
import { ENTRY_HELP, entryRefusal } from "./entries";

type Facts = Record<string, number | boolean>;
type Outputs = CalculateResult["outputs"];
type Request = Parameters<typeof entryRefusal>[0];

/** Runs `rules` on the request, asks whether its amounts can be shown, and
 *  counts the runs that the question took. */
async function ask(rules: (facts: Facts) => Outputs, request: Request) {
  const calculate = vi.fn(async ({ facts }: Request) => ({ kind: "ok" as const, result: { outputs: rules(facts), trace: [] }, relationMembership: "convention" as const, allocatedInstances: null }));
  const why = await entryRefusal(request, { outputs: rules(request.facts), trace: [] }, calculate);
  return { why, again: calculate.mock.calls.length };
}
const number = (facts: Facts, name: string) => Number(facts[name] ?? 0);
const yet = (what: string, when: string) => `Axiom can't calculate this${what} yet when ${when}.`;

it("says how to count an entry, and nothing about our own files", () => {
  const sentences = Object.values(ENTRY_HELP).flatMap((fields) => Object.values(fields));
  expect(sentences).toHaveLength(6);
  for (const sentence of sentences) {
    expect(sentence).toMatch(/^[A-Z].*\.$/);
    expect(sentence).not.toMatch(/error|wrong|too (?:little|low|high|much)|Axiom/i);
  }
});

describe("net earnings above the year's base", () => {
  const INPUT = { "us:statutes/26/1401": "self_employment_income", "us:statutes/26/164/f": "net_earnings_from_self_employment" } as const;
  // Both files count the whole of the net earnings.
  const tax = (facts: Facts) => ({ self_employment_tax: 0.153 * number(facts, "self_employment_income") });
  const deduction = (facts: Facts) => {
    const counted = facts.individual_is_nonresident_alien ? 0 : number(facts, "net_earnings_from_self_employment");
    return { self_employment_income: counted, self_employment_tax_deduction: 0.0765 * counted, self_employment_tax_deduction_attributable_to_nonemployee_trade_or_business: 0.0765 * counted };
  };
  it.each([
    ["2024-12", 168_600, "$168,600"],
    ["2025-01", 176_100, "$176,100"],
    ["2026-07", 184_500, "$184,500"],
    // A run without a month is one of January 2026.
    [undefined, 184_500, "$184,500"],
    // Before 2024 the base was lower. A later one isn't in the files yet.
    ["2019-01", 168_600, "$168,600"],
    ["2027-01", 184_500, "$184,500"],
  ])("%s: %d", async (period, base, named) => {
    for (const [root, rules, what] of [["us:statutes/26/1401", tax, " tax"], ["us:statutes/26/164/f", deduction, " deduction"]] as const) {
      const at = (earnings: number) => ask(rules, { root, period, facts: { [INPUT[root]]: earnings } });
      expect(await at(base)).toEqual({ why: null, again: 0 });
      expect(await at(base + 1)).toEqual({ why: yet(what, `net earnings${what === " tax" ? "" : " and wages together"} are above ${named}`), again: 1 });
    }
  });

  it("counts wages first where the file asks for them", async () => {
    const with150 = (earnings: number) => ask(deduction, { root: "us:statutes/26/164/f", facts: { net_earnings_from_self_employment: earnings, wages_paid_to_individual_during_taxable_year_for_section_1401_a: 150_000 } });
    expect(await with150(34_500)).toEqual({ why: null, again: 0 });
    expect(await with150(100_000)).toEqual({ why: yet(" deduction", "net earnings and wages together are above $184,500"), again: 1 });
    // With wages above the base, none of the net earnings are left under it.
    const facts = { net_earnings_from_self_employment: 1, wages_paid_to_individual_during_taxable_year_for_section_1401_a: 200_000 };
    expect((await ask(deduction, { root: "us:statutes/26/164/f", facts })).why).not.toBeNull();
  });

  it("shows the right $0 of somebody whom the tax doesn't cover, though an earlier step changes", async () => {
    const facts = { net_earnings_from_self_employment: 200_000, individual_is_nonresident_alien: true };
    expect(await ask(deduction, { root: "us:statutes/26/164/f", facts })).toEqual({ why: null, again: 1 });
  });
});

describe("26 USC 1411", () => {
  const LOSS = "taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception";
  // As the file has it: payouts and self-employment income come off, and the whole loss.
  const tax = (facts: Facts) => {
    const status = number(facts, "filing_status");
    const income = Math.max(0, number(facts, "taxable_interest_income") + number(facts, "dividend_income") + number(facts, LOSS) - number(facts, "qualified_plan_distributions") - number(facts, "self_employment_income_subject_to_1401_b"));
    const excess = Math.max(0, number(facts, "adjusted_gross_income") - (status === 1 || status === 4 ? 250_000 : status === 2 ? 125_000 : 200_000));
    return { net_investment_income: income, net_investment_income_tax: Math.round(0.038 * Math.min(income, excess)) };
  };
  const run = (facts: Facts) => ask(tax, { root: "us:statutes/26/1411", facts });
  const plan = yet(" tax", "there are payouts from a retirement plan"), work = yet(" tax", "there is self-employment income");
  const loss = (most: string) => yet(" tax", `a net loss from selling investments is above ${most}`);
  it.each([
    ["payouts that take the tax from $1,140 to $0", { adjusted_gross_income: 230_000, dividend_income: 30_000, qualified_plan_distributions: 40_000 }, plan, 1],
    ["the same payouts at the threshold, where $0 is right", { adjusted_gross_income: 200_000, dividend_income: 30_000, qualified_plan_distributions: 40_000 }, null, 1],
    ["self-employment income", { adjusted_gross_income: 240_000, dividend_income: 30_000, self_employment_income_subject_to_1401_b: 200_000 }, work, 1],
    ["a loss of a business, which the file would add", { adjusted_gross_income: 240_000, dividend_income: 30_000, self_employment_income_subject_to_1401_b: -5_000 }, work, 1],
    ["a loss that takes the tax from $76 to $0", { adjusted_gross_income: 302_000, taxable_interest_income: 5_000, [LOSS]: -30_000 }, loss("$3,000"), 1],
    ["the same loss on a separate return", { filing_status: 2, adjusted_gross_income: 302_000, taxable_interest_income: 5_000, [LOSS]: -30_000 }, loss("$1,500"), 1],
    ["a loss that leaves $0 either way", { adjusted_gross_income: 299_000, taxable_interest_income: 2_000, [LOSS]: -30_000 }, null, 1],
    ["a loss that the law lets count", { adjusted_gross_income: 302_000, taxable_interest_income: 5_000, [LOSS]: -3_000 }, null, 0],
    ["two entries, each of which hides the other", { adjusted_gross_income: 302_000, dividend_income: 30_000, qualified_plan_distributions: 40_000, [LOSS]: -30_000 }, plan, 1],
    ["neither entry", { adjusted_gross_income: 302_000, dividend_income: 30_000, qualified_plan_distributions: 0 }, null, 0],
  ])("%s", async (_, facts, why, again) => {
    expect(await run(facts)).toEqual({ why, again });
  });

  it("gives no amount for a single step that changes, or when the second run doesn't answer", async () => {
    const facts = { adjusted_gross_income: 200_000, dividend_income: 30_000, qualified_plan_distributions: 40_000 }, root = "us:statutes/26/1411";
    expect((await ask((entered) => ({ net_investment_income: tax(entered).net_investment_income }), { root, facts })).why).toBe(plan);
    expect(await entryRefusal({ root, facts }, { outputs: tax(facts) }, async () => ({ kind: "failed" }))).toBe(plan);
  });
});

describe("Belgian income tax", () => {
  const P = "belgium_pit_article_134_", COUNT = `${P}child_credit_equivalent_count_without_article_132bis`, INTEREST = "belgium_regulated_savings_deposit_gross_interest";
  const children = "Axiom can't calculate this for someone with children yet.", savings = yet("", "savings interest is above 1,020 euros");
  const free = "be:statutes/income_tax/individual/tax_free_amount_tax", final = "be:statutes/income_tax/individual/final_tax";
  // Every rule that contains the credit, in the three files that hold it.
  it.each([
    ...["child_tax_credit_cap", "joint_child_tax_credit_cap", "refundable_child_tax_credit", "net_federal_tax_after_refundable_child_credit",
      "joint_spouse_a_refundable_child_credit_after_joint_cap", "joint_spouse_b_refundable_child_credit_after_joint_cap"].map((name) => P + name),
    ...["", "article_6_"].flatMap((file) => ["federal_and_local_tax_before_withholding", "net_tax_due_after_withholding_and_prepayments"].map((name) => `belgium_pit_${file}${name}`)),
    ...["refundable_child_tax_credit", "net_federal_tax_after_refundable_child_credit", "local_additional_tax_base", "local_additional_tax"].map((name) => `belgium_pit_article_6_${name}`),
  ])("shows no %s for a parent, not even a zero", async (name) => {
    const rules = () => ({ [name]: 0 });
    expect(await ask(rules, { root: free, facts: { [COUNT]: 1 } })).toEqual({ why: children, again: 0 });
    expect(await ask(rules, { root: free, facts: { [COUNT]: 0 } })).toEqual({ why: null, again: 0 });
  });

  it("counts every entry that names a child, for each person", async () => {
    const rules = () => ({ [`${P}refundable_child_tax_credit`]: 0 });
    for (const name of ["child_credit_equivalent_count_with_article_132bis", "joint_child_credit_equivalent_count_with_article_132bis", "joint_child_credit_equivalent_count_without_article_132bis", "spouse_a_uncapped_refundable_child_credit", "spouse_b_uncapped_refundable_child_credit"])
      expect((await ask(rules, { root: final, facts: { [P + name]: 0.5 } })).why).toBe(children);
    expect((await ask(rules, { root: final, facts: {}, people: { person_2: { [COUNT]: 1 } } })).why).toBe(children);
  });

  it.each([`${P}tax_on_tax_free_amount`, "belgium_pit_article_6_tax_after_tax_free_amount_reduction", "belgium_pit_total_withholding_and_prepayments"])("leaves a parent %s, which doesn't hold the credit", async (name) => {
    expect(await ask(() => ({ [name]: 100 }), { root: final, facts: { [COUNT]: 2 } })).toEqual({ why: null, again: 0 });
  });

  it.each([[1_020, null, 0], [1_021, savings, 1], [2_000, savings, 1]])("savings interest of %d euros", async (interest, why, again) => {
    const rules = (facts: Facts) => ({ belgium_regulated_savings_deposit_movable_withholding: 0.15 * Math.max(0, number(facts, INTEREST) - 1_050) });
    for (const root of ["be:statutes/income_tax/movable_withholding/rates", final]) expect(await ask(rules, { root, facts: { [INTEREST]: interest } })).toEqual({ why, again });
    // The tax on other movable income doesn't rest on it.
    expect((await ask(() => ({ belgium_general_movable_income_withholding: 30 }), { root: final, facts: { [INTEREST]: interest } })).why).toBeNull();
  });

  it("compares the value of each person", async () => {
    const root = "be:statutes/income_tax/movable_withholding/rates", people = { person_2: { [INTEREST]: 2_000 } };
    const trace = (interest: number) => [{ variable: "belgium_regulated_savings_deposit_taxable_interest", value: 0, instances: [{ value: 0 }, { value: interest - 1_050 }] }] as unknown as CalculateResult["trace"];
    const calculate = vi.fn(async (request: Request) => ({ kind: "ok" as const, result: { outputs: {}, trace: trace(Number(request.people!.person_2![INTEREST])) }, relationMembership: "convention" as const, allocatedInstances: null }));
    expect(await entryRefusal({ root, facts: {}, people }, { outputs: {}, trace: trace(2_000) }, calculate)).toBe(savings);
    expect(calculate).toHaveBeenCalledWith({ root, facts: {}, people: { person_2: { [INTEREST]: 2_030 } } });
  });
});

it("asks nothing about another file", async () => {
  const facts = { self_employment_income: 1e9, net_earnings_from_self_employment: 1e9, qualified_plan_distributions: 1 };
  expect(await ask((entered) => ({ credit: number(entered, "qualified_plan_distributions") }), { root: "us:statutes/26/21", facts })).toEqual({ why: null, again: 0 });
});

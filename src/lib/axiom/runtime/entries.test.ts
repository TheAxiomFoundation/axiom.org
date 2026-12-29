import { describe, expect, it } from "vitest";
import { ENTRY_HELP, entryRefusal, resultRefusal, UNCHECKED } from "./entries";

type Facts = Record<string, number | boolean>;
type Request = Parameters<typeof resultRefusal>[0];
type Rules = (facts: Facts) => Record<string, number>;

/** Asks for these results, all of the rules' if none is named. As the runtime
 *  does, the answer lists exactly what was asked for, as outputs and as steps. */
function ask(rules: Rules, request: Request, names?: string[]) {
  const all = rules(request.facts);
  const outputs = Object.fromEntries((names ?? Object.keys(all)).map((name) => [name, all[name]!]));
  const trace = Object.entries(outputs).map(([variable, value]) => ({ rule_id: variable, variable, value, sources: [] }));
  return resultRefusal(request, { outputs, trace });
}
const number = (facts: Facts, name: string) => Number(facts[name] ?? 0);

it("says how to count an entry, and nothing about our own files", () => {
  const sentences = Object.values(ENTRY_HELP).flatMap((fields) => Object.values(fields));
  expect(sentences).toHaveLength(9);
  for (const sentence of sentences) {
    expect(sentence).toMatch(/^[A-Z].*\.$/);
    expect(sentence).not.toMatch(/error|wrong|too (?:little|low|high|much)|Axiom/i);
  }
});

describe("26 USC 1401", () => {
  const root = "us:statutes/26/1401", ABROAD = "self_employment_income_amount_subject_exclusively_to_foreign_social_security_laws_under_agreement";
  const above = (base: string) => `Axiom can't calculate this tax yet when net earnings are above ${base}.`;
  // The file taxes the whole of the net earnings.
  const rules: Rules = (facts) => {
    const taxed = number(facts, "self_employment_income") - number(facts, ABROAD);
    const oasdi = 0.124 * taxed, hospital = 0.029 * taxed, more = 0.009 * Math.max(0, taxed - 200_000);
    return { self_employment_oasdi_tax: oasdi, self_employment_hospital_insurance_tax: hospital, additional_medicare_self_employment_tax: more, self_employment_tax: oasdi + hospital + more };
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
  ])("%s: up to %d", (period, base, named) => {
    const at = (income: number) => ask(rules, { root, period, facts: { self_employment_income: income } });
    expect([at(base), at(base + 1)]).toEqual([null, above(named)]);
  });

  it("shows $27,540 for $200,000, of which $20,000 fall under another country's system", () => {
    const facts = { self_employment_income: 200_000, [ABROAD]: 20_000 };
    expect(rules(facts).self_employment_tax).toBeCloseTo(27_540);
    expect(ask(rules, { root, facts })).toBeNull();
  });

  it("shows the Medicare step by itself, $5,800 for $200,000, and not the step above the limit", () => {
    const facts = { self_employment_income: 200_000 };
    expect(rules(facts).self_employment_hospital_insurance_tax).toBeCloseTo(5_800);
    expect(ask(rules, { root, facts }, ["self_employment_hospital_insurance_tax"])).toBeNull();
    for (const step of ["self_employment_oasdi_tax", "self_employment_hospital_insurance_tax"]) expect(ask(rules, { root, facts }, ["self_employment_oasdi_tax", step])).toBe(above("$184,500"));
  });

  it("shows no tax whose step is missing, and blames no entry for it", () => {
    for (const income of [100_000, 200_000]) expect(ask(rules, { root, facts: { self_employment_income: income } }, ["self_employment_tax"])).toBe(UNCHECKED);
    const facts = { self_employment_income: 100_000 };
    expect(resultRefusal({ root, facts }, { outputs: { self_employment_tax: 15_300 } })).toBe(UNCHECKED);
    expect(resultRefusal({ root, facts }, { outputs: { self_employment_tax: 15_300, self_employment_oasdi_tax: null } })).toBe(UNCHECKED);
    expect(UNCHECKED).toMatch(/Try again/);
  });
});

describe("26 USC 1411", () => {
  const NET_GAIN = "taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception", root = "us:statutes/26/1411";
  const { qualified_plan_distributions: payouts, self_employment_income_subject_to_1401_b: work, [NET_GAIN]: losses } = ENTRY_HELP[root]!;
  it.each<[string, Facts, string | null]>([
    ["payouts that are no annuity income", { adjusted_gross_income: 230_000, dividend_income: 30_000, qualified_plan_distributions: 40_000 }, payouts!],
    // Tax of $190 on the dividends of $5,000.
    ["an annuity of $30,000 in both entries", { adjusted_gross_income: 240_000, dividend_income: 5_000, annuity_income: 30_000, qualified_plan_distributions: 30_000 }, null],
    ["a dollar more than the annuity", { annuity_income: 30_000, qualified_plan_distributions: 30_001 }, payouts!],
    ["self-employment income that is no business income", { dividend_income: 30_000, self_employment_income_subject_to_1401_b: 200_000 }, work!],
    ["self-employment income out of all three kinds", {
      passive_activity_business_income: 10_000, financial_trading_business_income: 20_000, investment_of_working_capital_income: 5_000, self_employment_income_subject_to_1401_b: 35_000
    }, null],
    ["a loss that is no business income", { dividend_income: 30_000, self_employment_income_subject_to_1401_b: -5_000 }, work!],
    ["a loss from one business beside another's gain", { passive_activity_business_income: 20_000, financial_trading_business_income: -10_000, self_employment_income_subject_to_1401_b: -10_000 }, null],
    ["a loss of $3,000", { [NET_GAIN]: -3_000 }, null],
    ["a loss of $3,001", { [NET_GAIN]: -3_001 }, losses!],
    ["a loss of $1,500 on a separate return", { filing_status: 2, [NET_GAIN]: -1_500 }, null],
    ["a loss of $1,501 on a separate return", { filing_status: 2, [NET_GAIN]: -1_501 }, losses!],
    // A stock loss counts with $3,000 beside a gain of $20,000 from a rental.
    ["a gain after losses", { [NET_GAIN]: 17_000 }, null],
    ["two entries at once", { qualified_plan_distributions: 40_000, [NET_GAIN]: -30_000 }, `${payouts} ${losses}`],
    ["none of them", { adjusted_gross_income: 302_000, dividend_income: 30_000 }, null],
  ])("%s", (_, facts, why) => {
    expect(entryRefusal({ root, facts })).toBe(why);
    expect(entryRefusal({ root: "us:statutes/26/21", facts })).toBeNull();
  });
});

describe("Belgian income tax", () => {
  const P = "belgium_pit_article_134_", INTEREST = "belgium_regulated_savings_deposit_gross_interest";
  const children = "Axiom can't calculate this for someone with children yet. If there are none, enter 0 for each number of children.", savings = "Axiom can't calculate this yet when savings interest is above 1,020 euros.";
  const free = "be:statutes/income_tax/individual/tax_free_amount_tax", final = "be:statutes/income_tax/individual/final_tax", rates = "be:statutes/income_tax/movable_withholding/rates";
  const only = (name: string, value = 0): Rules => () => ({ [name]: value });
  const DUE = "belgium_pit_net_tax_due_after_withholding_and_prepayments";

  // Every rule that contains the cap per child, with the counts it reads.
  const counts = (joint = "") => ["with", "without"].map((shared) => `${P}${joint}child_credit_equivalent_count_${shared}_article_132bis`);
  it.each([
    ...["child_tax_credit_cap", "refundable_child_tax_credit", "net_federal_tax_after_refundable_child_credit"].map((name) => [P + name, ""]),
    ["belgium_pit_federal_and_local_tax_before_withholding", ""], [DUE, ""],
    ...["child_tax_credit_cap", "spouse_a_refundable_child_credit_after_joint_cap", "spouse_b_refundable_child_credit_after_joint_cap"].map((name) => [`${P}joint_${name}`, "joint_"]),
  ])("shows %s only where each number of children is 0", (name, joint) => {
    const [half, whole] = counts(joint) as [string, string], none = { [half]: 0, [whole]: 0 };
    for (const root of [free, final]) {
      expect(ask(only(name!), { root, facts: none })).toBeNull();
      // The file counts a blank as one child.
      for (const facts of [{}, { [half]: 0 }, { [whole]: 0 }, { ...none, [half]: 0.5 }, { ...none, [whole]: 1 }]) expect(ask(only(name!), { root, facts })).toBe(children);
      // A step says as much as an output.
      expect(resultRefusal({ root, facts: {} }, { outputs: {}, trace: [{ variable: name!, value: 0 }] })).toBe(children);
    }
    // Another person has a number of their own, but none of the couple's.
    expect(ask(only(name!), { root: final, facts: none, people: { person_2: {} } })).toBe(joint ? null : children);
    expect(ask(only(name!), { root: final, facts: none, people: { person_2: none } })).toBeNull();
  });

  it.each([`${P}tax_on_tax_free_amount`, `${P}joint_total_uncapped_refundable_child_credit`, "belgium_pit_total_withholding_and_prepayments"])("leaves a parent %s, which doesn't contain the cap", (name) => {
    expect(ask(only(name, 100), { root: final, facts: { [counts()[1]!]: 2 } })).toBeNull();
  });

  it.each([
    "belgium_regulated_savings_deposit_taxable_interest", "belgium_regulated_savings_deposit_movable_withholding",
    "belgium_pit_total_withholding_and_prepayments", DUE,
  ])("shows %s up to an interest of 1,020 euros", (name) => {
    const none = Object.fromEntries(counts().map((count) => [count, 0]));
    for (const root of [rates, final]) for (const [interest, why] of [[1_020, null], [1_021, savings], [2_000, savings]] as const) {
      expect(ask(only(name), { root, facts: { ...none, [INTEREST]: interest } })).toBe(why);
      expect(ask(only(name), { root, facts: none, people: { person_2: { ...none, [INTEREST]: interest } } })).toBe(why);
    }
  });

  it("leaves the tax on other movable income", () => {
    expect(ask(only("belgium_general_movable_income_withholding", 30), { root: final, facts: { [INTEREST]: 2_000 } })).toBeNull();
  });

  it.each([[`${P}child_tax_credit_cap_per_child`, 570, free], ["belgium_regulated_savings_deposit_interest_exemption_amount", 1_050, rates]])("never shows %s by itself", (name, value, root) => {
    expect(ask(only(name, value), { root, facts: {} })).toBe("Axiom can't show this amount yet.");
    expect(ask(() => ({ [name]: value, belgium_general_movable_income_withholding: 30 }), { root, facts: {} })).toBeNull();
  });
});

it("asks nothing about another file", () => {
  const facts = { self_employment_income: 1e9, qualified_plan_distributions: 1 };
  expect(ask(() => ({ self_employment_oasdi_tax: 1e9 }), { root: "us:statutes/26/21", facts })).toBeNull();
});

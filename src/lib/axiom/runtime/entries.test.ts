import { describe, expect, it } from "vitest";
import { ENTRY_HELP, entryHelp, resultRefusal, withoutHeldAmounts } from "./entries";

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
  expect(sentences).toHaveLength(16);
  for (const sentence of sentences) {
    expect(sentence).toMatch(/^[A-Z].*\.$/);
    expect(sentence).not.toMatch(/error|wrong|too (?:little|low|high|much)|Axiom/i);
  }
});

it("gives the Colorado and Georgia care instructions under the exact input names", () => {
  const colorado = "us-co:regulations/10-ccr-2506-1/4.407.4";
  expect(entryHelp(colorado, "dependent_care_expenses_paid")).toBe(
    "Enter what the household is billed or has to pay for the month, even if it hasn't paid yet, for the care of a child or a dependent with a disability by somebody outside the household. Multiply a weekly bill by 4.3 and a bill for every two weeks by 2.15. Add the cost of getting to and from the care, with mileage at the IRS business rate, and only those activity or other fees that the care requires. Attendant care for a member who is 60 or older, or gets SSI or Social Security disability payments, counts as a medical cost instead.",
  );
  expect(entryHelp(colorado, "dependent_care_reimbursed_or_paid_by_other_program")).toBe(
    "Enter what anybody outside the household pays or pays back of the amount above, such as a government child care program, the JOBS program, Transitional Child Care or insurance. If the amount above already leaves those payments out, or there are none, enter 0.",
  );
  expect(entryHelp("us-ga:policies/dfcs/snap/3615", "monthly_dependent_care_costs_paid_under_title_iv_of_social_security_act")).toBe(
    "Enter what CAPS, Transitional Child Care or another program under Title IV of the Social Security Act pays of the amount above. If the amount above already leaves those payments out, or there are none, enter 0. Leave out of the amount above what anybody else pays or pays back.",
  );
  expect(entryHelp(colorado, "constructor")).toBeUndefined();
});

it("says under Colorado's child support questions what counts and what has to be shown", () => {
  const file = "us-co:regulations/10-ccr-2506-1/4.407.5";
  expect(entryHelp(file, "child_support_payment_verified")).toContain("A court or administrative order or an enforceable separation agreement");
  expect(entryHelp(file, "child_support_payment_history_months")).toContain("From 3 months on, the average that you enter counts");
  for (const name of ["average_monthly_child_support_paid", "estimated_monthly_child_support_paid"]) {
    const sentence = entryHelp(file, name);
    expect(sentence).toContain("Count only legally required child support");
    expect(sentence).toContain("outside the household");
    expect(sentence).toContain("Leave out alimony");
  }
  expect(entryHelp(file, "average_monthly_child_support_paid")).toContain("adjusted for any expected change");
  expect(entryHelp(file, "estimated_monthly_child_support_paid")).toContain("expects to pay per month");
});

describe("26 USC 1401", () => {
  const root = "us:statutes/26/1401", ABROAD = "self_employment_income_amount_subject_exclusively_to_foreign_social_security_laws_under_agreement";
  const above = (base: string) => `Axiom can't calculate this tax yet when net earnings are above ${base}.`;
  const YES = { international_social_security_agreement_under_section_233_in_effect: true, self_employment_income_is_subject_exclusively_to_foreign_social_security_laws_under_agreement: true };
  // The file taxes the whole of the net earnings, less those abroad.
  const rules: Rules = (facts) => {
    const earned = number(facts, "self_employment_income");
    const taxed = Object.keys(YES).every((name) => facts[name]) ? earned - Math.min(earned, number(facts, ABROAD)) : earned;
    const oasdi = 0.124 * taxed, hospital = 0.029 * taxed, more = 0.009 * Math.max(0, taxed - 200_000);
    return { self_employment_oasdi_tax: oasdi, self_employment_hospital_insurance_tax: hospital, additional_medicare_self_employment_tax: more, self_employment_tax: oasdi + hospital + more };
  };
  it.each([
    ["2013-10", 113_700, "$113,700"],
    ["2014-03", 117_000, "$117,000"],
    ["2015-08", 118_500, "$118,500"],
    ["2016-01", 118_500, "$118,500"],
    ["2017-06", 127_200, "$127,200"],
    ["2018-11", 128_400, "$128,400"],
    ["2019-04", 132_900, "$132,900"],
    ["2020-09", 137_700, "$137,700"],
    ["2021-02", 142_800, "$142,800"],
    ["2022-07", 147_000, "$147,000"],
    ["2023-12", 160_200, "$160,200"],
    ["2024-05", 168_600, "$168,600"],
    ["2025-10", 176_100, "$176,100"],
    ["2026-03", 184_500, "$184,500"],
    ["2027-08", 192_300, "$192,300"],
    // A run without a month is one of January 2026.
    [undefined, 184_500, "$184,500"],
    // The first and the last year here stand for those before and after.
    ["2012-01", 113_700, "$113,700"],
    ["2028-01", 192_300, "$192,300"],
  ])("%s: up to %d", (period, base, named) => {
    for (const names of [undefined, ["self_employment_tax"]]) {
      const at = (income: number) => ask(rules, { root, period, facts: { self_employment_income: income } }, names);
      expect([at(base), at(base + 1)]).toEqual([null, above(named)]);
    }
  });

  it("shows the tax on what doesn't fall under another country's system, the total alone too", () => {
    for (const [abroad, tax] of [[20_000, 27_540], [200_000, 0], [250_000, 0]] as const) {
      const facts = { ...YES, self_employment_income: 200_000, [ABROAD]: abroad };
      expect(rules(facts).self_employment_tax).toBeCloseTo(tax);
      for (const names of [undefined, ["self_employment_tax"]]) {
        expect(ask(rules, { root, facts }, names)).toBeNull();
        // One yes isn't enough: the file taxes all of it.
        for (const name of Object.keys(YES)) expect(ask(rules, { root, facts: { ...facts, [name]: false } }, names)).toBe(above("$184,500"));
      }
    }
    expect(ask(rules, { root, facts: { ...YES, self_employment_income: 200_000, [ABROAD]: 15_499 } }, ["self_employment_tax"])).toBe(above("$184,500"));
  });

  it("goes by the base of the year: $150,000 in 2019, $190,000 in 2027", () => {
    const total = (income: number, period: string) => ask(rules, { root, period, facts: { self_employment_income: income } }, ["self_employment_tax"]);
    // By law $20,829.60 in 2019, where the file gives $22,950.
    expect(total(150_000, "2019-01")).toBe(above("$132,900"));
    expect(rules({ self_employment_income: 190_000 }).self_employment_tax).toBeCloseTo(29_070);
    expect([total(190_000, "2027-01"), total(190_000, "2026-12")]).toEqual([null, above("$184,500")]);
  });

  it("shows the Medicare step by itself, $5,800 for $200,000, and not the step above the limit", () => {
    const facts = { self_employment_income: 200_000 };
    expect(rules(facts).self_employment_hospital_insurance_tax).toBeCloseTo(5_800);
    expect(ask(rules, { root, facts }, ["self_employment_hospital_insurance_tax"])).toBeNull();
    for (const step of ["self_employment_oasdi_tax", "self_employment_hospital_insurance_tax"]) expect(ask(rules, { root, facts }, ["self_employment_oasdi_tax", step])).toBe(above("$184,500"));
  });

  it("goes by the net earnings where the total comes without its step", () => {
    const total = (income: number, period?: string) => ask(rules, { root, period, facts: { self_employment_income: income } }, ["self_employment_tax"]);
    // A profit of $20,000: a tax of $2,825.91.
    expect(rules({ self_employment_income: 18_470 }).self_employment_tax).toBeCloseTo(2_825.91);
    expect([total(18_470), total(184_500), total(184_500.01), total(180_000, "2025-01")]).toEqual([null, null, above("$184,500"), above("$176,100")]);
    expect(resultRefusal({ root, facts: { self_employment_income: 200_000 } }, { outputs: { self_employment_tax: 30_600, self_employment_oasdi_tax: null } })).toBe(above("$184,500"));
    expect(resultRefusal({ root, facts: {} }, { outputs: { self_employment_tax: 0 } })).toBeNull();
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
    ...["refundable_child_tax_credit", "net_federal_tax_after_refundable_child_credit", "local_additional_tax_base", "local_additional_tax", "federal_and_local_tax_before_withholding", "net_tax_due_after_withholding_and_prepayments"]
      .map((name) => [`belgium_pit_article_6_${name}`, ""]),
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
    "belgium_pit_article_6_total_withholding_and_prepayments", "belgium_pit_article_6_net_tax_due_after_withholding_and_prepayments",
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

  it.each([[`${P}child_tax_credit_cap_per_child`, 570, free], ["belgium_regulated_savings_deposit_interest_exemption_amount", 1_050, rates]])("never gives %s, and leaves the rest of the answer", (name, value, root) => {
    expect(ask(only(name, value), { root, facts: {} })).toBe("Axiom can't show this amount yet.");
    const step = (variable: string, amount: number) => ({ rule_id: variable, variable, value: amount, sources: [] }), other = "belgium_general_movable_income_withholding";
    for (const asked of [name, `${root}#${name}`]) {
      const answer = { outputs: { [asked]: value, [other]: 30 }, trace: [step(asked, value), step(other, 30)] };
      expect(resultRefusal({ root, facts: {} }, answer)).toBeNull();
      expect(withoutHeldAmounts(answer)).toEqual({ outputs: { [other]: 30 }, trace: [step(other, 30)] });
      expect(withoutHeldAmounts({ outputs: answer.outputs })).toEqual({ outputs: { [other]: 30 } });
    }
  });
});

it("asks nothing about another file", () => {
  const facts = { self_employment_income: 1e9, qualified_plan_distributions: 1 };
  expect(ask(() => ({ self_employment_oasdi_tax: 1e9 }), { root: "us:statutes/26/21", facts })).toBeNull();
});

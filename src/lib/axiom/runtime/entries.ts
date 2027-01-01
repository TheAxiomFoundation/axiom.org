import type { runCalculateRoot } from "./api";
import type { contradictsItself } from "./withheld";

const EARNINGS_IN_CARE_MONTHS =
  "On a joint return: for each month in which this person was a full-time student (in at least five months of the year) or couldn't care for themselves (with a shared home for more than half the year), use at least $250, or $500 if there are two or more qualifying people in the year, even if only one of them needed care. Only one of you can use this for the same month.";

/** How to count an entry where the law says it, by file and input. The Run
 *  form shows the sentence under the question. */
export const ENTRY_HELP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "us:statutes/26/21": {
    taxpayer_earned_income_for_cdcc: EARNINGS_IN_CARE_MONTHS,
    spouse_earned_income_for_cdcc: EARNINGS_IN_CARE_MONTHS,
    age: "If a child turned 13 after January 1 and can care for themselves, enter 12 and count only this child's care before the birthday. The age doesn't matter for somebody who can't care for themselves.",
    paid_to_disallowed_related_individual:
      "Answer for the payments that you included. Leave payments to such relatives out of the amount, then answer no.",
  },
  "us:statutes/26/1401": {
    self_employment_income: "Usually 92.35% of your profit, or 0 if that comes to less than $400.",
  },
  "us:statutes/26/1411": {
    qualified_plan_distributions: "Enter payouts from a retirement plan only if you also entered them here as investment income, for example under annuities or dividends. Otherwise enter 0.",
    taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception:
      "If your capital losses are larger than your capital gains, count at most $3,000 of the difference, or $1,500 on a separate return.",
  },
  "us:policies/irs/rev-proc-2025-32/standard-deduction": {
    additional_standard_deduction_entitlement_count_under_subsection_f:
      "Count 1 if you're 65 or older and 1 if you're blind, both at the end of the year. Count the same for your spouse on a joint return, or on a separate one if your spouse has no gross income and isn't anybody's dependent; for a spouse who died during the year, go by the day of death. Otherwise enter 0.",
  },
  "us:statutes/26/3101/a": {
    wages:
      "Count wages from each employer only up to the year's limit, $184,500 in 2026. If the business got a new owner, what the old one paid may count toward the same limit. Leave out pay that's only under another country's social security system because of an agreement with the US.",
  },
  "us-co:regulations/10-ccr-2506-1/4.407.4": {
    dependent_care_expenses_paid:
      "Enter what the household is billed or has to pay for the month, even if it hasn't paid yet, for the care of a child or a dependent with a disability by somebody outside the household. Multiply a weekly bill by 4.3 and a bill for every two weeks by 2.15. Add the cost of getting to and from the care, with mileage at the IRS business rate, and only those activity or other fees that the care requires. Attendant care for a member who is 60 or older, or gets SSI or Social Security disability payments, counts as a medical cost instead.",
    dependent_care_reimbursed_or_paid_by_other_program:
      "Enter what anybody outside the household pays or pays back of the amount above, such as a government child care program, the JOBS program, Transitional Child Care or insurance. If the amount above already leaves those payments out, or there are none, enter 0.",
  },
  "us-co:regulations/10-ccr-2506-1/4.407.5": {
    child_support_payment_verified:
      "Answer yes if the household has shown the SNAP office, or can show it, proof of what it's legally required to pay, of the child support it paid most recently and of any change in what it has to pay. A court or administrative order or an enforceable separation agreement shows what's required; canceled checks or wage withholding statements show what was paid.",
    child_support_payment_history_months:
      "Enter for how many months the household has paid child support. From 3 months on, the average that you enter counts; before that, the estimate.",
    average_monthly_child_support_paid:
      "Enter the monthly average of the child support that the household has paid, adjusted for any expected change in what it's legally required to pay. If regular support has ended, enter only what the household still pays per month toward past-due support. Count only legally required child support paid to or for somebody outside the household. Include payments toward past-due support, and payments under the order to others, such as a landlord or a health insurer. Leave out alimony and voluntary extra payments.",
    estimated_monthly_child_support_paid:
      "Enter how much child support the household expects to pay per month. Count only legally required child support paid to or for somebody outside the household. Include payments toward past-due support, and payments under the order to others, such as a landlord or a health insurer. Leave out alimony and voluntary extra payments.",
  },
  "us-ga:policies/dfcs/snap/3615": {
    monthly_dependent_care_costs_paid_under_title_iv_of_social_security_act:
      "Enter what CAPS, Transitional Child Care or another program under Title IV of the Social Security Act pays of the amount above. If the amount above already leaves those payments out, or there are none, enter 0. Leave out of the amount above what anybody else pays or pays back.",
  },
};

export function entryHelp(file: string, name: string): string | undefined {
  const fields = ENTRY_HELP[file];
  return fields && Object.hasOwn(fields, name) ? fields[name] : undefined;
}

type Request = Parameters<typeof runCalculateRoot>[0];
type Answer = Parameters<typeof contradictsItself>[1];
const fileOf = ({ root }: Request) => root.split("#")[0]!;

/** The Social Security contribution and benefit base of each year. It never
 *  falls. Sources: Schedule SE (Form 1040) of 2013 to 2025; rulespec-us,
 *  us/policies/ssa/contribution-and-benefit-base/2026; 91 FR 67380 for 2027. */
const WAGE_BASE: Readonly<Record<number, number>> = {
  2013: 113_700, 2014: 117_000, 2015: 118_500, 2016: 118_500, 2017: 127_200,
  2018: 128_400, 2019: 132_900, 2020: 137_700, 2021: 142_800, 2022: 147_000,
  2023: 160_200, 2024: 168_600, 2025: 176_100, 2026: 184_500, 2027: 192_300,
};

/** Two amounts of the Belgian files that aren't the law's: the credit per child
 *  and the savings interest that stays free of tax. No answer gives them. */
const BELGIAN_AMOUNTS = ["belgium_pit_article_134_child_tax_credit_cap_per_child", "belgium_regulated_savings_deposit_interest_exemption_amount"];

const NO_CHILDREN = { above: 0, blank: 1, why: "Axiom can't calculate this for someone with children yet. If there are none, enter 0 for each number of children." };
/** Every result that contains one of the two, and the entries with which it
 *  counts: those `above` a number, where a blank stands for `blank`. A script
 *  made the lists on December 29, 2026: it followed both amounts through the
 *  formulas of all 116 Belgian files, from rule to rule, to the end. */
const BELGIAN: ReadonlyArray<{ results: readonly string[]; entries: readonly string[]; above: number; blank: number; why: string }> = [
  {
    ...NO_CHILDREN,
    entries: ["belgium_pit_article_134_child_credit_equivalent_count_with_article_132bis", "belgium_pit_article_134_child_credit_equivalent_count_without_article_132bis"],
    results: [
      "belgium_pit_article_134_child_tax_credit_cap",
      "belgium_pit_article_134_refundable_child_tax_credit",
      "belgium_pit_article_6_refundable_child_tax_credit",
      "belgium_pit_article_134_net_federal_tax_after_refundable_child_credit",
      "belgium_pit_article_6_net_federal_tax_after_refundable_child_credit",
      "belgium_pit_federal_and_local_tax_before_withholding",
      "belgium_pit_article_6_local_additional_tax_base",
      "belgium_pit_article_6_federal_and_local_tax_before_withholding",
      "belgium_pit_net_tax_due_after_withholding_and_prepayments",
      "belgium_pit_article_6_local_additional_tax",
      "belgium_pit_article_6_net_tax_due_after_withholding_and_prepayments",
    ],
  },
  {
    ...NO_CHILDREN,
    entries: ["belgium_pit_article_134_joint_child_credit_equivalent_count_with_article_132bis", "belgium_pit_article_134_joint_child_credit_equivalent_count_without_article_132bis"],
    results: [
      "belgium_pit_article_134_joint_child_tax_credit_cap",
      "belgium_pit_article_134_joint_spouse_a_refundable_child_credit_after_joint_cap",
      "belgium_pit_article_134_joint_spouse_b_refundable_child_credit_after_joint_cap",
    ],
  },
  {
    above: 1_020, blank: 0, why: "Axiom can't calculate this yet when savings interest is above 1,020 euros.",
    entries: ["belgium_regulated_savings_deposit_gross_interest"],
    results: [
      "belgium_regulated_savings_deposit_taxable_interest",
      "belgium_regulated_savings_deposit_movable_withholding",
      "belgium_pit_total_withholding_and_prepayments",
      "belgium_pit_article_6_total_withholding_and_prepayments",
      "belgium_pit_net_tax_due_after_withholding_and_prepayments",
      "belgium_pit_article_6_net_tax_due_after_withholding_and_prepayments",
    ],
  },
];

const ruleOf = (name: string) => name.split("#").pop()!;

/** The answer without the two Belgian amounts. */
export function withoutHeldAmounts<T extends Answer>(answer: T): T {
  const shown = (name: string) => !BELGIAN_AMOUNTS.includes(ruleOf(name));
  return {
    ...answer,
    outputs: Object.fromEntries(Object.entries(answer.outputs).filter(([name]) => shown(name))),
    ...(answer.trace && { trace: answer.trace.filter(({ variable }) => shown(variable)) }),
  };
}

/** Why this run's amounts can't be shown, or null: from the results and steps
 *  that it gives, together with the entries that they rest on. */
export function resultRefusal(request: Request, { outputs, trace }: Answer): string | null {
  const values = new Map<string, unknown>([...(trace ?? []).map(({ variable, value }) => [variable, value] as const), ...Object.entries(outputs)].map(([name, value]) => [ruleOf(name), value]));
  if (fileOf(request) === "us:statutes/26/1401") {
    // The tax for social security is never more than 12.4% of the year's base
    // (26 USC 1402(b)(1)). The file sets no limit. A total without that step
    // goes by the net earnings that the file taxes: less those under another
    // country's system, if both answers on the agreement are yes.
    const base = WAGE_BASE[Math.min(Math.max(Number((request.period ?? "2026").slice(0, 4)), 2013), 2027)]!;
    const step = values.get("self_employment_oasdi_tax");
    const { facts } = request, earnings = Number(facts.self_employment_income ?? 0);
    const abroad = facts.international_social_security_agreement_under_section_233_in_effect && facts.self_employment_income_is_subject_exclusively_to_foreign_social_security_laws_under_agreement
      ? Math.min(earnings, Number(facts.self_employment_income_amount_subject_exclusively_to_foreign_social_security_laws_under_agreement ?? 0)) : 0;
    const above = step != null ? Number(step) > 0.124 * base + 0.005 : values.has("self_employment_tax") && earnings - abroad > base;
    return above ? `Axiom can't calculate this tax yet when net earnings are above $${base.toLocaleString("en-US")}.` : null;
  }
  if (values.size > 0 && [...values.keys()].every((name) => BELGIAN_AMOUNTS.includes(name))) return "Axiom can't show this amount yet.";
  const people = [request.facts, ...Object.values(request.people ?? {})];
  return BELGIAN.find(({ results, entries, above, blank }) => results.some((name) => values.has(name)) &&
    // Only the first person's answers hold those of the household.
    (entries[0]!.includes("_joint_") ? [request.facts] : people).some((person) => entries.some((name) => Number(person[name] ?? blank) > above)))?.why ?? null;
}

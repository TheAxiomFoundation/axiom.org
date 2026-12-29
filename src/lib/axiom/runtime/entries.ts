import type { runCalculateRoot } from "./api";
import type { contradictsItself } from "./withheld";

const EARNINGS_IN_CARE_MONTHS =
  "On a joint return: for each month in which this person was a full-time student (in at least five months of the year) or couldn't care for themselves (with a shared home for more than half the year), use at least $250, or $500 if there are two or more qualifying people in the year, even if only one of them needed care. Only one of you can use this for the same month.";

const PAYOUTS = "Enter payouts from a retirement plan only if you also counted them as annuity income. Otherwise enter 0.";
const SELF_EMPLOYMENT = "Enter self-employment income, or a loss from it, only if you also counted it as business income. Otherwise enter 0.";
const LOSSES = "If your capital losses are larger than your capital gains, count at most $3,000 of the difference, or $1,500 on a separate return.";
const NET_GAIN = "taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception";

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
    qualified_plan_distributions: PAYOUTS,
    self_employment_income_subject_to_1401_b: SELF_EMPLOYMENT,
    [NET_GAIN]: LOSSES,
  },
  "us:statutes/26/3101/a": {
    wages:
      "Count wages from each employer only up to the year's limit, $184,500 in 2026. If the business got a new owner, what the old one paid may count toward the same limit. Leave out pay that's only under another country's social security system because of an agreement with the US.",
  },
};

type Request = Parameters<typeof runCalculateRoot>[0];
type Answer = Parameters<typeof contradictsItself>[1];
const fileOf = ({ root }: Request) => root.split("#")[0]!;

/** What to enter instead, where the entries of 26 USC 1411 don't fit together:
 *  the file takes payouts and self-employment income off the investment income,
 *  so they have to be in it (subsection (c)(5) and (6)), and it takes the whole
 *  of a loss, of which section 1211(b) lets $3,000 or $1,500 count. */
export function entryRefusal(request: Request): string | null {
  if (fileOf(request) !== "us:statutes/26/1411") return null;
  const entered = (name: string) => Number(request.facts[name] ?? 0);
  // Whether an amount can be part of these entries, gains and losses apart.
  const partOf = (amount: number, ...names: string[]) =>
    amount <= names.reduce((sum, name) => sum + Math.max(0, entered(name)), 0) && amount >= names.reduce((sum, name) => sum + Math.min(0, entered(name)), 0);
  return [
    ...(partOf(entered("qualified_plan_distributions"), "annuity_income") ? [] : [PAYOUTS]),
    ...(partOf(entered("self_employment_income_subject_to_1401_b"), "passive_activity_business_income", "financial_trading_business_income", "investment_of_working_capital_income") ? [] : [SELF_EMPLOYMENT]),
    ...(entered(NET_GAIN) >= (entered("filing_status") === 2 ? -1_500 : -3_000) ? [] : [LOSSES]),
  ].join(" ") || null;
}

/** The Social Security contribution and benefit base (rulespec-us,
 *  us/policies/ssa/contribution-and-benefit-base). It never falls. */
const WAGE_BASE: Readonly<Record<string, number>> = { "2024": 168_600, "2025": 176_100, "2026": 184_500 };

/** An amount of the Belgian files that isn't the law's, the results that
 *  contain it, and the entries with which it counts: those `above` a number,
 *  where a blank stands for `blank`. */
const BELGIAN: ReadonlyArray<{ results: RegExp; entries: string[]; above: number; blank: number; why: string }> = [
  ...["", "joint_"].map((joint) => ({
    results: joint ? /^belgium_pit_article_134_joint_(child_tax_credit_cap|spouse_[ab]_refundable_child_credit_after_joint_cap)$/
      : /^belgium_pit_(article_134_(child_tax_credit_cap|refundable_child_tax_credit|net_federal_tax_after_refundable_child_credit)|federal_and_local_tax_before_withholding|net_tax_due_after_withholding_and_prepayments)$/,
    entries: ["with", "without"].map((shared) => `belgium_pit_article_134_${joint}child_credit_equivalent_count_${shared}_article_132bis`),
    above: 0, blank: 1, why: "Axiom can't calculate this for someone with children yet. If there are none, enter 0 for each number of children.",
  })),
  {
    results: /^belgium_(regulated_savings_deposit_(taxable_interest|movable_withholding)|pit_total_withholding_and_prepayments|pit_net_tax_due_after_withholding_and_prepayments)$/,
    entries: ["belgium_regulated_savings_deposit_gross_interest"],
    above: 1_020, blank: 0, why: "Axiom can't calculate this yet when savings interest is above 1,020 euros.",
  },
];
const BELGIAN_AMOUNT = /^belgium_(pit_article_134_child_tax_credit_cap_per_child|regulated_savings_deposit_interest_exemption_amount)$/;

/** A run whose steps are missing, so that nobody can say whether its amounts
 *  can be shown. */
export const UNCHECKED = "The amounts couldn't be checked, so none is shown. Try again shortly.";

/** Why this run's amounts can't be shown, or null: from the results and steps
 *  that it gives, not from the entries alone. */
export function resultRefusal(request: Request, { outputs, trace }: Answer): string | null {
  const values = new Map<string, unknown>([...(trace ?? []).map(({ variable, value }) => [variable, value] as const), ...Object.entries(outputs)]);
  const names = [...values.keys()];
  if (fileOf(request) === "us:statutes/26/1401") {
    // The tax for social security is never more than 12.4% of the year's base
    // (26 USC 1402(b)(1)). The file sets no limit.
    const step = values.get("self_employment_oasdi_tax");
    if (step == null) return values.get("self_employment_tax") ? UNCHECKED : null;
    const year = (request.period ?? "2026").slice(0, 4);
    const base = WAGE_BASE[year] ?? WAGE_BASE[year < "2024" ? "2024" : "2026"]!;
    return Number(step) > 0.124 * base + 0.005 ? `Axiom can't calculate this tax yet when net earnings are above $${base.toLocaleString("en-US")}.` : null;
  }
  if (!fileOf(request).startsWith("be:")) return null;
  if (names.length > 0 && names.every((name) => BELGIAN_AMOUNT.test(name))) return "Axiom can't show this amount yet.";
  const people = [request.facts, ...Object.values(request.people ?? {})];
  return BELGIAN.find(({ results, entries, above, blank }) => names.some((name) => results.test(name)) &&
    // Only the first person's answers hold those of the household.
    (entries[0]!.includes("_joint_") ? [request.facts] : people).some((person) => entries.some((name) => Number(person[name] ?? blank) > above)))?.why ?? null;
}

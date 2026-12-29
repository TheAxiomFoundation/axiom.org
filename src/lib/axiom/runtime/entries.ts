import type { runCalculateRoot } from "./api";
import type { contradictsItself } from "./withheld";

const EARNINGS_IN_CARE_MONTHS =
  "On a joint return: for each month in which this person was a full-time student (in at least five months of the year) or couldn't care for themselves (with a shared home for more than half the year), use at least $250, or $500 if two or more people needed care. Only one of you can use this for the same month.";

/** How to count an entry where the law says it, by file and input. The Run
 *  form shows the sentence under the question. */
export const ENTRY_HELP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "us:statutes/26/21": {
    taxpayer_earned_income_for_cdcc: EARNINGS_IN_CARE_MONTHS,
    spouse_earned_income_for_cdcc: EARNINGS_IN_CARE_MONTHS,
    age: "For a child who turned 13 during the year, enter 12 and count only this child's care before the birthday. The age doesn't matter for somebody who can't care for themselves.",
    paid_to_disallowed_related_individual:
      "Answer for the payments that you included. Leave payments to such relatives out of the amount, then answer no.",
  },
  "us:statutes/26/1401": {
    self_employment_income: "Usually 92.35% of your profit, or 0 if that comes to less than $400.",
  },
  "us:statutes/26/3101/a": {
    wages:
      "Count wages from each employer only up to the year's limit, $184,500 in 2026. If the business got a new owner, what the old one paid may count toward the same limit. Leave out pay that's only under another country's social security system because of an agreement with the US.",
  },
};

/** An entry that the rules can't take in yet: its name, the entry that gives
 *  the right result in its place, and what the visitor reads. */
type Limit = [input: string, take: (entered: number, person: Parameters<typeof runCalculateRoot>[0]["facts"]) => number, why: string];
/** `reached` names the results that rest on the entries. With `always` they
 *  aren't shown at all, otherwise only if they stay the same with the entries
 *  that `take` gives. */
interface Stop { reached: RegExp; limits: Limit[]; always?: boolean }

const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;
const when = (what: string, entry: string) => `Axiom can't calculate this${what} yet when ${entry}.`;
/** The Social Security contribution and benefit base (rulespec-us,
 *  us/policies/ssa/contribution-and-benefit-base). It never falls. */
const WAGE_BASE: Readonly<Record<string, number>> = { "2024": 168_600, "2025": 176_100, "2026": 184_500 };

function stopsOf(file: string, status: number, year: string): Stop[] {
  const base = WAGE_BASE[year] ?? WAGE_BASE[year < "2024" ? "2024" : "2026"]!;
  // Wages use up the base first (26 USC 1402(b)(1)), where a file asks for them.
  const earnings = (input: string, what: string, wages = ""): Limit => [input, (n, person) => Math.min(n, Math.max(0, base - Number(person[wages] ?? 0))),
    when(what, `net earnings${wages && " and wages together"} are above ${dollars(base)}`)];
  if (file === "us:statutes/26/1401") return [{ reached: /^self_employment_tax$/, limits: [earnings("self_employment_income", " tax")] }];
  if (file === "us:statutes/26/164/f") return [{ reached: /^self_employment_tax_deduction/, limits: [earnings("net_earnings_from_self_employment", " deduction", "wages_paid_to_individual_during_taxable_year_for_section_1401_a")] }];
  if (file === "us:statutes/26/1411") {
    // The most that 26 USC 1211(b) lets a net loss count.
    const loss = status === 2 ? 1_500 : 3_000;
    return [{ reached: /^net_investment_income_tax$/, limits: [
      ["qualified_plan_distributions", () => 0, when(" tax", "there are payouts from a retirement plan")],
      ["self_employment_income_subject_to_1401_b", () => 0, when(" tax", "there is self-employment income")],
      ["taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception", (n) => Math.max(n, -loss), when(" tax", `a net loss from selling investments is above ${dollars(loss)}`)],
    ] }];
  }
  // These entries belong to two files that others take in.
  if (file.startsWith("be:")) return [
    { always: true,
      reached: /^belgium_pit_(article_(134|6)_.*child_(tax_)?credit|article_6_local_additional_tax|(article_6_)?(federal_and_local_tax_before|net_tax_due_after)_)/,
      limits: ["child_credit_equivalent_count_with_article_132bis", "child_credit_equivalent_count_without_article_132bis",
        "joint_child_credit_equivalent_count_with_article_132bis", "joint_child_credit_equivalent_count_without_article_132bis",
        "spouse_a_uncapped_refundable_child_credit", "spouse_b_uncapped_refundable_child_credit",
      ].map((name) => [`belgium_pit_article_134_${name}`, () => 0, "Axiom can't calculate this for someone with children yet."]) },
    // The rules leave 1,050 euros untaxed, the law 1,020.
    { reached: /./, limits: [["belgium_regulated_savings_deposit_gross_interest", (n) => (n > 1_020 ? n + 30 : n), when("", "savings interest is above 1,020 euros")]] },
  ];
  return [];
}

type Answer = Parameters<typeof contradictsItself>[1];
const shown = ({ outputs, trace }: Answer, reached: RegExp) => JSON.stringify([
  Object.entries(outputs).filter(([name]) => reached.test(name)),
  (trace ?? []).filter(({ variable }) => reached.test(variable)).map(({ variable, value, instances }) => [variable, value, instances]),
]);

/** Why this run's amounts can't be shown, or null. It calculates a second time
 *  only for an entry that the rules can't take in. */
export async function entryRefusal(request: Parameters<typeof runCalculateRoot>[0], result: Answer, calculate: typeof runCalculateRoot): Promise<string | null> {
  const { root, facts, people = {}, period = "2026-01" } = request;
  const everybody = [facts, ...Object.values(people)];
  for (const { reached, limits, always } of stopsOf(root.split("#")[0]!, Number(facts.filing_status ?? 0), period.slice(0, 4))) {
    const over = limits.find(([input, take]) => everybody.some((answers) => Object.hasOwn(answers, input) && take(Number(answers[input]), answers) !== Number(answers[input])));
    if (!over) continue;
    const named = Object.keys(result.outputs).some((name) => reached.test(name));
    if (always) {
      if (named) return over[2];
      continue;
    }
    const held = (answers: typeof facts) => ({ ...answers, ...Object.fromEntries(limits.flatMap(([input, take]) => (Object.hasOwn(answers, input) ? [[input, take(Number(answers[input]), answers)]] : []))) });
    const again = await calculate({ ...request, facts: held(facts), ...(request.people && { people: Object.fromEntries(Object.entries(people).map(([id, answers]) => [id, held(answers)])) }) });
    // A run for one step of the file has only that step to compare.
    const compared = named ? reached : /./;
    if (again.kind !== "ok" || shown(again.result, compared) !== shown(result, compared)) return over[2];
  }
  return null;
}

/** How to count an entry where the law says it, by file and input. The Run
 *  form shows the sentence under the question. */
export const ENTRY_HELP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "us:statutes/26/21": {
    spouse_earned_income_for_cdcc:
      "If your spouse studied full time in at least five months of the year, or couldn't care for themselves, count at least $250 for each such month, or $500 if two or more people need care.",
    age: "For a child who turned 13 during the year, enter the age before the birthday.",
    employment_related_expenses_paid:
      "Leave out what you paid to your own child under 19 or to anybody you can claim as a dependent. For a child who turned 13 during the year, count only what you paid until the birthday.",
    paid_to_disallowed_related_individual: "Answer no if you left such payments out of the amount you paid.",
  },
  "us:statutes/26/1401": {
    self_employment_income: "Net earnings as the law counts them, usually 92.35% of the profit.",
  },
  "us:statutes/26/3101/a": {
    wages: "Count wages from each employer only up to the year's limit, $184,500 in 2026.",
  },
};

type Answers = Readonly<Record<string, number | boolean>>;

/** The Social Security contribution and benefit base (rulespec-us,
 *  us/policies/ssa/contribution-and-benefit-base). It never falls. */
const WAGE_BASE: Readonly<Record<string, number>> = { "2024": 168_600, "2025": 176_100, "2026": 184_500 };

const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;

/** Why a run of this file gives no amount with these answers, or null. A
 *  sentence names the entry that the file's rules can't take in yet. */
export function entryStop(root: string, facts: Answers, period = "2026-01"): string | null {
  const file = root.split("#")[0];
  const amount = (name: string) => Number(facts[name] ?? 0);
  const when = (what: string) => `Axiom can't calculate this tax yet when ${what}.`;
  if (file === "us:statutes/26/1401") {
    const year = period.slice(0, 4);
    const base = WAGE_BASE[year] ?? (year < "2024" ? WAGE_BASE["2024"]! : WAGE_BASE["2026"]!);
    return amount("self_employment_income") > base ? when(`net earnings are above ${dollars(base)} for ${year}`) : null;
  }
  if (file === "us:statutes/26/1411") {
    // Up to the threshold the tax is $0, whatever the income consists of.
    const status = amount("filing_status");
    const threshold = status === 1 || status === 4 ? 250_000 : status === 2 ? 125_000 : 200_000;
    if (amount("adjusted_gross_income") + amount("foreign_earned_income_excluded_from_gross_income") <= threshold) return null;
    if (amount("qualified_plan_distributions") > 0) return when("there are payouts from a retirement plan");
    if (amount("self_employment_income_subject_to_1401_b") > 0) return when("there is self-employment income");
    // The most that 26 USC 1211(b) lets a net loss count.
    const loss = status === 2 ? 1_500 : 3_000;
    if (amount("taxable_net_gain_from_dispositions_after_active_partnership_s_corporation_exception") < -loss) {
      return when(`a net loss from selling investments is above ${dollars(loss)}`);
    }
  }
  return null;
}

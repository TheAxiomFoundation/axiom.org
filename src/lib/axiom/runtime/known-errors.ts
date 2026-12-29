export interface KnownError {
  file: string;
  text: string;
  issue: string;
  /** What the issue is about. It goes into the name of the link, which tells
   *  the links of two notes on one file apart. */
  about?: string;
  /** The rules whose value is wrong. */
  rules: readonly string[];
}

/** Remove an entry when the repaired encoding is served. */
export const KNOWN_ERRORS: readonly KnownError[] = [
  {
    file: "be:statutes/income_tax/individual/tax_free_amount_tax",
    text: "The highest refundable credit per child is 570 euros here. A law of December 2025 made it 550 for income of 2025 and 2026.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/157",
    rules: ["belgium_pit_article_134_child_tax_credit_cap_per_child"],
  },
  {
    file: "be:statutes/income_tax/movable_withholding/rates",
    text: "Up to 1,050 euros of a person's savings interest a year stays untaxed here. A law of December 2025 made it 1,020 for income of 2025 and 2026.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/157",
    rules: ["belgium_regulated_savings_deposit_interest_exemption_amount"],
  },
  {
    file: "us:statutes/26/3101/a",
    text: "Axiom doesn't apply the wage limit on Social Security tax yet. Usually, count wages from each employer only up to the annual limit for the year you ask about. In 2026 that limit is $184,500. If the business got a new owner during the year, what the old owner paid you may count toward the same limit.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/951",
    about: "the wage limit",
    rules: ["oasdi_wage_tax"],
  },
  {
    file: "us:statutes/26/3101/a",
    text: "Axiom doesn't check whether an agreement with another country covers your job. If your pay is under that country's social security system instead of the US one, this tax may not be due.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/4015",
    about: "agreements with other countries",
    rules: ["oasdi_wage_tax"],
  },
  {
    file: "us:statutes/26/21",
    text: "Some parents get too little here, often $0. If your spouse studied full time or couldn't care for themselves, count at least $250 of earnings for each such month, or $500 if two or more people needed care. If a child turned 13 during the year, enter the age before the birthday and only what you paid until then. If you also paid a relative who doesn't count, such as your own child under 19, leave that payment out.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/3996",
    rules: ["cdcc"],
  },
  {
    file: "us:statutes/26/86",
    text: "Two cases can come out wrong here. If a benefit payment for January reached you in December, count it only in the new year. If you paid back benefits from an earlier year, the deduction for the repayment can be too high.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/4005",
    rules: ["social_security_benefits_received_before_repayments", "social_security_repayment_deduction_allowed"],
  },
  {
    file: "us:statutes/26/224",
    text: "Axiom can't calculate this deduction for 2025 yet and shows an error, although it began that year. For 2026 it can.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/4009",
    rules: ["qualified_tips_deduction"],
  },
  {
    file: "us:statutes/26/225",
    text: "Axiom can't calculate this deduction for 2025 yet and shows an error, although it began that year. For 2026 it can.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/4009",
    rules: ["qualified_overtime_deduction"],
  },
  {
    file: "us:statutes/26/1401",
    text: "Enter your net earnings as the law counts them, not your profit: usually 92.35% of the profit. The Social Security part also has a yearly limit, in 2026 $184,500 together with your wages. Axiom doesn't apply it, so above the limit the tax shown here is too high.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/48",
    rules: ["self_employment_oasdi_tax", "self_employment_tax"],
  },
  {
    file: "us:statutes/26/1411",
    text: "This tax can come out too low, even $0. Axiom takes payouts from retirement plans, such as an IRA or a 401(k), and self-employment income off your investment income, and the law doesn't. Answer $0 for both of them, but count them in your adjusted gross income. Enter a net loss from selling investments only up to $3,000, or $1,500 if you're married and file separately.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/1052",
    rules: ["net_investment_income", "net_investment_income_tax"],
  },
];

export function knownErrorsAmong(ids: readonly string[]): KnownError[] {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return KNOWN_ERRORS.filter(({ file }) => files.has(file));
}

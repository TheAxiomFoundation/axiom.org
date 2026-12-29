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
];

export function knownErrorsAmong(ids: readonly string[]): KnownError[] {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return KNOWN_ERRORS.filter(({ file }) => files.has(file));
}

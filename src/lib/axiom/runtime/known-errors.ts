export interface KnownError {
  file: string;
  text: string;
  issue: string;
  /** The rules whose value is wrong. */
  rules: readonly string[];
}

/** Remove an entry when the repaired encoding is served. Keep the entries of
 *  one file together: the page names the file once for all of them. */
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
    text: "Axiom doesn't apply the wage limit on Social Security tax yet ($184,500 from each employer in 2026). Count wages only up to that limit, or the amount comes out too high.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/951",
    rules: ["oasdi_wage_tax"],
  },
  {
    file: "us:statutes/26/3101/a",
    text: "Axiom doesn't check whether an agreement with another country covers your job. If your pay is under that country's social security system instead of the US one, this tax may not be due.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/4015",
    rules: ["oasdi_wage_tax"],
  },
];

export function knownErrorsAmong(ids: readonly string[]): KnownError[] {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return KNOWN_ERRORS.filter(({ file }) => files.has(file));
}

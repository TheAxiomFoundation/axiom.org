export interface KnownError {
  file: string;
  text: string;
  issue: string;
}

/** Remove an entry when the repaired encoding is served. */
export const KNOWN_ERRORS: readonly {
  root: string;
  text: string;
  issue: string;
  rules: readonly string[];
}[] = [
  {
    root: "be:statutes/income_tax/individual/tax_free_amount_tax",
    text: "The highest refundable credit per child is 570 euros here. A law of December 2025 made it 550 for income of 2025.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/157",
    rules: ["belgium_pit_article_134_child_tax_credit_cap_per_child"],
  },
  {
    root: "be:statutes/income_tax/movable_withholding/rates",
    text: "The savings interest that stays untaxed is 1,050 euros here. A law of December 2025 made it 1,020 for income of 2025.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/157",
    rules: ["belgium_regulated_savings_deposit_interest_exemption_amount"],
  },
];

export function knownErrorsAmong(ids: readonly string[]): KnownError[] {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return KNOWN_ERRORS.filter(({ root }) => files.has(root))
    .map(({ root, text, issue }) => ({ file: root, text, issue }));
}

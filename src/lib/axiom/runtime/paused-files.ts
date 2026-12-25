/**
 * Encoded files that are known to give wrong results. The site calculates
 * neither a listed file nor a file that takes one in through its imports.
 * Reading, the map and the relationships don't change.
 *
 * Delete an entry once the site serves the file's repaired encoding.
 */
export interface PausedFile {
  /** The file's legal id. */
  root: string;
  /** One sentence for the visitor. It also stands on a file that imports this
   *  one, so it names the rules it is about. */
  reason: string;
  /** The public issue about the repair. */
  issue?: string;
}

export const PAUSED_FILES: readonly PausedFile[] = [
  {
    root: "be:regulations/social_security/self_employed/contributions",
    reason:
      "Runs that use our rules for Belgian self-employed contributions are paused: the rules charge them on income before contributions are taken off, not after as the law does, so they are often too high.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/170",
  },
  {
    root: "be:regulations/health_insurance/incapacity/indemnity_rates",
    reason:
      "Runs that use our rules for Belgian sickness and invalidity benefits are paused: the minimum daily amounts and the wage ceiling are from before indexation, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/173",
  },
  {
    root: "be:statutes/disability/allowances",
    reason:
      "Runs that use our rules for Belgian disability allowances are paused: the yearly amounts are from before indexation, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/174",
  },
  // It takes its minimum age from the file above. Its own amounts are right,
  // so it has its own sentence.
  {
    root: "be-bru:statutes/disability/elderly_care_allowance",
    reason:
      "Runs that use our rules for the Brussels care allowance for older people are paused: the minimum age in the rules is out of date, so they can count a person as entitled who is too young.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/190",
  },
];

/** The refusal's code, from every route that refuses a paused file. */
export const CALCULATION_PAUSED = "calculation_paused";

/** The first listed file among these legal ids. An id may name a rule. */
export function pausedFileAmong(ids: readonly string[]): PausedFile | undefined {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return PAUSED_FILES.find(({ root }) => files.has(root));
}

/**
 * Encoded files that give wrong results, or that need a figure which a
 * visitor can't know. The site calculates neither a listed file nor a file
 * that takes one in through its imports. Reading, the map and the
 * relationships don't change.
 *
 * Delete an entry once the site serves the file's repaired encoding.
 */
export interface PausedFile {
  /** The file's legal id. */
  root: string;
  /** One or two sentences for the visitor. They also stand on a file that
   *  imports this one, so they name the rules they are about. */
  reason: string;
  /** The public issue about the repair. */
  issue?: string;
}

/** What a visitor reads on a State's cash assistance files. */
const cashAssistance = (state: string, office = "Your State's cash assistance office") =>
  `Axiom can't calculate cash assistance for ${state} yet: its rules for it aren't complete. ${office} can tell you whether you qualify and for how much.`;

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
  // It chooses among the four schemes below, so it has its own sentence.
  {
    root: "be:statutes/family_benefits/regional_routing",
    reason:
      "Runs that use our rules for choosing among Belgium's four family benefit schemes are paused: the amounts they take in are from before indexation, so results can be too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/163",
  },
  {
    root: "be-vlg:statutes/family_benefits/amounts",
    reason:
      "Runs that use our rules for Flemish family benefits are paused: the monthly amounts are from before indexation, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/163",
  },
  {
    root: "be-bru:statutes/family_benefits/basic_amounts",
    reason:
      "Runs that use our rules for Brussels family benefits are paused: the monthly amounts are from before indexation, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/163",
  },
  {
    root: "be-bru:statutes/family_benefits/social_supplements",
    reason:
      "Runs that use our rules for Brussels family benefits are paused: the monthly amounts are from before indexation, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/163",
  },
  {
    root: "be-wal:statutes/family_benefits/amounts",
    reason:
      "Runs that use our rules for Walloon family benefits are paused: the monthly amounts are from before indexation, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/163",
  },
  {
    root: "be-dg:statutes/family_benefits/amounts",
    reason:
      "Runs that use our rules for family benefits in the German-speaking Community of Belgium are paused: the amounts are from before indexation, so they are too low without the right index factor, and the monthly supplements are too low even with it.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/163",
  },
  {
    root: "be:statutes/social_integration/minimum_income_amounts",
    reason:
      "Runs that use our rules for the Belgian integration income are paused: the yearly amounts are out of date, so they are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/185",
  },
  {
    root: "be:regulations/social_integration/earned_income_disregards",
    reason:
      "Runs that use our rules for pay beside the Belgian integration income are paused: the part of pay that doesn't count is from before indexation, so it is too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/185",
  },
  {
    root: "be:regulations/social_integration/resource_calculation",
    reason:
      "Runs that use our rules for resources beside the Belgian integration income are paused: they take mortgage interest off in full, though the law limits it to half of the counted property income.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/203",
  },
  {
    root: "be:statutes/income_guarantee_for_elderly/resources",
    reason:
      "Runs that use our rules for the Belgian income guarantee for older people are paused: they don't divide a couple's resources between the two, so a couple can get too little.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/183",
  },
  {
    root: "be:regulations/pensions/workers/retirement_and_survivor",
    reason:
      "Runs that use our rules for Belgian workers' pensions are paused: the cap for the minimum pension right is from before indexation, so some pensions are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/178",
  },
  {
    root: "be:statutes/income_tax/individual/joint_assessment",
    reason:
      "Runs that use our rules for the Belgian joint tax assessment are paused: they can move too much income to the partner who earns less, so some couples' tax is too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/180",
  },
  {
    root: "be:statutes/income_tax/individual/tax_reductions_and_credits",
    reason:
      "Runs that use this set of Belgian income tax reductions and credits are paused: a later law cut or ended some reductions from the same year on, so several results are too high, and the credit for own funds of the self-employed is too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/157",
  },
  {
    root: "be:regulations/career_break/parental_leave/allowance_amounts",
    reason:
      "Runs that use our rules for Belgian parental leave allowances are paused: they can count more than twelve months of leave in a year, so some yearly amounts are too high.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/191",
  },
  {
    root: "be:regulations/social_security/workers/remuneration_base",
    reason:
      "Runs that use our rules for the pay on which Belgian workers' contributions are due are paused: when a gift passes the limit, they count only the part above it, though for most gifts all of it counts.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/196",
  },
  {
    root: "be:statutes/social_security/workers/contribution_rates",
    reason:
      "Runs that use this set of Belgian workers' contribution rates are paused: the rates are from an older law, not the ones in force today, so workers' own contributions are too low.",
    issue: "https://github.com/TheAxiomFoundation/rulespec-be/issues/206",
  },
  {
    root: "us-ak:policies/dpa/atap/standards/2026/adult-included-maximum-payment",
    reason: cashAssistance("Alaska"),
  },
  {
    root: "us-ak:regulations/aac/title-7/chapter-45/45-400-child-support-income",
    reason: cashAssistance("Alaska"),
  },
  {
    root: "us-ak:regulations/aac/title-7/chapter-45/45-485-care-disregard",
    reason: cashAssistance("Alaska"),
  },
  {
    root: "us-ak:regulations/aac/title-7/chapter-45/45-525-payment-amount",
    reason: cashAssistance("Alaska"),
  },
  {
    root: "us-al:policies/dhr/public-assistance-payment-manual/appendix-n/section-2/payment-computation",
    reason: cashAssistance("Alabama"),
  },
  {
    root: "us-ca:policies/cdss/calworks/monthly-aid-payment",
    reason: cashAssistance("California", "Your county's CalWORKs office"),
  },
  {
    root: "us-co:regulations/9-ccr-2503-6/3.606.2",
    reason: cashAssistance("Colorado", "Your county human services department"),
  },
  {
    root: "us-de:regulations/title-16/4000-financial-responsibility/4007-standards-of-need-and-payment-standard",
    reason: cashAssistance("Delaware"),
  },
  {
    root: "us-fl:policies/dcf/ess-program-policy-manual/2600-calculation-of-benefits/page-21",
    reason: cashAssistance("Florida"),
  },
  {
    root: "us-fl:policies/dcf/ess-program-policy-manual/appendix-a-5-temporary-cash-assistance-income-standards/page-1",
    reason: cashAssistance("Florida"),
  },
  {
    root: "us-ga:policies/dfcs/tanf/1605/block-14",
    reason: cashAssistance("Georgia"),
  },
  {
    root: "us-ks:policies/dcf/keesm/keesm7400/cash-proration-rounding",
    reason: cashAssistance("Kansas"),
  },
  {
    root: "us-ny:policies/otda/tanf-state-plan-2024-2026/financial-eligibility-and-income-disregards",
    reason: cashAssistance("New York", "Your local social services district"),
  },
  {
    root: "us-ny:policies/otda/tanf-state-plan-2024-2026/standard-of-need-and-monthly-grant",
    reason: cashAssistance("New York", "Your local social services district"),
  },
  {
    root: "us-tx:policies/hhs/texas-works-handbook/a-1340-income-limits/block-16",
    reason: cashAssistance("Texas"),
  },
  // It asks each person for a fact of the whole return, so a run for an
  // individual fails, and a blank one gives 0.
  {
    root: "us:statutes/26/164/f",
    reason: "Axiom can't calculate the deduction for self-employment tax yet.",
  },
];

/** The refusal's code, from every route that refuses a paused file. */
export const CALCULATION_PAUSED = "calculation_paused";

/** The first listed file among these legal ids. An id may name a rule. */
export function pausedFileAmong(ids: readonly string[]): PausedFile | undefined {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return PAUSED_FILES.find(({ root }) => files.has(root));
}

/** The files of a catalog that are listed or take a listed file in, also
 *  through another file. Give it the whole catalog: a list that leaves
 *  files out can lose the link between two others. */
export function pausedTargets(modules: readonly { target: string; imports?: readonly string[] }[]): Set<string> {
  const paused = new Set(PAUSED_FILES.map(({ root }) => root));
  for (let before = -1; before !== paused.size; ) {
    before = paused.size;
    for (const { target, imports } of modules) {
      if (imports?.some((id) => paused.has(id))) paused.add(target);
    }
  }
  return paused;
}

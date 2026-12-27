/**
 * Which TheAxiomFoundation repositories are jurisdictions' RuleSpec repos.
 * Pure: the /ops corpus panel and the snapshot collector both use it.
 */

/** A jurisdiction's rulespec repo: `rulespec-us`, `rulespec-tz-znz`; not `rulespec-graph-viewer`. */
export const RULESPEC_REPO_RE = /^rulespec-([a-z]{2}(?:-[a-z0-9]+)*)$/;

/**
 * Fallback when the repository search is unavailable: the jurisdictions with
 * a live (not archived) rulespec repo as of 2026-10-14.
 */
export const KNOWN_RULESPEC_JURISDICTIONS = [
  "am", "be", "bo", "ca", "ch", "co", "de", "dk", "ec", "eg", "es", "et", "fr", "gh",
  "il", "mz", "ng", "no", "nz", "pe", "rw", "tz", "ug", "uk", "us", "vn", "zm",
];

/** The jurisdictions among repository listings, archived ones left out; the known list when none is found. */
export function rulespecJurisdictions(repos: Array<{ name?: string | null; archived?: boolean | null }>): string[] {
  const found = repos
    .filter((repo) => !repo.archived)
    .map((repo) => RULESPEC_REPO_RE.exec(repo.name ?? "")?.[1])
    .filter((jurisdiction): jurisdiction is string => !!jurisdiction);
  return found.length > 0 ? found : KNOWN_RULESPEC_JURISDICTIONS;
}

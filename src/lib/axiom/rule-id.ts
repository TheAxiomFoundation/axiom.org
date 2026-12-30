/**
 * The rule-id grammar the site's own routes accept, matching the Axiom
 * API's rule-id pattern: `<jurisdiction>:<module path>#<rule>`.
 *
 * - The jurisdiction is a two-letter country code, then any number of
 *   hyphenated parts (`us-la`, `uk-isle-of-wight`).
 * - A path segment may hold a colon, as Louisiana's and New Jersey's section
 *   numbers do (`us-la:statutes/47:297/4`), or an en dash.
 * - The rule name may hold a dot (`input.household_size`).
 *
 * The path names a file, so it is stricter than the API's here: no empty,
 * `.` or `..` segment, and no colon in the first one, so an id names one
 * jurisdiction only.
 */
const JURISDICTION = "[a-z]{2}(?:-[a-z0-9]{2,})*";
const NOT_DOTS = "(?!\\.{1,2}(?:[/#]|$))";
const MODULE_PATH = `${NOT_DOTS}[\\w.–-]+(?:/${NOT_DOTS}[\\w.:–-]+)*`;

const MODULE_ID_RE = new RegExp(`^(${JURISDICTION}):(${MODULE_PATH})$`);
const RULE_ID_RE = new RegExp(`^${JURISDICTION}:${MODULE_PATH}#[\\w.-]+$`);
/** The ids a calculation is known to take: a short jurisdiction and no colon
 *  in the path. The API and the engine can still refuse the rest there
 *  (TheAxiomFoundation/rulespec-us#1049). */
const CALCULATION_RULE_ID_RE = /^[a-z]{2}(?:-[a-z]{2,3})?:[\w./–-]+#[\w-]+$/;

/** A module id's jurisdiction and path, or null when it is not one. */
export function parseModuleId(
  id: string
): { jurisdiction: string; path: string } | null {
  const match = MODULE_ID_RE.exec(id);
  return match ? { jurisdiction: match[1], path: match[2] } : null;
}

export function isRuleId(id: unknown): id is string {
  return typeof id === "string" && RULE_ID_RE.test(id);
}

/** Which of the rule ids `isRuleId` accepts are the narrower kind. */
export function isCalculationRuleId(id: string): boolean {
  return CALCULATION_RULE_ID_RE.test(id);
}

/**
 * The month a run-by-root calculation computes. The runtime reads it as
 * `household.period`; without one it picks its own default month, which
 * can predate every version of a rule that takes effect later (42 U.S.C.
 * 1396a(xx) starts in 2027, so a run at the default month fails with
 * "no formula version"). Shared by the viewer, which reads it from the
 * `period=` URL value and the run panel's month field, and the calculate
 * route, which refuses anything else.
 */

/** The month that the runtime calculates for a file when a request names none,
 *  as its API description says. It's fixed, and not today's month. Whoever
 *  changes it there changes it here. */
export const RUNTIME_DEFAULT_MONTH = "2026-01";

/** A calendar month "YYYY-MM", the value shape of `<input type="month">`
 *  and of the runtime's monthly periods. */
export const RUN_PERIOD_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;

/** The month a request, package or field names, or null when it gives none. */
export function parseRunPeriod(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return RUN_PERIOD_RE.test(value) ? value : null;
}

/** "2026-01" as "January 2026", the same in every time zone. */
export function monthInWords(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The engine's refusal in its two spellings: the WASM and CLI runners
 *  print it ("derived `credit` has no formula version at 2026-11-01"); the
 *  remote /run-compiled runner debug-formats it
 *  (`Eval(MissingDerivedFormulaVersion { derived: "credit", at: … })`),
 *  quotes JSON-escaped once axiom-api relays that HTTP body. */
const COVERAGE_PRINTED_RE = /derived `([^`]+)` has no formula version at /;
const COVERAGE_DEBUG_RE = /MissingDerivedFormulaVersion \{ derived: \\*"([^"\\]+)\\*"/;

/** Whether a runtime refusal says a rule has no version at the month the
 *  run asked for. The user fixes that by choosing another month, so the
 *  viewer shows the root's refusal as a run error and keeps the run panel,
 *  Month field included, rather than blocking the run. */
export function isRunPeriodCoverageRefusal(message: string | null | undefined): boolean {
  const text = message ?? "";
  return /has no formula version at /.test(text) || COVERAGE_DEBUG_RE.test(text);
}

/** The API's own words where a rule, or an amount of a table, begins only after
 *  the month: "We don't have all the rules that this request needs for January
 *  2026." They come with the code `withheld_output`, and so do refusals that no
 *  other month and no smaller request helps: the words decide, not the code. */
const BEGINS_LATER_RE = /^We don't have all the (rules|amounts) that this request needs for /;

/** What a refusal says there is none of yet at the month the run asked for, or
 *  null when it is about something else. */
export function missingAtRunPeriod(code: string | undefined, message: string | null | undefined): "rules" | "amounts" | null {
  if (code === "runtime_error") return isRunPeriodCoverageRefusal(message) ? "rules" : null;
  if (code !== "withheld_output") return null;
  return (BEGINS_LATER_RE.exec(message ?? "")?.[1] as "rules" | "amounts" | undefined) ?? null;
}

/** The rule a coverage refusal names, or null when it names none: a traced
 *  run drops that rule and retries. */
export function runPeriodCoverageRule(message: string | null | undefined): string | null {
  const text = message ?? "";
  return (COVERAGE_PRINTED_RE.exec(text) ?? COVERAGE_DEBUG_RE.exec(text))?.[1] ?? null;
}

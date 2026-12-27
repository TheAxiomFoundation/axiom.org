/**
 * Results that a package gives no answer for, with why, as the API lists them:
 * every name of a result, and a reason for visitors. The API takes these
 * results out of its answers itself. Nothing on this side looks for them, and
 * no view makes up a reason.
 */
export interface WithheldOutputs {
  outputs: string[];
  reason: string;
}

/** What a package says of itself. With the status `partial` it runs, and gives
 *  no answer for the results in `withheld`. */
interface PackageState {
  status?: string;
  withheld?: WithheldOutputs[];
}

/** The API's list for a package. With another status, one counts for nothing. */
export const withheldBy = (pkg: PackageState | null | undefined): WithheldOutputs[] =>
  pkg?.status === "partial" ? (pkg.withheld ?? []) : [];

/**
 * Whether the API's own statements don't fit together: a package that gives no
 * answer for some results and doesn't say for which, or a value under a name
 * that the package or the answer itself refuses. Then none of the answer's
 * numbers can be shown.
 */
export function contradictsItself(
  pkg: PackageState | null,
  answer: { outputs: Record<string, unknown>; trace?: Array<{ variable: string; value?: unknown }>; withheld?: WithheldOutputs[] }
): boolean {
  const listed = withheldBy(pkg);
  if (pkg?.status === "partial" && listed.length === 0) return true;
  const refused = new Set([...listed, ...(answer.withheld ?? [])].flatMap(({ outputs }) => outputs));
  return (
    Object.entries(answer.outputs).some(([name, value]) => value != null && refused.has(name)) ||
    (answer.trace ?? []).some(({ variable, value }) => value != null && refused.has(variable))
  );
}

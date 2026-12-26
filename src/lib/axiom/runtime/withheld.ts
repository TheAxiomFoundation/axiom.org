/**
 * Outputs a runtime package gives no answer for, with why, as the API lists
 * them. Such a package has the status `partial`: it runs, and answers for the
 * rest.
 */
export interface WithheldOutputs {
  outputs: string[];
  reason: string;
}

/** The result every SNAP package names for its final benefit. */
export const SNAP_BENEFIT = "snap_benefit_amount";

/** Why a package gives no answer for an output, or null where it gives one. */
export function withheldReason(
  pkg: { withheld?: WithheldOutputs[] } | null | undefined,
  output: string,
): string | null {
  return pkg?.withheld?.find(({ outputs }) => outputs.includes(output))?.reason ?? null;
}

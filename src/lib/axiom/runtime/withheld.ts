/**
 * Outputs a runtime package gives no answer for, with why, as the API lists
 * them. Such a package has the status `partial`: it runs, and answers for the
 * rest.
 */
export interface WithheldOutputs {
  outputs: string[];
  reason: string;
}

/** The results every SNAP package names for its final benefit and its net
 *  income. */
export const SNAP_BENEFIT = "snap_benefit_amount";
const SNAP_NET_INCOME = "snap_net_income";

/**
 * Packages whose details and results are read anew each time, by program key.
 * The runtime is about to withhold outputs of theirs: a kept copy could show
 * an amount the package no longer gives, or refuse a run over an input the
 * form no longer asks for.
 */
const READ_ANEW: ReadonlySet<string> = new Set(["us-az/snap"]);

export function isReadAnew({ jurisdiction, programId }: { jurisdiction: string; programId: string }): boolean {
  return READ_ANEW.has(`${jurisdiction}/${programId}`);
}

/** Requested outputs, by name or legal id: the ones a package answers for, and
 *  the ones it withholds, with why. */
export function splitWithheld(
  pkg: { withheld?: WithheldOutputs[] } | null | undefined,
  requested: string[],
): { answered: string[]; withheld: WithheldOutputs[] } {
  const answered: string[] = [];
  const byReason = new Map<string, string[]>();
  for (const id of requested) {
    const reason = withheldReason(pkg, id.slice(id.lastIndexOf("#") + 1));
    if (reason === null) answered.push(id);
    else byReason.set(reason, [...(byReason.get(reason) ?? []), id]);
  }
  return { answered, withheld: [...byReason].map(([reason, outputs]) => ({ outputs, reason })) };
}

/** Withheld outputs of several answers as one list, each reason once. */
export function joinWithheld(...lists: Array<WithheldOutputs[] | undefined>): WithheldOutputs[] {
  const byReason = new Map<string, Set<string>>();
  for (const { outputs, reason } of lists.flatMap((list) => list ?? [])) {
    byReason.set(reason, new Set([...(byReason.get(reason) ?? []), ...outputs]));
  }
  return [...byReason].map(([reason, outputs]) => ({ outputs: [...outputs], reason }));
}

/** Why an answer leaves a rule out: by its name or its legal id, whichever the
 *  answer uses. Null where it gives no reason. */
export function reasonInAnswer(answer: { withheld?: WithheldOutputs[] } | null | undefined, rule: string): string | null {
  const bare = (id: string) => id.slice(id.lastIndexOf("#") + 1);
  return answer?.withheld?.find(({ outputs }) => outputs.some((id) => bare(id) === bare(rule)))?.reason ?? null;
}

/** Why a package gives no final benefit, and why it gives no net income where
 *  it withholds that too, for a reason of its own. Null where it gives the
 *  benefit. */
export function benefitWithheldReason(pkg: { withheld?: WithheldOutputs[] } | null | undefined): string | null {
  const benefit = withheldReason(pkg, SNAP_BENEFIT);
  if (benefit === null) return null;
  const reasons = [benefit, withheldReason(pkg, SNAP_NET_INCOME) ?? benefit].map((reason) => reason.replace(/\.$/, ""));
  return [...new Set(reasons)].join(". ");
}

/** Why a package gives no answer for an output, or null where it gives one. */
export function withheldReason(
  pkg: { withheld?: WithheldOutputs[] } | null | undefined,
  output: string,
): string | null {
  return pkg?.withheld?.find(({ outputs }) => outputs.includes(output))?.reason ?? null;
}

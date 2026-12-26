/**
 * Outputs a runtime package gives no answer for, with why, as the API lists
 * them. Such a package has the status `partial`: it runs, and answers for the
 * rest. A group without outputs is a reason that names none.
 */
export interface WithheldOutputs {
  outputs: string[];
  reason: string;
}

/** What a package says about itself, in its details or in the list of
 *  packages. `output_aliases` gives the rule behind each public name. */
export type PackageState =
  | { status?: string; withheld?: WithheldOutputs[]; output_aliases?: Record<string, string> }
  | null
  | undefined;

/** The result every SNAP package names for its final benefit. */
export const SNAP_BENEFIT = "snap_benefit_amount";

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

const UNNAMED = "this program gives no answer for some of its results";

/** A rule's name without its file: the API names an output either way. */
const bareName = (id: string) => id.slice(id.lastIndexOf("#") + 1);

/** What a package withholds now. Only the status `partial` says that it
 *  withholds anything: a list left on a ready package counts for nothing. */
export function withheldBy(pkg: PackageState): WithheldOutputs[] {
  if (pkg?.status !== "partial") return [];
  return pkg.withheld && pkg.withheld.length > 0 ? pkg.withheld : [{ outputs: [], reason: UNNAMED }];
}

/** Every reason that applies to an output, by its name or its legal id. */
export function reasonsFor(groups: WithheldOutputs[] | undefined, output: string): string[] {
  const name = bareName(output);
  return [...new Set((groups ?? []).filter(({ outputs }) => outputs.some((id) => bareName(id) === name)).map(({ reason }) => reason))];
}

/** Withheld outputs of several sources as one list: each reason once, with the
 *  bare names it applies to. */
export function joinWithheld(...lists: Array<WithheldOutputs[] | undefined>): WithheldOutputs[] {
  const byReason = new Map<string, Set<string>>();
  for (const { outputs, reason } of lists.flatMap((list) => list ?? [])) {
    const said = reason.trim().replace(/\.$/, "");
    byReason.set(said, new Set([...(byReason.get(said) ?? []), ...outputs.map(bareName)]));
  }
  return [...byReason].map(([reason, outputs]) => ({ outputs: [...outputs], reason }));
}

/** Requested outputs: the ones a package answers for, and the ones it
 *  withholds, with every reason. */
export function splitWithheld(pkg: PackageState, requested: string[]): { answered: string[]; withheld: WithheldOutputs[] } {
  const groups = withheldBy(pkg);
  const answered: string[] = [];
  const withheld: WithheldOutputs[] = [];
  for (const id of requested) {
    const reasons = reasonsFor(groups, id);
    if (reasons.length === 0) answered.push(id);
    else withheld.push(...reasons.map((reason) => ({ outputs: [id], reason })));
  }
  return { answered, withheld: joinWithheld(withheld) };
}

// The API's sentence for each reason: "Outputs a, b are not served by package
// us-az/snap: the reason."
const REFUSAL = /Outputs? (\S+(?:, \S+)*) (?:is|are) not served by package [^\s:]+: (.+?)\.(?=\s+Outputs? \S+(?:, \S+)* (?:is|are) not served by package |\s*$)/g;

/** The reasons in a refusal, with the outputs it names. Where it names none,
 *  the refused request does if it asked for one output alone. */
export function refusalReasons(message: string | null | undefined, asked: string[]): WithheldOutputs[] {
  const named = [...(message ?? "").matchAll(REFUSAL)].map(([, outputs, reason]) => ({ outputs: outputs!.split(", "), reason: reason! }));
  return joinWithheld(named.length > 0 ? named : [{ outputs: asked.length === 1 ? asked : [], reason: message?.trim() || UNNAMED }]);
}

interface Answer {
  outputs: Record<string, unknown>;
  trace?: Array<{ variable: string; rule_id?: string; sources?: string[]; dependencies?: Array<{ variable: string }> }>;
  provenance?: { certificates?: Array<{ variable: string; legal_id?: string }> } | null;
  withheld?: WithheldOutputs[];
}

declare const SETTLED: unique symbol;
/** An answer that `settleRun` has decided. Views take their results from one. */
export type Settled<T> = T & { readonly [SETTLED]: true };

/**
 * Decides, for a whole answer (every batch and retry merged) and the package
 * as it is now, what each result is: its value, or the reasons there is none.
 * A result with a reason keeps no value, no trace step, no mention in another
 * step and no certificate, under any name the package has for it. An answer
 * with nothing withheld comes back as it is.
 */
export function settleRun<T extends Answer>(answer: T, pkg: PackageState): Settled<T> {
  const reasons = joinWithheld(withheldBy(pkg), answer.withheld);
  if (reasons.length === 0) return answer as Settled<T>;
  // Two names for one result: an alias and its rule, a step and its one source.
  const same = [
    ...Object.entries(pkg?.output_aliases ?? {}),
    ...(answer.trace ?? []).flatMap(({ variable, sources }) => (sources?.length === 1 ? [[variable, sources[0]!]] : [])),
    ...(answer.provenance?.certificates ?? []).flatMap(({ variable, legal_id }) => (legal_id ? [[variable, legal_id]] : [])),
  ].map(([a, b]) => [bareName(a!), bareName(b!)] as const);
  const groups = reasons.map(({ outputs, reason }) => {
    const names = new Set(outputs);
    for (let size = -1; size !== names.size; ) {
      size = names.size;
      for (const [a, b] of same) if (names.has(a) || names.has(b)) names.add(a).add(b);
    }
    return { outputs: [...names], reason };
  });
  const held = new Set(groups.flatMap(({ outputs }) => outputs));
  const gives = (id: string) => !held.has(bareName(id));
  return {
    ...answer,
    outputs: Object.fromEntries(Object.entries(answer.outputs).filter(([name]) => gives(name))),
    ...(answer.trace && {
      trace: answer.trace
        .filter(({ variable, rule_id }) => gives(variable) && (rule_id === undefined || gives(rule_id)))
        .map((step) => (step.dependencies ? { ...step, dependencies: step.dependencies.filter(({ variable }) => gives(variable)) } : step)),
    }),
    ...(answer.provenance?.certificates && {
      provenance: { ...answer.provenance, certificates: answer.provenance.certificates.filter(({ variable, legal_id }) => gives(variable) && gives(legal_id ?? variable)) },
    }),
    withheld: groups,
  } as unknown as Settled<T>;
}

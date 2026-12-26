import { reasonsFor, SNAP_BENEFIT, withheldBy, type PackageState } from "./withheld";

/**
 * Inputs whose default in a runtime package is a placeholder, not a value
 * that holds for the visitor. Each starts blank in the Run form, and no run
 * of its program goes out without an answer.
 *
 * An entry holds while the package starts the input at any default. A package
 * that gives it none asks for the answer itself, where a result needs it. An
 * entry rests while the package withholds the result that reads the input: no
 * answer to it would change what a run gives.
 * Delete the entry once a new version of the package has repaired the input:
 * placeholder-inputs.test.ts reads the live package and fails then.
 */
export interface PlaceholderInput {
  jurisdiction: string;
  programId: string;
  name: string;
  /** What the package starts the input at. */
  placeholder: number;
  /** What belongs there, for the visitor. */
  hint: string;
  /** The package's name for the result that reads it. */
  result: string;
}

export const PLACEHOLDER_INPUTS: readonly PlaceholderInput[] = [
  {
    // The one-person maximum for fiscal 2025, used at every household size.
    jurisdiction: "us-az",
    programId: "snap",
    name: "thrifty_food_plan_amount_for_budgetary_unit_size",
    placeholder: 292,
    hint: "The maximum monthly SNAP allotment for the household’s size",
    result: SNAP_BENEFIT,
  },
];

type PackageInputs = NonNullable<PackageState> & {
  entities?: Array<{ inputs?: Array<{ name: string; default?: unknown }> }>;
};

type Inputs = Record<string, unknown> | null;
type SampleRequest = { household?: { facts?: Inputs; entities?: Record<string, Record<string, Inputs> | null> } };

const inputsNamed = (pkg: PackageInputs | null | undefined, name: string) =>
  (pkg?.entities ?? []).flatMap((entity) => (entity.inputs ?? []).filter((input) => input.name === name));

/** The entries that hold for a program, from its package as served. */
export function placeholderInputsOf(
  program: { jurisdiction: string; programId: string },
  pkg: PackageInputs | null | undefined,
): PlaceholderInput[] {
  return PLACEHOLDER_INPUTS.filter((entry) =>
    entry.jurisdiction === program.jurisdiction &&
    entry.programId === program.programId &&
    reasonsFor(withheldBy(pkg), entry.result).length === 0 &&
    inputsNamed(pkg, entry.name).some((input) => input.default != null));
}

/** Whether a package's sample request answers for the input itself, among its
 *  facts or on an entity. The placeholder filled in there is no answer. */
export function sampleAnswers(request: unknown, { name, placeholder }: PlaceholderInput): boolean {
  const household = (request as SampleRequest | null | undefined)?.household;
  return [household?.facts, ...Object.values(household?.entities ?? {}).flatMap((instances) => Object.values(instances ?? {}))]
    .some((inputs) => inputs != null && Object.hasOwn(inputs, name) && typeof inputs[name] === "number" && inputs[name] !== placeholder);
}

/** Why an entry no longer fits its package, or null while it does. */
export function outdatedReason(entry: PlaceholderInput, pkg: PackageInputs | null | undefined): string | null {
  const program = `${entry.jurisdiction}/${entry.programId}`;
  const inputs = inputsNamed(pkg, entry.name);
  if (inputs.length === 0) return `${program} no longer has the input ${entry.name}: delete its entry.`;
  const moved = inputs.find((input) => input.default !== entry.placeholder);
  return moved
    ? `${program} starts ${entry.name} at ${JSON.stringify(moved.default) ?? "nothing"}, not ${entry.placeholder}: read the package, then delete or correct its entry.`
    : null;
}

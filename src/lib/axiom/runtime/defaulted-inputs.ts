import { runtimeProxyGet } from "./api";
import type { InstanceAnswers } from "./relation-roles";

type Answers = Record<string, number | boolean>;

/** An input that the request left out, with the default the runtime put in its
 *  place. `record` names the added person or the instance (a payment) whose
 *  input it is; without it, it is the first person's or the unit's. */
export interface DefaultedInput {
  name: string;
  value: number | boolean | string;
  record?: string;
}

/** Facts that the runtime also puts in inputs of other names, as its own list
 *  has them (SHARED_FACT_SLOTS in axiom-api): sent, they answer those too. */
const ALSO_ANSWERS: Record<string, string[]> = {
  household_size: ["budgetary_unit_participant_count"],
  snap_gross_monthly_income: ["snap_gross_monthly_earned_income", "snap_countable_earned_income", "employee_wages_received", "gross_monthly_income"],
  snap_gross_income: ["snap_gross_monthly_earned_income", "snap_countable_earned_income", "employee_wages_received", "gross_monthly_income"],
  gross_monthly_income: ["snap_gross_monthly_earned_income", "snap_countable_earned_income", "employee_wages_received"],
  monthly_earnings_per_adult: ["snap_gross_monthly_earned_income", "snap_countable_earned_income", "employee_wages_received", "gross_monthly_income"],
  monthly_unearned_income: ["snap_total_monthly_unearned_income", "assistance_payments", "unearned_income"],
  shelter_costs: ["household_shelter_costs_incurred"],
  monthly_shelter_costs: ["household_shelter_costs_incurred", "shelter_costs"],
  pays_separate_heating_or_cooling: [
    "household_incurred_or_anticipated_heating_or_cooling_costs_separate_from_rent_or_mortgage",
    "standard_with_heating_or_cooling_component_available",
  ],
  liquid_resources: ["liquid_resource_current_redemption_rate", "total_household_resources_before_exclusions"],
  age: ["member_age", "student_age"],
  oldest_member_age: ["member_age", "student_age"],
  any_member_elderly_or_disabled: ["snap_member_is_elderly_or_disabled"],
  primary_member_is_us_citizen: ["member_is_us_citizen"],
};

const isAnswered = (answers: Answers, name: string) =>
  Object.hasOwn(answers, name) ||
  Object.entries(ALSO_ANSWERS).some(([fact, names]) => names.includes(name) && Object.hasOwn(answers, fact));

type InputList = Awaited<ReturnType<typeof runtimeProxyGet>>;
const kept = new Map<string, { expires: number; read: Promise<InputList> }>();

/** The runtime's list of a file's inputs. One read serves a minute: a single
 *  run can take several requests, and each read counts against the limit that
 *  all visitors share. A failed read isn't kept. */
export function readInputList(root: string): Promise<InputList> {
  const earlier = kept.get(root);
  if (earlier && earlier.expires > Date.now()) return earlier.read;
  const read = runtimeProxyGet(`/runtime/root-inputs?root=${encodeURIComponent(root)}`, { fresh: true }).then((answer) => {
    if (answer.status !== 200) kept.delete(root);
    return answer;
  });
  if (kept.size >= 100) kept.delete(kept.keys().next().value!);
  kept.set(root, { read, expires: Date.now() + 60_000 });
  return read;
}

/**
 * The inputs a run of one file filled in, by comparing the runtime's list with
 * the answers sent: the runtime fills them in without saying so. Whether a rule
 * then read one can't be told from this. Null when the list can't be read.
 */
export function defaultedInputs(
  list: InputList,
  { facts, people = {}, instances = {} }: { facts: Answers; people?: Record<string, Answers>; instances?: InstanceAnswers }
): DefaultedInput[] | null {
  const data = (list.body as { data?: { inputs?: unknown; instance_kinds?: unknown } } | null)?.data;
  if (list.status !== 200 || !Array.isArray(data?.inputs)) return null;
  const kinds = new Set(
    (Array.isArray(data.instance_kinds) ? data.instance_kinds : []).map((kind) => (kind as { entity?: unknown } | null)?.entity)
  );
  // An answered household size is the number of people the runtime counts:
  // anybody added past it takes no part.
  const size = typeof facts.household_size === "number" ? Math.max(1, Math.floor(facts.household_size)) : Infinity;
  const added = Object.entries(people).slice(0, size - 1);
  const defaulted: DefaultedInput[] = [];
  for (const item of data.inputs as unknown[]) {
    const slot = (item ?? {}) as Record<string, unknown>;
    // The runtime fills in nothing for these.
    if (slot.required || slot.no_default) continue;
    const { name, entity, default: value } = slot;
    if (typeof name !== "string" || (typeof value !== "number" && typeof value !== "boolean" && typeof value !== "string")) return null;
    const records: Array<[string | null, Answers]> = kinds.has(entity)
      ? Object.entries(instances[String(entity)] ?? {})
      : [[null, facts], ...(entity === "Person" ? added : [])];
    for (const [record, answers] of records) {
      if (!isAnswered(answers, name)) defaulted.push({ name, value, ...(record !== null && { record }) });
    }
  }
  return defaulted;
}

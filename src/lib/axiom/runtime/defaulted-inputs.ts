import { inputNameOf, runtimeProxyGet } from "./api";
import { INPUT_NAME_RE } from "./package-questions";
import type { InstanceAnswers, RelationDecl, RoleMembership } from "./relation-roles";
import { rootInputYear, settledRootDefault, type RootInputDefault } from "./root-input-default";

type Answers = Record<string, number | boolean>;

/** An input that the visitor left blank, with the default the runtime put in
 *  its place. `record` names the person or the instance (a payment) whose input
 *  it is; without it, it is the unit's or the only person's. */
export interface DefaultedInput {
  name: string;
  value: number | boolean | string;
  entity: string;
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

export interface InputList {
  inputs: unknown[];
  /** The entity kinds that the request allocates one by one, such as payments. */
  kinds: Set<unknown>;
}

/** The runtime's list of a file's inputs, or null when it can't be read. */
export function inputListOf(answer: { status: number; body: unknown } | undefined): InputList | null {
  const data = (answer?.body as { data?: { inputs?: unknown; instance_kinds?: unknown } } | null | undefined)?.data;
  const kinds = data?.instance_kinds ?? [];
  if (answer?.status !== 200 || !Array.isArray(data?.inputs) || !Array.isArray(kinds)) return null;
  return { inputs: data.inputs, kinds: new Set(kinds.map((kind: { entity?: unknown } | null) => kind?.entity)) };
}

const kept = new Map<string, { expires: number; list: Promise<InputList | null> }>();

/** Reads that list. One read serves a minute: a single run can take several
 *  requests, and each read counts against the limit that all visitors share.
 *  An unreadable list isn't kept. */
export function readInputList(root: string): Promise<InputList | null> {
  const earlier = kept.get(root);
  if (earlier && earlier.expires > Date.now()) return earlier.list;
  const read = async () => inputListOf(await runtimeProxyGet(`/runtime/root-inputs?root=${encodeURIComponent(root)}`, { fresh: true }));
  const list: Promise<InputList | null> = read().catch(() => null).then((readable) => {
    if (!readable && kept.get(root)?.list === list) kept.delete(root);
    return readable;
  });
  if (kept.size >= 100) kept.delete(kept.keys().next().value!);
  kept.set(root, { list, expires: Date.now() + 60_000 });
  return list;
}

/** The list if it is there by `deadline`, else null: it never holds a result back. */
export async function listBy(list: Promise<InputList | null>, deadline: number): Promise<InputList | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
  });
  try {
    return await Promise.race([list, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Only name a value if the raw entry is sound before the form's conversions. */
function slotOf(item: Record<string, unknown>, year: number) {
  const { dtype, entity, default: ordinary, default_when_unmentioned: when } = item;
  if (typeof entity !== "string" || !entity.trim()) return null;
  if ([item.required, item.no_default].some((mark) => mark !== undefined && typeof mark !== "boolean")) return null;
  // The catalog doesn't give the other conditions for a zero. Neither the
  // ordinary number nor zero is certain enough to name under a result.
  if (when === 0) return null;
  if (when !== undefined && (when !== true || dtype !== "bool")) return null;
  if ([item.default_when_unmentioned_from, item.default_when_unmentioned_until]
    .some((bound) => bound != null && !Number.isInteger(bound))) return null;
  const fits = dtype === "bool" ? typeof ordinary === "boolean"
    : dtype === "integer" || dtype === "decimal" ? Number.isFinite(ordinary)
    : (dtype === "text" || dtype === "date") && typeof ordinary === "string";
  if (!fits) return null;
  const value = settledRootDefault(item as RootInputDefault, year);
  return value === undefined ? null : { entity, value };
}

/** A rejected answer still isn't blank. Include aliases, but only those the
 *  runtime fills directly from the answers given. */
function namesIn(record: unknown) {
  const names = record && typeof record === "object" ? Object.keys(record).map(inputNameOf) : [];
  const answered = new Set(names);
  for (const name of names) {
    if (Object.hasOwn(ALSO_ANSWERS, name)) for (const alias of ALSO_ANSWERS[name]!) answered.add(alias);
  }
  return answered;
}

/**
 * Blank inputs that the runtime filled with a default. It doesn't say which, so
 * this compares its list with the request. The answer can be incomplete, and an
 * empty one doesn't mean that nothing was blank: only what is certain is listed.
 */
export function defaultedInputs(
  list: InputList | null,
  { body, facts, people = {}, instances = {}, period, relations, roles }: {
    /** The request as it came. */
    body: { facts?: unknown; people?: unknown; instances?: unknown };
    /** What was sent on. */
    facts: Answers;
    people?: Record<string, Answers>;
    instances?: InstanceAnswers;
    period?: string;
    /** The file's relations, and who belongs to each. Without `roles`, everybody
     *  belongs to the one relation there is. */
    relations: RelationDecl[];
    roles?: RoleMembership;
  }
): DefaultedInput[] {
  if (!list) return [];
  // Keep the catalog in the cache, not the values for a particular run.
  const year = rootInputYear(period);
  // A repeated name needs a sound, matching value for this year in every entry.
  const slots = new Map<string, Array<ReturnType<typeof slotOf>>>();
  for (const item of list.inputs) {
    const slot = (item ?? {}) as Record<string, unknown>;
    if (typeof slot.name !== "string") continue;
    const name = inputNameOf(slot.name);
    if (!INPUT_NAME_RE.test(name)) continue;
    slots.set(name, [...(slots.get(name) ?? []), slotOf(slot, year)]);
  }

  /** Whether the record belongs to every relation of its kind. An added person
   *  needs one; the first person also stands for the unit itself. */
  const takesPart = (kind: string, record: string) => {
    const own = relations.filter((relation) => (kind === "Person" ? relation.personSlot !== undefined : relation.instanceEntity === kind));
    if (own.length === 0) return record === "person_1";
    return !roles || own.every((relation) => roles[relation.legalId]?.includes(record));
  };
  // The runtime counts no more people than an answered household size.
  const sizes = [facts, ...Object.values(people), ...Object.values(instances).flatMap((byKey) => Object.values(byKey))]
    .flatMap((record) => (typeof record.household_size === "number" ? [record.household_size] : []));
  const added = Object.keys(people).slice(0, Math.max(1, Math.floor(Math.min(Infinity, ...sizes))) - 1);
  const several = Object.keys(people).length > 0 || sizes.some((size) => size > 1);
  const flat = namesIn(body.facts);
  const recordsOf = (kind: string): Array<{ record?: string; names: Set<string> }> => {
    if (list.kinds.has(kind)) {
      const given = (body.instances as Record<string, Record<string, unknown>> | undefined)?.[kind];
      return Object.keys(instances[kind] ?? {})
        .filter((record) => takesPart(kind, record))
        .map((record) => ({ record, names: namesIn(given?.[record]) }));
    }
    if (kind !== "Person") return [{ names: flat }];
    return ["person_1", ...added].filter((record) => takesPart(kind, record)).map((record) => ({
      ...(several && { record }),
      names: record === "person_1" ? flat : namesIn((body.people as Record<string, unknown>)[record]),
    }));
  };

  const defaulted: DefaultedInput[] = [];
  const records = new Map<string, ReturnType<typeof recordsOf>>();
  for (const [name, listed] of slots) {
    const first = listed[0];
    if (!first || !listed.every((slot) => slot?.value === first.value)) continue;
    for (const entity of new Set(listed.map((slot) => slot!.entity))) {
      const own = records.get(entity) ?? recordsOf(entity);
      records.set(entity, own);
      for (const { record, names } of own) {
        if (!names.has(name)) defaulted.push({ name, value: first.value, entity, ...(record && { record }) });
      }
    }
  }
  return defaulted;
}

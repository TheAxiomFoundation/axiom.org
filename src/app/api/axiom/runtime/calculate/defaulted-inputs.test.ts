// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compositionScope } from "@/lib/axiom/runtime/composition-readiness";
import { describeRelation } from "@/lib/axiom/runtime/relation-roles";

const { calculate, calculatePackage, getPackage, proxyGet } = vi.hoisted(() => ({
  calculate: vi.fn(),
  calculatePackage: vi.fn(),
  getPackage: vi.fn(),
  proxyGet: vi.fn(),
}));
vi.mock("@/lib/axiom/runtime/api", async (original) => ({
  ...(await original<typeof import("@/lib/axiom/runtime/api")>()),
  isRuntimeApiConfigured: () => true,
  runCalculateRoot: calculate,
  runCalculate: calculatePackage,
  getRuntimePackage: getPackage,
  runtimeProxyGet: proxyGet,
}));
vi.mock("@/lib/axiom/runtime/composition-readiness", () => ({ compositionScope: vi.fn() }));

import { _resetRunRouteState } from "../run/limiter";
import { POST } from "./route";

type Slot = Record<string, unknown>;
const listOf = (inputs: unknown, data: Record<string, unknown> = {}) => ({ status: 200, body: { status: "ok", data: { inputs, ...data } } });
const standard: Slot = { name: "applicable_budget_standard", dtype: "decimal", default: 0, entity: "TanfUnit" };
const student: Slot = { name: "is_student", dtype: "bool", default: false, entity: "Person" };
const temporaryStudent = {
  ...student, default_when_unmentioned: true,
  default_when_unmentioned_from: 2025, default_when_unmentioned_until: 2028,
};
const age: Slot = { name: "age", dtype: "integer", default: 0, entity: "Person" };
const blankStandard = { name: "applicable_budget_standard", value: 0, entity: "TanfUnit" };
const blankStudent = { name: "is_student", value: false, entity: "Person" };
const blankAge = { name: "age", value: 0, entity: "Person" };

// The route keeps a file's list for a minute: every test runs a file of its own.
let root = "";
let files = 0;
const post = async (body: Record<string, unknown>) => {
  _resetRunRouteState();
  const response = await POST(new Request("http://localhost/api/axiom/runtime/calculate", { method: "POST", body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};
const run = (body: Record<string, unknown> = {}) => post({ root, facts: {}, variables: [], ...body });

const relationOf = (name: string, args: string[]) =>
  describeRelation({ name, data_relation: { arity: 2, arguments: args } }, root);
/** One relation of people, which everybody belongs to. */
const withMembers = () =>
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "ready", relations: [relationOf("member_of_tax_unit", ["TaxUnit", "Person"])] });
/** Relations whose members the request names, listed by the runtime as it lists them. */
const withRoles = (inputs: Slot[], ...declared: Array<[string, string[]]>) => {
  const relations = declared.map(([name, args]) => relationOf(name, args));
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "roles_required", relations });
  proxyGet.mockResolvedValue(listOf(inputs, {
    relation_membership: ["convention", "explicit"],
    instance_kinds: relations.flatMap(({ instanceEntity }) => (instanceEntity ? [{ entity: instanceEntity, id_template: "payment:1:{index}" }] : [])),
    relations: relations.map(({ relationId, arguments: args, instanceEntity }) => ({
      name: relationId, slot_entities: args, tuple: ["household:1", instanceEntity ? "payment:1:{index}" : "person:1:{index}"], explicit: true,
    })),
  }));
};
const computed = (allocated?: string[]) => ({
  kind: "ok", result: { outputs: { benefit: 1 }, trace: [] }, relationMembership: "explicit",
  allocatedInstances: allocated ? { Payment: Object.fromEntries(allocated.map((key, index) => [key, `payment:1:${index + 1}`])) } : null,
});

beforeEach(() => {
  root = `us-fl:policies/manual/page-${(files += 1)}`;
  vi.mocked(compositionScope).mockReset().mockResolvedValue({ readiness: "ready", relations: [] });
  calculate.mockReset().mockResolvedValue({ kind: "ok", result: { outputs: { benefit: 1 }, trace: [] } });
  calculatePackage.mockReset();
  getPackage.mockReset();
  proxyGet.mockReset().mockResolvedValue(listOf([standard, student]));
});
afterEach(() => { vi.useRealTimers(); });

it("lists a blank amount and a blank yes-or-no with the values that stood in", async () => {
  const { status, body } = await run();
  expect(status).toBe(200);
  expect(body.outputs).toEqual({ benefit: 1 });
  expect(body.defaulted_inputs).toEqual([blankStandard, blankStudent]);
  expect(proxyGet.mock.calls).toEqual([[`/runtime/root-inputs?root=${encodeURIComponent(root)}`, { fresh: true }]]);
});

it("doesn't list an explicit 0 or an explicit no, and then sends no list", async () => {
  expect((await run({ facts: { applicable_budget_standard: 0 } })).body.defaulted_inputs).toEqual([blankStudent]);
  expect((await run({ facts: { applicable_budget_standard: 0, is_student: false } })).body).not.toHaveProperty("defaulted_inputs");
});

describe("the value a blank counted as in the run's month", () => {
  it("includes both ends of the yes window and uses the ordinary no beside them on the same catalog", async () => {
    proxyGet.mockResolvedValue(listOf([temporaryStudent]));
    const yes = { ...blankStudent, value: true };
    expect((await run({ period: "2024-12" })).body.defaulted_inputs).toEqual([blankStudent]);
    expect((await run({ period: "2025-01" })).body.defaulted_inputs).toEqual([yes]);
    expect((await run({ period: "2027-06" })).body.defaulted_inputs).toEqual([yes]);
    expect((await run({ period: "2028-12" })).body.defaulted_inputs).toEqual([yes]);
    expect((await run({ period: "2029-01" })).body.defaulted_inputs).toEqual([blankStudent]);
    expect(proxyGet).toHaveBeenCalledTimes(1);
  });

  it("uses January 2026 when no month is chosen, without sending a period", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2031-01-01T00:15:00Z"));
    proxyGet.mockResolvedValue(listOf([{
      ...temporaryStudent, default_when_unmentioned_from: 2026, default_when_unmentioned_until: 2026,
    }]));
    const { body } = await run();
    expect(body.period).toBeNull();
    expect(calculate.mock.calls[0]![0]).not.toHaveProperty("period");
    expect(body.defaulted_inputs).toEqual([{ ...blankStudent, value: true }]);
  });

  it("doesn't name a stated false when a blank would count as yes", async () => {
    proxyGet.mockResolvedValue(listOf([temporaryStudent, standard]));
    const { body } = await run({ period: "2026-06", facts: { is_student: false } });
    expect(body.applied).toEqual(["is_student"]);
    expect(body.defaulted_inputs).toEqual([blankStandard]);
  });

  it("omits a conditional zero even when the catalog also lists an ordinary amount", async () => {
    proxyGet.mockResolvedValue(listOf([{ ...standard, default: 3, default_when_unmentioned: 0 }, student]));
    expect((await run({ period: "2026-06" })).body.defaulted_inputs).toEqual([blankStudent]);
  });

  it.each([{ required: true }, { no_default: true }])("leaves an open question out even beside a default and a yes window (%o)", async (mark) => {
    proxyGet.mockResolvedValue(listOf([{ ...temporaryStudent, ...mark }, standard]));
    expect((await run({ period: "2026-06" })).body.defaulted_inputs).toEqual([blankStandard]);
  });

  it("checks repeated names against the values for this month", async () => {
    proxyGet.mockResolvedValue(listOf([temporaryStudent, student, standard]));
    expect((await run({ period: "2028-12" })).body.defaulted_inputs).toEqual([blankStandard]);
    expect((await run({ period: "2029-01" })).body.defaulted_inputs).toEqual([blankStudent, blankStandard]);
  });
});

it("gives 1 for a blank number where the runtime puts 1, never 0 by assumption", async () => {
  // The runtime puts 1 for a size, a count, a divisor and some rates.
  proxyGet.mockResolvedValue(listOf([
    { name: "household_size", dtype: "integer", default: 1, entity: "Household" },
    { name: "months_divisor", dtype: "decimal", default: 1, entity: "Household" },
    standard,
  ]));
  expect((await run()).body.defaulted_inputs).toEqual([
    { name: "household_size", value: 1, entity: "Household" },
    { name: "months_divisor", value: 1, entity: "Household" },
    blankStandard,
  ]);
});

it("gives a default that isn't 0 as it is, and leaves out inputs that are never filled in", async () => {
  proxyGet.mockResolvedValue(listOf([
    { name: "is_resident", dtype: "bool", default: true, entity: "Person" },
    { name: "pay_frequency", dtype: "text", default: "monthly", entity: "Person" },
    { name: "is_dependent", dtype: "bool", required: true, entity: "Person" },
    { name: "poverty_line", dtype: "decimal", no_default: true, entity: "Household" },
  ]));
  expect((await run()).body.defaulted_inputs).toEqual([
    { name: "is_resident", value: true, entity: "Person" },
    { name: "pay_frequency", value: "monthly", entity: "Person" },
  ]);
});

it("counts every person by themselves, person 1 by that name, and the unit's inputs once", async () => {
  withMembers();
  proxyGet.mockResolvedValue(listOf([age, standard, student]));
  const { body } = await run({ facts: { age: 40 }, people: { person_2: { is_student: true }, person_3: {} } });
  expect(body.defaulted_inputs).toEqual([
    { ...blankAge, record: "person_2" },
    { ...blankAge, record: "person_3" },
    blankStandard,
    { ...blankStudent, record: "person_1" },
    { ...blankStudent, record: "person_3" },
  ]);
});

it("doesn't call an input blank that the runtime filled from a fact of another name", async () => {
  proxyGet.mockResolvedValue(listOf([{ ...age, name: "member_age" }, student]));
  expect((await run({ facts: { age: 70 } })).body.defaulted_inputs).toEqual([blankStudent]);
});

describe("lists only what is certain", () => {
  it("leaves out a name that two entities share with different defaults", async () => {
    const rate = { name: "rate", dtype: "decimal" };
    proxyGet.mockResolvedValue(listOf([{ ...rate, default: 1, entity: "Person" }, { ...rate, default: 2, entity: "TaxUnit" }, student]));
    expect((await run()).body.defaulted_inputs).toEqual([blankStudent]);
    // One default for both is certain, for each entity.
    root += "-same";
    proxyGet.mockResolvedValue(listOf([{ ...rate, default: 1, entity: "Person" }, { ...rate, default: 1, entity: "TaxUnit" }]));
    expect((await run()).body.defaulted_inputs).toEqual([{ name: "rate", value: 1, entity: "Person" }, { name: "rate", value: 1, entity: "TaxUnit" }]);
  });

  it("leaves out a person whom the request keeps out of the relation", async () => {
    withRoles([age], ["members", ["TaxUnit", "Person"]]);
    calculate.mockResolvedValue(computed());
    const people = { person_2: {}, person_3: {} };
    const only = await run({ facts: { age: 40 }, people, relations: { [`${root}#members`]: ["person_1"] } });
    expect(only.status).toBe(200);
    expect(only.body).not.toHaveProperty("defaulted_inputs");
    const two = await run({ facts: { age: 40 }, people, relations: { [`${root}#members`]: ["person_1", "person_3"] } });
    expect(two.body.defaulted_inputs).toEqual([{ ...blankAge, record: "person_3" }]);
  });

  it("asks for a place in every relation of people, since the rule may read either", async () => {
    withRoles([age], ["qualifying_child", ["TaxUnit", "Person"]], ["exemption_individual", ["TaxUnit", "Person"]]);
    calculate.mockResolvedValue(computed());
    const { body } = await run({ people: { person_2: {} }, relations: { [`${root}#qualifying_child`]: ["person_2"], [`${root}#exemption_individual`]: ["person_1", "person_2"] } });
    expect(body.defaulted_inputs).toEqual([{ ...blankAge, record: "person_2" }]);
  });

  it("leaves out an added person in a file that relates no people", async () => {
    proxyGet.mockResolvedValue(listOf([age]));
    expect((await run({ facts: { age: 40 }, people: { person_2: {} } })).body).not.toHaveProperty("defaulted_inputs");
  });

  it("leaves out a payment that isn't linked, and counts a linked one by itself, from the list already read", async () => {
    withRoles([{ name: "payment_amount", dtype: "decimal", default: 0, entity: "Payment" }], ["payment_of_tax_unit", ["TaxUnit", "Payment"]]);
    calculate.mockResolvedValue(computed(["payment_1", "payment_2"]));
    const instances = { Payment: { payment_1: { payment_amount: 0 }, payment_2: {} } };
    const linked = await run({ instances, relations: { [`${root}#payment_of_tax_unit`]: ["payment_1", "payment_2"] } });
    expect(linked.body.defaulted_inputs).toEqual([{ name: "payment_amount", value: 0, entity: "Payment", record: "payment_2" }]);
    expect(proxyGet).toHaveBeenCalledTimes(1);
    const unlinked = await run({ instances, relations: { [`${root}#payment_of_tax_unit`]: ["payment_1"] } });
    expect(unlinked.status).toBe(200);
    expect(unlinked.body).not.toHaveProperty("defaulted_inputs");
  });

  it("names nobody for a household size that is larger than the people sent", async () => {
    proxyGet.mockResolvedValue(listOf([age]));
    calculate.mockResolvedValue({ kind: "ok", result: { outputs: { people: 2 }, trace: [{ variable: "people", value: 2 }] } });
    const { status, body } = await run({ facts: { household_size: 2, age: 31 } });
    expect(status).toBe(200);
    expect(body).not.toHaveProperty("defaulted_inputs");
  });

  it("names nobody whom the runtime doesn't count, for a household size smaller than the people sent", async () => {
    withMembers();
    proxyGet.mockResolvedValue(listOf([age]));
    const people = { person_2: {}, person_3: {} };
    expect((await run({ facts: { household_size: 2, age: 40 }, people })).body.defaulted_inputs).toEqual([{ ...blankAge, record: "person_2" }]);
    expect((await run({ facts: { household_size: 0, age: 40 }, people })).body).not.toHaveProperty("defaulted_inputs");
    expect((await run({ facts: { age: 40 }, people: { ...people, person_2: { household_size: 1 } } })).body).not.toHaveProperty("defaulted_inputs");
  });

  it("doesn't call a 65th answer or an answer rejected for its form blank", async () => {
    proxyGet.mockResolvedValue(listOf([{ name: "rents", dtype: "bool", default: false, entity: "Household" }, student]));
    const answers = Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`amount_${index + 1}`, index]));
    const { body } = await run({ facts: { ...answers, rents: true } });
    const sent = (calculate.mock.calls[0]![0] as { facts: Record<string, unknown> }).facts;
    expect(Object.keys(sent)).toHaveLength(65);
    expect(sent.rents).toBe(true);
    expect(body.defaulted_inputs).toEqual([blankStudent]);
    expect((await run({ facts: { rents: "yes" } })).body.defaulted_inputs).toEqual([blankStudent]);
    expect((await run({ facts: { "input.rents": true } })).body.defaulted_inputs).toEqual([blankStudent]);
  });

  it("refuses more than 5,000 answers before looking for blanks", async () => {
    const facts = Object.fromEntries(Array.from({ length: 5000 }, (_, index) => [`amount_${index}`, index]));
    const { status, body } = await run({ facts: { ...facts, is_student: false } });
    expect(status).toBe(422);
    expect(body).toEqual({ error: "too_many_answers", message: "A run takes at most 5000 answers." });
    expect(calculate).not.toHaveBeenCalled();
    expect(proxyGet).not.toHaveBeenCalled();
  });

  it.each([
    ["no entity", { entity: undefined }],
    ["a mark that isn't true or false", { required: "false" }],
    ["a default of another type", { default: "0" }],
    ["an unknown conditional default", { default_when_unmentioned: 1 }],
    ["an invalid year", { default_when_unmentioned_from: "2025" }],
    ["no type", { dtype: undefined }],
    ["no default", { default: undefined }],
  ])("leaves out an input listed with %s, and names the others", async (_, broken) => {
    withMembers();
    proxyGet.mockResolvedValue(listOf([{ ...age, ...broken }, null, "age", standard]));
    const { status, body } = await run({ facts: { age: 40 }, people: { person_2: {} } });
    expect(status).toBe(200);
    expect(body.defaulted_inputs).toEqual([blankStandard]);
  });
});

describe("never lets the list cost the answer", () => {
  it("answers without the list when the request has used up its time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    // 27 seconds for the file's relations and one for the run; the list never comes.
    vi.mocked(compositionScope).mockImplementation(async () => { vi.setSystemTime(start + 27_000); return { readiness: "ready", relations: [] }; });
    calculate.mockImplementation(async () => { vi.setSystemTime(start + 28_000); return { kind: "ok", result: { outputs: { benefit: 1 }, trace: [] } }; });
    proxyGet.mockReturnValue(new Promise(() => {}));
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body.outputs).toEqual({ benefit: 1 });
    expect(body).not.toHaveProperty("defaulted_inputs");
    expect(Date.now() - start).toBe(28_000);
  });

  it("waits only as long as the request has left", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    calculate.mockImplementation(async () => { vi.setSystemTime(start + 24_970); return { kind: "ok", result: { outputs: { benefit: 1 }, trace: [] } }; });
    proxyGet.mockReturnValue(new Promise(() => {}));
    expect((await run()).body).not.toHaveProperty("defaulted_inputs");
  });

  it("waits for a list that comes a little after the result", async () => {
    proxyGet.mockImplementation(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); return listOf([student]); });
    expect((await run()).body.defaulted_inputs).toEqual([blankStudent]);
  });

  it.each([
    ["the read fails", () => Promise.resolve({ status: 502, body: { status: "error", error: { code: "upstream_unreachable" } } })],
    ["the read throws", () => Promise.reject(new Error("down"))],
    ["the answer holds no list", () => Promise.resolve({ status: 200, body: { status: "ok", data: {} } })],
  ])("still gives the result, without a list, when %s", async (_, answer) => {
    proxyGet.mockImplementation(answer);
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body.outputs).toEqual({ benefit: 1 });
    expect(body).not.toHaveProperty("defaulted_inputs");
  });
});

it("keeps a list for the requests of one run, but not one it couldn't read", async () => {
  proxyGet.mockResolvedValueOnce({ status: 502, body: {} }).mockResolvedValueOnce(listOf(null));
  expect((await run()).body).not.toHaveProperty("defaulted_inputs");
  expect((await run()).body).not.toHaveProperty("defaulted_inputs");
  expect((await run()).body.defaulted_inputs).toEqual([blankStandard, blankStudent]);
  expect((await run({ facts: { is_student: true } })).body.defaulted_inputs).toEqual([blankStandard]);
  expect(proxyGet).toHaveBeenCalledTimes(3);
});

it("leaves a refusal as it was", async () => {
  calculate.mockResolvedValue({ kind: "refused", code: "compile_failed", message: "no" });
  expect(await run()).toEqual({ status: 422, body: { error: "compile_failed", message: "no" } });
});

it("leaves a program's answer as it was: no list of its own, and no extra read", async () => {
  getPackage.mockResolvedValue({
    sample_request: { household: { entities: { Household: { "household:1": {} } } } },
    default_outputs: ["benefit"],
    entities: [{ entity: "Household", inputs: [{ name: "household_size", default: 1 }] }],
  });
  calculatePackage.mockResolvedValue({ outputs: { benefit: 1 }, trace: [] });
  const { status, body } = await post({ jurisdiction: "us-co", program_id: "co-snap", values: {} });
  expect(status).toBe(200);
  expect(body).toEqual({ outputs: { benefit: 1 }, trace: [], period: null, provenance: null, applied: [], dropped: [] });
  expect(proxyGet).not.toHaveBeenCalled();
});

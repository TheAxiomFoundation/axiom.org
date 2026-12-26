// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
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
const age: Slot = { name: "age", dtype: "integer", default: 0, entity: "Person" };

// The route keeps a file's list for a minute: every test runs a file of its own.
let root = "";
let files = 0;
const post = async (body: Record<string, unknown>) => {
  _resetRunRouteState();
  const response = await POST(new Request("http://localhost/api/axiom/runtime/calculate", { method: "POST", body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};
const run = (body: Record<string, unknown> = {}) => post({ root, facts: {}, variables: [], ...body });

beforeEach(() => {
  root = `us-fl:policies/manual/page-${(files += 1)}`;
  vi.mocked(compositionScope).mockReset().mockResolvedValue({ readiness: "ready", relations: [] });
  calculate.mockReset().mockResolvedValue({ kind: "ok", result: { outputs: { benefit: 1 }, trace: [] } });
  calculatePackage.mockReset();
  getPackage.mockReset();
  proxyGet.mockReset().mockResolvedValue(listOf([standard, student]));
});

it("lists a blank amount and a blank yes-or-no with the values that stood in", async () => {
  const { status, body } = await run();
  expect(status).toBe(200);
  expect(body.outputs).toEqual({ benefit: 1 });
  expect(body.defaulted_inputs).toEqual([{ name: "applicable_budget_standard", value: 0 }, { name: "is_student", value: false }]);
  expect(proxyGet.mock.calls).toEqual([[`/runtime/root-inputs?root=${encodeURIComponent(root)}`, { fresh: true }]]);
});

it("doesn't list an explicit 0 or an explicit no", async () => {
  expect((await run({ facts: { applicable_budget_standard: 0 } })).body.defaulted_inputs).toEqual([{ name: "is_student", value: false }]);
  expect((await run({ facts: { applicable_budget_standard: 0, is_student: false } })).body.defaulted_inputs).toEqual([]);
});

it("gives 1 for a blank number where the runtime puts 1, never 0 by assumption", async () => {
  // The runtime puts 1 for a size, a count, a divisor and some rates.
  proxyGet.mockResolvedValue(listOf([
    { name: "household_size", dtype: "integer", default: 1, entity: "Household" },
    { name: "months_divisor", dtype: "decimal", default: 1, entity: "Household" },
    standard,
  ]));
  expect((await run()).body.defaulted_inputs).toEqual([
    { name: "household_size", value: 1 },
    { name: "months_divisor", value: 1 },
    { name: "applicable_budget_standard", value: 0 },
  ]);
  expect((await run({ facts: { household_size: 1 } })).body.defaulted_inputs).not.toContainEqual({ name: "household_size", value: 1 });
});

it("gives a default that isn't 0 as it is, and leaves out inputs that are never filled in", async () => {
  proxyGet.mockResolvedValue(listOf([
    { name: "household_size", dtype: "integer", default: 1, entity: "Household" },
    { name: "is_resident", dtype: "bool", default: true, entity: "Person" },
    { name: "pay_frequency", dtype: "text", default: "monthly", entity: "Person" },
    { name: "is_dependent", dtype: "bool", required: true, entity: "Person" },
    { name: "poverty_line", dtype: "decimal", no_default: true, entity: "Household" },
  ]));
  expect((await run()).body.defaulted_inputs).toEqual([
    { name: "household_size", value: 1 },
    { name: "is_resident", value: true },
    { name: "pay_frequency", value: "monthly" },
  ]);
});

it("counts every added person by themselves, and the unit's inputs once", async () => {
  proxyGet.mockResolvedValue(listOf([age, standard, student]));
  const { body } = await run({ facts: { age: 40, applicable_budget_standard: 303 }, people: { person_2: { is_student: true }, person_3: {} } });
  expect(body.defaulted_inputs).toEqual([
    { name: "age", value: 0, record: "person_2" },
    { name: "age", value: 0, record: "person_3" },
    { name: "is_student", value: false },
    { name: "is_student", value: false, record: "person_3" },
  ]);
});

it("names nobody whom the runtime doesn't count", async () => {
  proxyGet.mockResolvedValue(listOf([age]));
  const people = { person_2: {}, person_3: {} };
  expect((await run({ facts: { household_size: 2, age: 40 }, people })).body.defaulted_inputs).toEqual([{ name: "age", value: 0, record: "person_2" }]);
  expect((await run({ facts: { household_size: 0, age: 40 }, people })).body.defaulted_inputs).toEqual([]);
});

it("counts every payment by itself, from the list it has already read", async () => {
  const relation = (name: string, args: string[]) =>
    describeRelation({ name, kind: "data_relation", data_relation: { arity: 2, arguments: args } }, root);
  const relations = [relation("payment_of_tax_unit", ["TaxUnit", "Payment"])];
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "roles_required", relations });
  proxyGet.mockResolvedValue(listOf([{ name: "payment_amount", dtype: "decimal", default: 0, entity: "Payment" }], {
    relation_membership: ["convention", "explicit"],
    instance_kinds: [{ entity: "Payment", id_template: "payment:1:{index}" }],
    relations: [{ name: relations[0]!.relationId, slot_entities: ["TaxUnit", "Payment"], tuple: ["household:1", "payment:1:{index}"], explicit: true }],
  }));
  const allocated = (...keys: string[]) => calculate.mockResolvedValueOnce({
    kind: "ok", result: { outputs: {}, trace: [] }, relationMembership: "explicit",
    allocatedInstances: { Payment: Object.fromEntries(keys.map((key, index) => [key, `payment:1:${index + 1}`])) },
  });
  allocated("payment_1", "payment_2");
  const roles = { [`${root}#payment_of_tax_unit`]: ["payment_1", "payment_2"] };
  const paid = await run({ relations: roles, instances: { Payment: { payment_1: { payment_amount: 0 }, payment_2: {} } } });
  expect(paid.body.defaulted_inputs).toEqual([{ name: "payment_amount", value: 0, record: "payment_2" }]);
  expect(proxyGet).toHaveBeenCalledTimes(1);
  // No payment, so no payment's amount was filled in.
  allocated();
  const none = await run({ relations: { [`${root}#payment_of_tax_unit`]: [] } });
  expect(none.body.defaulted_inputs).toEqual([]);
});

it("doesn't call an input blank that the runtime filled from a fact of another name", async () => {
  proxyGet.mockResolvedValue(listOf([{ ...age, name: "member_age" }, student]));
  expect((await run({ facts: { age: 70 } })).body.defaulted_inputs).toEqual([{ name: "is_student", value: false }]);
});

it.each([
  ["the read fails", { status: 502, body: { status: "error", error: { code: "upstream_unreachable" } } }],
  ["the answer holds no list", { status: 200, body: { status: "ok", data: {} } }],
  ["an input has neither a default nor a mark", listOf([standard, { name: "is_student", dtype: "bool", entity: "Person" }])],
])("still gives the result, without a list, when %s", async (_, answer) => {
  proxyGet.mockResolvedValue(answer);
  const { status, body } = await run();
  expect(status).toBe(200);
  expect(body.outputs).toEqual({ benefit: 1 });
  expect(body).not.toHaveProperty("defaulted_inputs");
});

it("reads the list once for the requests of one run, and again after a failed read", async () => {
  proxyGet.mockResolvedValueOnce({ status: 502, body: {} });
  expect((await run()).body).not.toHaveProperty("defaulted_inputs");
  expect((await run()).body).toHaveProperty("defaulted_inputs");
  expect((await run({ facts: { is_student: true } })).body.defaulted_inputs).toEqual([{ name: "applicable_budget_standard", value: 0 }]);
  expect(proxyGet).toHaveBeenCalledTimes(2);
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

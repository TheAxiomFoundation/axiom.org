import { describe, it, expect } from "vitest";
import { buildRunRequestBody, mergeRunBatches, scenarioKey, traceRootIds, classifyRunRefusal, stoppedAtOneRule, stoppedAtZeroMessage, unansweredPlaceholderMessage } from "./run-request";
import type { ProgramGraph, RuleNode } from "./types";

describe("buildRunRequestBody", () => {
  it("compose mode: per-request instances travel whole, an empty kind included", () => {
    const body = buildRunRequestBody(
      "us:statutes/26/22",
      null,
      { adjusted_gross_income: 8500 },
      ["elderly_disabled_credit"],
      {},
      { "us:statutes/26/22#section_22_payment_of_tax_unit": ["payment_1"] },
      { Payment: { payment_1: { payment_amount: 1000 } } },
    );
    expect(body).toEqual({
      root: "us:statutes/26/22",
      facts: { adjusted_gross_income: 8500 },
      relations: { "us:statutes/26/22#section_22_payment_of_tax_unit": ["payment_1"] },
      instances: { Payment: { payment_1: { payment_amount: 1000 } } },
      variables: ["elderly_disabled_credit"],
    });
    expect(buildRunRequestBody("us:statutes/26/22", null, {}, [], undefined, {}, { Payment: {} })).toMatchObject({ instances: { Payment: {} } });
    expect(buildRunRequestBody("us:statutes/26/22", null, {}, [], undefined, undefined, {})).not.toHaveProperty("instances");
  });

  it("compose mode: typed values travel verbatim as facts on the root shape", () => {
    const body = buildRunRequestBody(
      "us-co:regulations/10-ccr-2506-1/4.410#some_rule",
      { jurisdiction: "us-co", programId: "co-snap" },
      { household_vehicle_resource_value: 500, household_occupies_home: true },
      ["countable_resources"]
    );
    expect(body).toEqual({
      root: "us-co:regulations/10-ccr-2506-1/4.410",
      facts: {
        household_vehicle_resource_value: 500,
        household_occupies_home: true,
      },
      variables: ["countable_resources"],
    });
  });

  it("compose mode: extra members ride as people; empty people is omitted", () => {
    const withPeople = buildRunRequestBody(
      "us:statutes/26/32",
      null,
      { age: 40 },
      ["eitc"],
      { person_2: { age: 38 }, person_3: {} }
    );
    expect(withPeople).toEqual({
      root: "us:statutes/26/32",
      facts: { age: 40 },
      people: { person_2: { age: 38 }, person_3: {} },
      variables: ["eitc"],
    });
    // Single-filer runs must send the exact pre-people shape — older
    // upstreams feature-detect on it.
    const solo = buildRunRequestBody(
      "us:statutes/26/32",
      null,
      { age: 40 },
      ["eitc"],
      {}
    );
    expect(solo).toEqual({
      root: "us:statutes/26/32",
      facts: { age: 40 },
      variables: ["eitc"],
    });
  });

  it("compose mode: explicit relation roles travel whole, empty answers included", () => {
    const roles = { "us:statutes/26/32#qualifying_child_of_tax_unit": ["person_2"], "us:statutes/26/151#senior_deduction_individual_of_tax_unit": [] };
    expect(buildRunRequestBody("us:statutes/26/32#eitc", null, {}, ["eitc"], {}, roles)).toEqual({
      root: "us:statutes/26/32",
      facts: {},
      relations: roles,
      variables: ["eitc"],
    });
    // Program coordinates never carry roles.
    expect(buildRunRequestBody(null, { jurisdiction: "us", programId: "fiit" }, {}, [], {}, roles)).not.toHaveProperty("relations");
  });

  it("program mode keeps coordinates and values", () => {
    const body = buildRunRequestBody(
      null,
      { jurisdiction: "us-ny", programId: "snap" },
      { household_size: 3 },
      []
    );
    expect(body).toEqual({
      jurisdiction: "us-ny",
      program_id: "snap",
      values: { household_size: 3 },
      variables: [],
    });
  });
});

describe("buildRunRequestBody period", () => {
  it("sends the month a composed run computes", () => {
    expect(
      buildRunRequestBody("us:statutes/42/1396a/xx", null, { age: 30 }, ["out"], undefined, undefined, undefined, "2027-01"),
    ).toEqual({ root: "us:statutes/42/1396a/xx", facts: { age: 30 }, period: "2027-01", variables: ["out"] });
  });

  it("leaves the period out when none is set, so the runtime picks its default", () => {
    expect(buildRunRequestBody("us:statutes/42/1396a/xx", null, {}, [], undefined, undefined, undefined, null)).toEqual({
      root: "us:statutes/42/1396a/xx",
      facts: {},
      variables: [],
    });
  });

  it("keeps package programs on their own coordinates", () => {
    expect(
      buildRunRequestBody(null, { jurisdiction: "us-co", programId: "snap" }, {}, [], undefined, undefined, undefined, "2027-01"),
    ).not.toHaveProperty("period");
  });
});

describe("scenarioKey (explicit runs only — edits mark staleness)", () => {
  it("treats a different month as a different run, and no month as before", () => {
    expect(scenarioKey({ a: 1 }, "2027-01")).not.toBe(scenarioKey({ a: 1 }, "2027-02"));
    expect(scenarioKey({ a: 1 }, "2027-01")).not.toBe(scenarioKey({ a: 1 }));
    expect(scenarioKey({ a: 1 }, null)).toBe(scenarioKey({ a: 1 }));
  });

  it("ignores insertion order, catches value and key changes", () => {
    expect(
      scenarioKey({ household_size: 2, member_age: 40 }),
    ).toBe(scenarioKey({ member_age: 40, household_size: 2 }));
    expect(scenarioKey({ household_size: 2 })).not.toBe(
      scenarioKey({ household_size: 3 }),
    );
    expect(scenarioKey({ household_size: 2 })).not.toBe(
      scenarioKey({ household_size: 2, member_age: 40 }),
    );
    expect(scenarioKey({})).toBe(scenarioKey({}));
  });

  it("distinguishes boolean flips", () => {
    expect(scenarioKey({ occupies_home: true })).not.toBe(
      scenarioKey({ occupies_home: false }),
    );
  });
});

describe("traceRootIds", () => {
  const rule = (name: string, kind: string, ruleDeps: string[] = []): RuleNode => ({
    legalId: `snap#${name}`, name, fileLegalId: "snap", kind, entity: "Household", dtype: null,
    period: null, unit: null, source: null, ruleDeps, inputDeps: [], relationDeps: [],
  });
  it("starts from the served graph's tops when the terminal list is empty", () => {
    // A served SNAP graph is pruned to what its outputs exercise; the
    // API's terminal list comes back empty, and walking only from it
    // asked the engine to trace nothing.
    const graph: ProgramGraph = {
      rules: [
        rule("snap_allotment", "derived", ["snap#snap_maximum_allotment", "snap#snap_net_income"]),
        rule("snap_maximum_allotment", "derived", ["snap#snap_maximum_allotment_table"]),
        rule("snap_net_income", "derived"),
        rule("snap_standard_deduction", "derived"),
        rule("snap_maximum_allotment_table", "parameter"),
      ],
      inputs: [], relations: [], ownOutputs: [], terminalOutputs: [],
    };
    expect(traceRootIds(graph)).toEqual(["snap#snap_allotment", "snap#snap_standard_deduction"]);
  });

  it("keeps declared terminal outputs first and never repeats one", () => {
    const graph: ProgramGraph = {
      rules: [rule("benefit", "derived", ["snap#helper"]), rule("helper", "derived")],
      inputs: [], relations: [], ownOutputs: [], terminalOutputs: ["snap#benefit", "snap#declared_only"],
    };
    expect(traceRootIds(graph)).toEqual(["snap#benefit", "snap#declared_only"]);
  });
});

describe("mergeRunBatches", () => {
  it("adds the overflow batch's trace without overriding the primary", () => {
    const primary = {
      outputs: { snap_allotment: 298 },
      trace: [{ variable: "snap_allotment", value: 298 }, { variable: "snap_net_income", value: 0 }],
      provenance: null,
    };
    const merged = mergeRunBatches(primary, {
      outputs: { snap_allotment: 999, snap_asset_limit: 3000 },
      trace: [{ variable: "snap_net_income", value: 1 }, { variable: "snap_asset_limit", value: 3000 }],
    });
    expect(merged.outputs).toEqual({ snap_allotment: 298, snap_asset_limit: 3000 });
    expect(merged.trace.map((entry) => [entry.variable, entry.value])).toEqual([
      ["snap_allotment", 298],
      ["snap_net_income", 0],
      ["snap_asset_limit", 3000],
    ]);
    expect(merged.provenance).toBeNull();
  });

  it("keeps output certificates with the batch that supplied each merged value", () => {
    const certificate = (variable: string, file: string) => ({
      variable, legal_id: `${file}#${variable}`, certificate_id: file, claim: "computed",
    });
    const primary = {
      outputs: { shared: false, bare_primary: false }, trace: [],
      provenance: { certificates: [certificate("shared", "primary"), certificate("bare_extra", "primary")] },
    };
    const extra = {
      outputs: { shared: true, bare_primary: true, bare_extra: true, certified_extra: true }, trace: [],
      provenance: { certificates: [certificate("shared", "extra"), certificate("bare_primary", "extra"), certificate("certified_extra", "extra")] },
    };
    const merged = mergeRunBatches(primary, extra);
    expect(merged.outputs).toEqual({ shared: false, bare_primary: false, bare_extra: true, certified_extra: true });
    expect(merged.provenance?.certificates).toEqual([certificate("shared", "primary"), certificate("certified_extra", "extra")]);
  });
});

describe("classifyRunRefusal", () => {
  it("keeps Run for refusals the user can fix by editing the household or roles", () => {
    for (const code of ["invalid_household", "missing_input", "relation_roles_required", "unknown_member", "unknown_relation", "too_many_answers", "withheld_output"]) {
      expect(classifyRunRefusal(code)).toBe("user_fixable");
    }
  });
  it("retries runtime errors through chunk probing and blocks scope-level refusals", () => {
    expect(classifyRunRefusal("runtime_error")).toBe("retry");
    for (const code of ["compile_failed", "closure_incomplete", "relationships_unsupported", "uncertified_node", undefined]) {
      expect(classifyRunRefusal(code)).toBe("scope_blocked");
    }
  });
});

it("keeps the defaults both batches list", () => {
  const batch = (...names: string[]) => ({ outputs: {}, trace: [], defaulted_inputs: names.map((name) => ({ name, value: 0 })) });
  expect(mergeRunBatches(batch("rent"), batch("age")).defaulted_inputs?.map(({ name }) => name)).toEqual(["rent", "age"]);
  expect(mergeRunBatches({ outputs: {}, trace: [] }, { outputs: {}, trace: [] })).not.toHaveProperty("defaulted_inputs");
});

it("keeps each reason once when both batches bring it", () => {
  const group = (reason: string) => ({ outputs: ["benefit_amount"], reason });
  const batch = (...reasons: string[]) => ({ outputs: {}, trace: [], withheld: reasons.map(group) });
  expect(mergeRunBatches(batch("a", "b"), batch("b", "c")).withheld).toEqual([group("a"), group("b"), group("c")]);
  expect(mergeRunBatches({ outputs: {}, trace: [] }, { outputs: {}, trace: [] })).not.toHaveProperty("withheld");
});

it("asks for each missing answer once, with what belongs there", () => {
  const count = { name: "child_count", hint: "Enter a number", answer: undefined };
  expect(unansweredPlaceholderMessage([])).toBeNull();
  expect(unansweredPlaceholderMessage([{ ...count, answer: 0 }])).toBeNull();
  expect(unansweredPlaceholderMessage([count, { ...count, name: "months", of: "Person 2", answer: Number.NaN }, { name: "maximum", hint: "The amount", answer: undefined }]))
    .toBe("Answer this before you run: Child Count, Months of Person 2 (enter a number), Maximum (the amount).");
});

it("names the zeros where a 0 stops the run, and nothing else", () => {
  const count = { name: "household_size", hint: "", answer: 0 }, months = { name: "months", hint: "", of: "Person 2", answer: 0 };
  const table = "parameter `need` has no value for key `0` at 2026-01-01";
  expect(stoppedAtZeroMessage([count, { ...months, answer: 12 }], table)).toBe("This can't be calculated with 0 for Household Size. Enter another number and run again.");
  expect(stoppedAtZeroMessage([count, months], "division by zero")).toBe("This can't be calculated with 0 for one of these: Household Size, Months of Person 2. Enter another number and run again.");
  const words = "The need table has no entry for 0 in January 2026. Its keys range from 1 to 10.";
  expect(stoppedAtZeroMessage([count], words)).toBe(stoppedAtZeroMessage([count], table));
  for (const message of [words.replace("for 0 in", "for 10 in"), "unknown derived output: need", "parameter `need` has no value for key `12` at 2026-01-01", null, undefined]) expect(stoppedAtZeroMessage([count], message)).toBeNull();
  expect(stoppedAtZeroMessage([{ ...count, answer: 1 }, { ...months, answer: undefined }], "division by zero")).toBeNull();
});

it.each([
  ["We can't give this yet: one of its rules is about a person and reads `x`, which isn't a fact about a person, in a way that we can't calculate.", true],
  ["The need table has no entry for 12 in January 2026. Its keys range from 1 to 10.", true],
  ["We don't have the amount this request needs for January 2026.", true],
  ["We don't have all the amounts that this request needs for January 2026.", false],
  ["We can't give this yet: these rules use `x` for a person and for something else, and they can't take two different values for it.", false],
  ["We can't say yet who gets SSI or how much: our rules for it aren't complete.", false]
])("knows a refusal about one rule by its words (%s)", (message, one) => {
  expect(stoppedAtOneRule("withheld_output", message)).toBe(one ? message : null);
  expect(stoppedAtOneRule("invalid_household", message)).toBeNull();
  expect(stoppedAtOneRule("withheld_output", null)).toBeNull();
});

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/axiom/runtime/composition-readiness", () => ({ compositionScope: vi.fn() }));

import { _resetRuntimeApiCache } from "@/lib/axiom/runtime/api";
import { _resetRunRouteState } from "../run/limiter";
import { POST } from "./route";

type Facts = Record<string, number | boolean>;
type Package = { key: string; period: string; facts: Facts; entities: Record<string, { id: string; inputs: Facts }> };

// Made-up packages under the names the app runs: a sample with facts of its
// own, and inputs whose defaults aren't all zero or false.
const snap = (key: string): Package => ({
  key, period: "2026-01",
  facts: { household_size: 4, monthly_rent: 700 },
  entities: {
    Household: { id: "unit_a", inputs: { household_size: 1, monthly_rent: 0 } },
    Person: { id: "member_a", inputs: { member_age: 21, is_student: false } },
  },
});
const packages: Package[] = [
  ...["us-co/co-snap", "us-ny/snap", "us-ca/snap", "us-az/snap"].map(snap),
  {
    key: "ca/canada-workers-benefit", period: "2025",
    facts: { working_income: 500 },
    entities: { Household: { id: "unit_a", inputs: {} }, Family: { id: "unit_a", inputs: { working_income: 0 } } },
  },
];

const detailOf = ({ key, period, facts, entities }: Package, household: Record<string, unknown> = {}) => ({
  default_period: period,
  default_outputs: ["answer"],
  entities: Object.entries(entities).map(([entity, { inputs }]) => ({
    entity,
    inputs: Object.entries(inputs).map(([name, value]) => ({ name, default: value })),
  })),
  sample_request: {
    program_id: key.split("/")[1],
    jurisdiction: key.split("/")[0],
    household: {
      period,
      facts,
      entities: Object.fromEntries(Object.entries(entities).map(([entity, { id, inputs }]) => [entity, { [id]: { ...inputs } }])),
      ...household,
    },
    variables: ["answer"],
  },
});

/** Serves the package and `answer`; returns the calculate bodies sent. */
function serve(detail: unknown, answer: () => Response = () => Response.json({ status: "ok", data: { outputs: { answer: 1 } } })) {
  const sent: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/calculate")) return Response.json({ status: "ok", data: { package: detail } });
    sent.push(JSON.parse(String(init?.body)));
    return answer();
  });
  return sent;
}

const run = (key: string, values: unknown) => POST(new Request("http://localhost/api/axiom/runtime/calculate", {
  method: "POST",
  body: JSON.stringify({ jurisdiction: key.split("/")[0], program_id: key.split("/")[1], values, variables: ["traced"] }),
}));

beforeEach(() => {
  vi.stubEnv("AXIOM_RUNTIME_API_BASE", "http://runtime.test/v1");
  _resetRunRouteState();
  _resetRuntimeApiCache();
});

describe.each(packages)("a run of $key", (pkg) => {
  const blank = Object.fromEntries(Object.entries(pkg.entities).map(([entity, { id }]) => [entity, { [id]: {} }]));

  it("sends no fact when nothing is answered", async () => {
    const sent = serve(detailOf(pkg));
    expect((await run(pkg.key, {})).status).toBe(200);
    expect(sent).toEqual([{
      jurisdiction: pkg.key.split("/")[0],
      program_id: pkg.key.split("/")[1],
      household: { period: pkg.period, entities: blank },
      variables: ["answer", "traced"],
    }]);
  });

  it("sends an answer, and nothing beside it", async () => {
    const sent = serve(detailOf(pkg));
    const [entity, { id, inputs }] = Object.entries(pkg.entities).find(([, { inputs }]) => Object.keys(inputs).length > 0)!;
    const [name] = Object.keys(inputs);
    expect(await (await run(pkg.key, { [name!]: 5 })).json()).toMatchObject({ applied: [name], dropped: [] });
    expect(sent[0]!.household).toEqual({ period: pkg.period, entities: { ...blank, [entity]: { [id]: { [name!]: 5 } } } });
  });
});

it("keeps the sample's instances and relations, and no fact of any of them", async () => {
  const relations = [{ name: "member_of_household", tuples: [["member_a", "unit_a"]] }];
  const sent = serve(detailOf(packages[0]!, {
    relations,
    people: { person_1: { member_age: 42 } },
    spm_units: { unit_1: { household_size: 2 } },
    entities: { Household: { "unit_a": { household_size: 2 } }, Person: { "member_a": { member_age: 42 }, "member_b": { member_age: 9 } } },
  }));
  await run("us-co/co-snap", { member_age: 70 });
  expect(sent[0]!.household).toEqual({
    period: "2026-01",
    relations,
    entities: { Household: { "unit_a": {} }, Person: { "member_a": { member_age: 70 }, "member_b": { member_age: 70 } } },
  });
});

it("doesn't take an unanswered input named like an object member for an answer", async () => {
  const detail = detailOf({ ...packages[0]!, entities: { Person: { id: "member_a", inputs: { constructor: 0 } as unknown as Facts } } });
  serve(detail);
  expect(await (await run("us-co/co-snap", {})).json()).toMatchObject({ applied: [] });
});

describe("a question of the package", () => {
  const name = "lives_on_a_boat";
  const pkg = packages.find(({ key }) => key === "us-ny/snap")!;
  const questions = [{ name, entity: "Household", ask: "Does the household live on a boat?" }];

  it.each([true, false])("passes the answer %s on under its entity", async (answer) => {
    const sent = serve({ ...detailOf(pkg), questions });
    expect(await (await run(pkg.key, { [name]: answer, member_age: 70 })).json()).toMatchObject({ applied: ["member_age", name], dropped: [] });
    expect(sent[0]!.household).toEqual({ period: pkg.period, entities: { Household: { unit_a: { [name]: answer } }, Person: { member_a: { member_age: 70 } } } });
  });

  it("sends nothing for one that nobody answered", async () => {
    const sent = serve({ ...detailOf(pkg), questions });
    expect(await (await run(pkg.key, {})).json()).toMatchObject({ applied: [], dropped: [] });
    expect(sent[0]!.household).toEqual({ period: pkg.period, entities: { Household: { unit_a: {} }, Person: { member_a: {} } } });
  });

  it("has one place where the package lists it among its inputs, too", async () => {
    const sent = serve({ ...detailOf(pkg), questions: [{ ...questions[0]!, name: "is_student" }] });
    expect(await (await run(pkg.key, { is_student: true })).json()).toMatchObject({ applied: ["is_student"], dropped: [] });
    expect(sent[0]!.household).toEqual({ period: pkg.period, entities: { Household: { unit_a: {} }, Person: { member_a: { is_student: true } } } });
  });

  it.each([
    ["only the sample has the entity", "Boat", { entities: { Household: { unit_a: {} }, Boat: { boat_a: {} } } }],
    ["the sample has no instance of the entity", "Household", { entities: { Household: {}, Person: { member_a: {} } } }],
  ])("isn't listed as applied where %s", async (_, entity, household) => {
    const sent = serve({ ...detailOf(pkg, household), questions: [{ ...questions[0]!, entity }] });
    expect(await (await run(pkg.key, { [name]: false })).json()).toMatchObject({ applied: [], dropped: [name] });
    expect(JSON.stringify(sent)).not.toContain(name);
  });

  it("isn't known where the package doesn't ask it", async () => {
    const sent = serve(detailOf(pkg));
    expect(await (await run(pkg.key, { [name]: true })).json()).toMatchObject({ applied: [], dropped: [name] });
    expect(sent[0]!.household).toEqual({ period: pkg.period, entities: { Household: { unit_a: {} }, Person: { member_a: {} } } });
  });
});

const refusal = (message: string) => () => Response.json({ status: "error", error: { code: "missing_input", message } }, { status: 422 });

it.each([
  ["Input household_size is missing.", ["household_size"]],
  ["Input us:made/up#input.household_size is missing.", ["household_size"]],
  ["Something else.", []],
])("names the input the program can't run without: %s", async (message, inputs) => {
  const sent = serve(detailOf(packages[0]!), refusal(message));
  const response = await run("us-co/co-snap", {});
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "missing_input", inputs });
  // Nothing was filled in to try again.
  expect(sent).toHaveLength(1);
});

it("says which version it ran, beside a result and beside a missing fact", async () => {
  const detail = { ...detailOf(packages[0]!), package_version: "2" };
  const sent = serve(detail, () => Response.json({ status: "ok", data: { outputs: { answer: 1 }, package_version: "2" } }));
  expect(await (await run("us-co/co-snap", {})).json()).toMatchObject({ outputs: { answer: 1 }, package_version: "2" });
  expect(sent[0]).toMatchObject({ package_version: "2" });
  serve(detail, refusal("Input household_size is missing."));
  expect(await (await run("us-co/co-snap", {})).json()).toEqual({ error: "missing_input", inputs: ["household_size"], package_version: "2" });
});

describe("a household larger than the sample's", () => {
  const counted = (no_default: boolean) => {
    const detail = detailOf(packages[0]!, { entities: { Household: { "household:1": {} }, Person: { "person:1:1": {}, "person:1:2": {} } } });
    return { ...detail, entities: [
      { entity: "Household", inputs: [{ name: "household_size", no_default: true }] },
      { entity: "Person", id_template: "person:1:{index}", count_from: "household_size",
        inputs: [{ name: "is_student", ...(no_default ? { no_default } : { default: false }) }, { name: "member_age", default: 30 }] },
    ] };
  };
  const people = async (detail: unknown, values: Record<string, unknown>) => {
    const sent = serve(detail);
    await run("us-co/co-snap", values);
    return (sent[0]!.household as { entities: Record<string, unknown> }).entities.Person;
  };
  const answered = { is_student: false };

  it("gives each member an answer that has no default", async () => {
    expect(await people(counted(true), { household_size: 4, is_student: false })).toEqual({
      "person:1:1": answered, "person:1:2": answered, "person:1:3": answered, "person:1:4": answered,
    });
  });
  it("goes up to fifty members", async () => {
    expect(Object.keys(await people(counted(true), { household_size: 50, is_student: false }) as object)).toHaveLength(50);
  });
  it.each<[string, boolean, Record<string, unknown>]>([
    ["where every member input has a default", false, { household_size: 4, is_student: false }],
    ["where the size is not stated", true, { is_student: false }],
    ["for a size past the bound", true, { household_size: 51, is_student: false }],
    ["for a smaller household", true, { household_size: 1, is_student: false }],
  ])("adds no member %s", async (_, noDefault, values) => {
    expect(await people(counted(noDefault), values)).toEqual({ "person:1:1": answered, "person:1:2": answered });
  });
  it("adds no member while no such answer is stated", async () => {
    expect(await people(counted(true), { household_size: 4, member_age: 9 })).toEqual({ "person:1:1": { member_age: 9 }, "person:1:2": { member_age: 9 } });
  });
});

it("says which version it is of where the package's placeholder stops the run", async () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  serve({ ...detailOf({ ...snap("us-az/snap"), entities: { Household: { id: "unit_a", inputs: { [name]: 292 } } } }), package_version: "2" });
  expect(await (await run("us-az/snap", {})).json()).toEqual({ error: "missing_input", inputs: [name], package_version: "2" });
});

it("says which version it is of where only the answer shows that the placeholder was used", async () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  const rule = "na_regular_month_allotment";
  const withheld = [{ outputs: ["eligible_benefit_amount_before_recoupment_or_proration", "benefit_amount_after_allotment_test", rule], reason: "The benefit waits." }];
  serve(
    { ...detailOf(snap("us-az/snap")), entities: [{ entity: "Household", inputs: [{ name, default: 292 }] }], status: "partial", withheld, package_version: "2" },
    () => Response.json({ status: "ok", data: { outputs: { [rule]: 292 }, package_version: "2" } }),
  );
  const response = await run("us-az/snap", {});
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "missing_input", inputs: [name], package_version: "2" });
});

it("passes on the defaults the runtime lists", async () => {
  const defaulted_inputs = [{ name: "us:made/up#input.member_age", value: 21 }, { name: "monthly_rent", value: 0 }];
  serve(detailOf(packages[0]!), () => Response.json({ status: "ok", data: { outputs: { answer: 1 }, defaulted_inputs } }));
  expect(await (await run("us-co/co-snap", {})).json()).toMatchObject({
    defaulted_inputs: [{ name: "member_age", value: 21 }, { name: "monthly_rent", value: 0 }],
  });
});

it("refuses an Arizona run that leaves the food plan amount to the package's placeholder", async () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  const withPlaceholder = (key: string) => detailOf({ ...snap(key), entities: { Household: { id: "unit_a", inputs: { [name]: 292 } } } });
  const sent = serve(withPlaceholder("us-az/snap"));
  for (const values of [{}, { [name]: true }]) {
    const response = await run("us-az/snap", values);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "missing_input", inputs: [name] });
  }
  expect(sent).toHaveLength(0);
  expect((await run("us-az/snap", { [name]: 298 })).status).toBe(200);
  expect(sent).toHaveLength(1);
});

it("finds Arizona's answer behind many others", async () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  const others = Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`other_${index}`, 1]));
  const sent = serve(detailOf({ ...snap("us-az/snap"), entities: { Household: { id: "unit_a", inputs: { ...others, [name]: 292 } } } }));
  expect((await run("us-az/snap", { ...others, [name]: 298 })).status).toBe(200);
  expect(sent[0]).toMatchObject({ household: { entities: { Household: { unit_a: { [name]: 298 } } } } });
});

it("uses every answer of a long form, the last one too", async () => {
  const answers = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`answer_${index}`, index]));
  const sent = serve(detailOf({ ...snap("us-ny/snap"), entities: { Household: { id: "unit_a", inputs: answers } } }));
  const response = await run("us-ny/snap", answers);
  expect(await response.json()).toMatchObject({ applied: Object.keys(answers), dropped: [] });
  expect(sent[0]).toMatchObject({ household: { entities: { Household: { unit_a: answers } } } });
});

it("refuses a run with more than 5,000 answers instead of leaving some out", async () => {
  const answers = Object.fromEntries(Array.from({ length: 5000 }, (_, index) => [`answer_${index}`, index]));
  const sent = serve(detailOf({ ...snap("us-ny/snap"), entities: { Household: { id: "unit_a", inputs: answers } } }));
  expect((await run("us-ny/snap", answers)).status).toBe(200);
  expect(sent).toHaveLength(1);
  const response = await run("us-ny/snap", { ...answers, one_more: 1 });
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "too_many_answers", message: "A run takes at most 5000 answers." });
  expect(sent).toHaveLength(1);
});

it("runs another program that has an input of that name", async () => {
  const sent = serve(detailOf({ ...snap("us-ny/snap"), entities: { Household: { id: "unit_a", inputs: { thrifty_food_plan_amount_for_budgetary_unit_size: 292 } } } }));
  expect((await run("us-ny/snap", {})).status).toBe(200);
  expect(sent).toHaveLength(1);
});

describe("a program that gives no answer for some results", () => {
  // The shape of the API's answers, with made-up names.
  const waits = { outputs: ["na_benefit", "benefit_amount"], reason: "The benefit needs a table that this program doesn't have." };
  const open = { outputs: ["work_test"], reason: "Two rules disagree for this household." };
  const partial = (withheld?: unknown) => ({ ...detailOf(packages[3]!), status: "partial", ...(withheld !== undefined && { withheld }) });
  const answered = (data: object) => () => Response.json({ status: "ok", data });

  it("passes on what came, and the reasons word for word", async () => {
    serve(partial([waits]), answered({ outputs: { gross_income: 900 }, trace: [{ variable: "gross_income", value: 900 }], withheld: [open] }));
    const response = await run("us-az/snap", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      outputs: { gross_income: 900 }, trace: [{ variable: "gross_income", value: 900 }], withheld: [waits, open],
    });
  });

  it("has each reason once when the program and the answer bring the same one", async () => {
    serve(partial([waits]), answered({ outputs: { gross_income: 900 }, withheld: [waits, open] }));
    expect((await (await run("us-az/snap", {})).json()).withheld).toEqual([waits, open]);
  });

  it("asks for the answer in place of a placeholder as before, and has no list for a program that answers in full", async () => {
    const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
    const entities = [{ entity: "Household", inputs: [{ name, default: 292 }] }];
    for (const detail of [partial([waits]), detailOf(packages[3]!)]) {
      const sent = serve({ ...detail, entities });
      expect(await (await run("us-az/snap", {})).json()).toEqual({ error: "missing_input", inputs: [name] });
      expect(sent).toHaveLength(0);
      _resetRuntimeApiCache();
    }
    serve(detailOf(packages[0]!));
    expect(await (await run("us-co/co-snap", {})).json()).not.toHaveProperty("withheld");
  });

  it("runs Arizona without the food plan amount while the package withholds every result that uses it", async () => {
    const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
    const benefit = { outputs: ["eligible_benefit_amount_before_recoupment_or_proration", "benefit_amount_after_allotment_test", "na_regular_month_allotment"], reason: "The benefit waits." };
    const entities = [{ entity: "Household", inputs: [{ name, default: 292 }] }];
    const sent = serve({ ...partial([benefit]), entities }, answered({ outputs: { gross_income: 900 } }));
    const response = await run("us-az/snap", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ outputs: { gross_income: 900 }, withheld: [benefit] });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toContain(name);

    // The API gives the benefit again, and the kept details don't say so yet.
    for (const back of ["na_regular_month_allotment", "us-az:made/up#na_regular_month_allotment"]) {
      for (const data of [{ outputs: { [back]: 292 } }, { outputs: {}, trace: [{ variable: back, value: 292 }] }]) {
        serve({ ...partial([benefit]), entities }, answered(data));
        const refused = await run("us-az/snap", {});
        expect(refused.status).toBe(422);
        expect(await refused.json()).toEqual({ error: "missing_input", inputs: [name] });
      }
    }
    serve({ ...partial([benefit]), entities }, answered({ outputs: { "us-az:made/up#na_regular_month_allotment": 298 } }));
    expect((await run("us-az/snap", { [name]: 298 })).status).toBe(200);
  });

  it("asks nothing more once the API refuses a request for such a result", async () => {
    const sent = serve(detailOf(packages[3]!), () => Response.json(
      { status: "error", error: { code: "withheld_output", message: "Output benefit_amount is not served." } }, { status: 422 }));
    const response = await run("us-az/snap", {});
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "withheld_output" });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ["without a list", partial(), { outputs: { gross_income: 900 } }],
    ["with an empty list", partial([]), { outputs: { gross_income: 900 } }],
    ["with a list that names no result", partial([{ outputs: [], reason: "Some results wait." }]), { outputs: { gross_income: 900 } }],
    ["and a value for one person under a listed name", partial([waits]), { outputs: { gross_income: 900 }, trace: [{ variable: "na_benefit", value: null, instances: [{ entity_id: "p1", value: 413 }] }] }],
    ["and a number under a listed name", partial([waits]), { outputs: { gross_income: 900, benefit_amount: 413 } }],
    ["and a listed name in the trace", partial([waits]), { outputs: { gross_income: 900 }, trace: [{ variable: "na_benefit", value: 413 }] }],
    ["and a number that the answer refuses", detailOf(packages[3]!), { outputs: { benefit_amount: 413 }, withheld: [waits] }],
  ])("sends no number of an answer that contradicts itself: %s", async (_, detail, data) => {
    serve(detail, answered(data));
    const response = await run("us-az/snap", {});
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toEqual({ error: "contradictory_answer" });
  });

  it("reads the program past the kept copy after the visitor has reloaded it", async () => {
    let detail: object = detailOf(packages[3]!);
    vi.stubGlobal("fetch", async (url: string) => url.endsWith("/calculate")
      ? Response.json({ status: "ok", data: { outputs: { gross_income: 900 } } })
      : Response.json({ status: "ok", data: { package: detail } }));
    expect(await (await run("us-az/snap", {})).json()).not.toHaveProperty("withheld");
    detail = partial([waits]);
    const again = await POST(new Request("http://localhost/api/axiom/runtime/calculate", {
      method: "POST", body: JSON.stringify({ jurisdiction: "us-az", program_id: "snap", values: {}, variables: [], fresh: true }),
    }));
    expect((await again.json()).withheld).toEqual([waits]);
  });
});

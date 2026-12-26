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

/** The package's sample household, with no answer in it. */
const unanswered = { period: "2026-01", entities: { Household: { unit_a: {} } } };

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

it("runs Arizona without the food plan amount while the package withholds the benefit that reads it", async () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  const served = detailOf({ ...snap("us-az/snap"), entities: { Household: { id: "unit_a", inputs: { [name]: 292 } } } });
  const sent = serve({ ...served, status: "partial", withheld: [{ outputs: ["snap_benefit_amount"], reason: "made-up reason" }] });
  expect((await run("us-az/snap", {})).status).toBe(200);
  // Nothing is filled in for it either.
  expect(sent.map(({ household }) => household)).toEqual([unanswered]);
});

describe("a package that changed since its details were read", () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  const withheld = [{ outputs: ["snap_benefit_amount", "traced"], reason: "made-up reason" }];
  const served = (key: string) => detailOf({ ...snap(key), entities: { Household: { id: "unit_a", inputs: { [name]: 292 } } } });
  const refuseTraced = () => Response.json({ status: "error", error: { code: "withheld_output", message: "Output traced is not served by package us-ny/snap: made-up reason." } }, { status: 422 });

  it("asks Arizona's visitor for the food plan amount only while the current package needs it", async () => {
    // The details are read anew for each run: nothing resets the kept ones.
    serve(served("us-az/snap"));
    expect((await run("us-az/snap", { [name]: 298 })).status).toBe(200);
    expect((await run("us-az/snap", {})).status).toBe(422);
    const sent = serve({ ...served("us-az/snap"), status: "partial", withheld });
    expect((await run("us-az/snap", {})).status).toBe(200);
    expect(sent.map(({ household }) => household)).toEqual([unanswered]);
    // And back.
    serve(served("us-az/snap"));
    expect(await (await run("us-az/snap", {})).json()).toEqual({ error: "missing_input", inputs: [name] });
  });

  it("reads another program's details anew, once, when an output turns out to be withheld", async () => {
    serve(detailOf(packages[1]!));
    expect((await run("us-ny/snap", {})).status).toBe(200);
    const sent: string[][] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!url.endsWith("/calculate")) return Response.json({ status: "ok", data: { package: { ...detailOf(packages[1]!), status: "partial", withheld } } });
      const { variables } = JSON.parse(String(init?.body)) as { variables: string[] };
      sent.push(variables);
      return variables.includes("traced") ? refuseTraced() : Response.json({ status: "ok", data: { outputs: { answer: 1 } } });
    });
    const response = await run("us-ny/snap", {});
    expect(response.status).toBe(200);
    expect((await response.json()).withheld).toEqual(withheld);
    expect(sent).toEqual([["answer", "traced"], ["answer"]]);
  });
});

it("takes only the withheld rule out of a run, and gives its reason", async () => {
  const sent = serve({ ...detailOf(packages[3]!), status: "partial", withheld: [{ outputs: ["snap_benefit"], reason: "made-up reason" }] });
  const response = await POST(new Request("http://localhost/api/axiom/runtime/calculate", {
    method: "POST",
    body: JSON.stringify({ jurisdiction: "us-az", program_id: "snap", values: {}, variables: ["snap_gross_monthly_income", "snap_benefit", "us:made/up#snap_benefit", "snap_net_income"] }),
  }));
  expect(response.status).toBe(200);
  expect((await response.json()).withheld).toEqual([{ outputs: ["snap_benefit"], reason: "made-up reason" }]);
  expect(sent.map(({ variables }) => variables)).toEqual([["answer", "snap_gross_monthly_income", "snap_net_income"]]);
});

describe("a result with a reason", () => {
  const withheld = [{ outputs: ["benefit"], reason: "made-up reason" }];
  const partial = { ...detailOf(packages[1]!), status: "partial", withheld };
  const asking = (variables: string[], more: object = {}) => ({ ...partial, sample_request: { ...partial.sample_request, variables }, ...more });

  it("isn't asked for where the package's own sample names it: the rest is answered", async () => {
    const sent = serve(asking(["answer", "benefit"]));
    const response = await run("us-ny/snap", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ outputs: { answer: 1 }, withheld });
    expect(sent.map(({ variables }) => variables)).toEqual([["answer", "traced"]]);
  });

  it("isn't asked for at all where nothing else is, and is given with its reason", async () => {
    const sent = serve(asking(["benefit"], { withheld: [{ outputs: ["benefit", "traced"], reason: "made-up reason" }] }));
    const response = await run("us-ny/snap", {});
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "withheld_output", message: "made-up reason.", withheld: [{ outputs: ["benefit", "traced"], reason: "made-up reason" }] });
    expect(sent).toHaveLength(0);
  });

  it("is served by a ready package that still has a list", async () => {
    const sent = serve(asking(["benefit"], { status: "ready" }), () => Response.json({ status: "ok", data: { outputs: { benefit: 0 } } }));
    const answer = await (await run("us-ny/snap", {})).json();
    expect(answer.outputs).toEqual({ benefit: 0 });
    expect(answer).not.toHaveProperty("withheld");
    expect(sent.map(({ variables }) => variables)).toEqual([["benefit", "traced"]]);
  });

  it("has no value beside it, also where the runtime sends one", async () => {
    serve(detailOf(packages[1]!), () => Response.json({ status: "ok", data: {
      outputs: { answer: 1, benefit: 0 }, trace: [{ variable: "benefit", value: 0 }, { variable: "answer", value: 1 }], withheld,
    } }));
    expect(await (await run("us-ny/snap", {})).json()).toMatchObject({ outputs: { answer: 1 }, trace: [{ variable: "answer", value: 1 }], withheld });
    expect((await (await run("us-ny/snap", {})).json()).outputs).not.toHaveProperty("benefit");
  });

  it("goes alone once a refusal names it, and the reason stays with the answer", async () => {
    const sent: string[][] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!url.endsWith("/calculate")) return Response.json({ status: "ok", data: { package: detailOf(packages[1]!) } });
      const { variables } = JSON.parse(String(init?.body)) as { variables: string[] };
      sent.push(variables);
      return variables.includes("traced")
        ? Response.json({ status: "error", error: { code: "withheld_output", message: "Output traced is not served by package us-ny/snap: made-up reason." } }, { status: 422 })
        : Response.json({ status: "ok", data: { outputs: { answer: 1 } } });
    });
    const response = await run("us-ny/snap", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ outputs: { answer: 1 }, withheld: [{ outputs: ["traced"], reason: "made-up reason" }] });
    expect(sent).toEqual([["answer", "traced"], ["answer"]]);
  });
});

it("passes on why an output is withheld", async () => {
  const message = "Output traced is withheld: made-up reason.";
  serve(detailOf(packages[0]!), () => Response.json({ status: "error", error: { code: "withheld_output", message } }, { status: 422 }));
  const response = await run("us-co/co-snap", {});
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "withheld_output", message, withheld: [{ outputs: [], reason: "Output traced is withheld: made-up reason" }] });
});

it("finds Arizona's answer behind more answers than a run takes", async () => {
  const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
  const others = Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`other_${index}`, 1]));
  const sent = serve(detailOf({ ...snap("us-az/snap"), entities: { Household: { id: "unit_a", inputs: { ...others, [name]: 292 } } } }));
  expect((await run("us-az/snap", { ...others, [name]: 298 })).status).toBe(200);
  expect(sent[0]).toMatchObject({ household: { entities: { Household: { unit_a: { [name]: 298 } } } } });
});

it("runs another program that has an input of that name", async () => {
  const sent = serve(detailOf({ ...snap("us-ny/snap"), entities: { Household: { id: "unit_a", inputs: { thrifty_food_plan_amount_for_budgetary_unit_size: 292 } } } }));
  expect((await run("us-ny/snap", {})).status).toBe(200);
  expect(sent).toHaveLength(1);
});

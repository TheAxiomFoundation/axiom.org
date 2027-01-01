import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiRequestError,
  MIRROR_UNAVAILABLE_MESSAGE,
  UNAVAILABLE_MESSAGE,
  fetchAllPrograms,
  fetchComposedGraph,
  fetchInputMeta,
  fetchProgramGraph,
  fetchRootCatalog,
  fetchRootInputs,
  resultsStopBeforeBenefit,
  stopsBeforeBenefit,
  toLoadFailure,
} from "./api";

afterEach(() => vi.unstubAllGlobals());
const foodPlan = "thrifty_food_plan_amount_for_budgetary_unit_size";

it("reads the program's month from the package even when its sample names another month", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ data: { package: {
    default_period: "2027-10",
    sample_request: { household: { period: "2026-01" } },
  } } }));
  const meta = await fetchInputMeta({ jurisdiction: "us-ny", programId: "snap" });
  expect(meta.defaultPeriod).toBe("2027-10");
});

it("marks a package's inputs without a default, so that none is shown for them", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: { entities: [{ entity: "Person", inputs: [
    { name: "age", dtype: "integer", default: 21 },
    { name: "is_student", dtype: "bool", required: true },
    { name: "rent", dtype: "decimal", no_default: true },
  ] }] } } })));
  expect((await fetchInputMeta({ jurisdiction: "us", programId: "snap" } as Parameters<typeof fetchInputMeta>[0])).unconfirmed)
    .toEqual({ is_student: true, rent: true });
});

it.each([["us-az", { [foodPlan]: "The maximum monthly SNAP allotment for the household’s size" }], ["us-ny", {}]])(
  "marks the placeholder of the %s package, and no input of the same name elsewhere", async (jurisdiction, placeholders) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: { entities: [{ entity: "Household", inputs: [
      { name: foodPlan, dtype: "decimal", default: 292 }, { name: "rent", dtype: "decimal", default: 0 },
    ] }] } } })));
    const meta = await fetchInputMeta({ jurisdiction, programId: "snap" });
    expect(meta.placeholders).toEqual(placeholders);
    expect(meta.unconfirmed).toEqual(Object.fromEntries(Object.keys(placeholders).map((name) => [name, true])));
  });

it("doesn't ask for the food plan amount while the package withholds every result that uses it", async () => {
  const withheld = [{ outputs: ["eligible_benefit_amount_before_recoupment_or_proration", "benefit_amount_after_allotment_test", "na_regular_month_allotment"], reason: "The benefit waits." }];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: {
    status: "partial", withheld, entities: [{ entity: "Household", inputs: [{ name: foodPlan, dtype: "decimal", default: 292 }] }],
  } } })));
  const meta = await fetchInputMeta({ jurisdiction: "us-az", programId: "snap" });
  expect(meta.placeholders).toEqual({});
  // Its default is still no answer to show.
  expect(meta.unconfirmed).toEqual({ [foodPlan]: true });
  expect(meta.withheld).toEqual(withheld);
});

describe("a package's questions", () => {
  const ask = "Does the household live on a boat?";
  const boat = { name: "lives_on_a_boat", entity: "Household", ask };
  const read = async (...questions: object[]) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: {
      entities: [
        { entity: "Household", inputs: [{ name: "rent", dtype: "decimal", default: 0 }] },
        { entity: "Person", inputs: [{ name: "age", dtype: "integer", default: 21 }] },
        { entity: "Asset" },
      ],
      sample_request: { household: { entities: { Household: { unit_a: {} }, Person: { member_a: {}, member_b: {} }, Asset: {}, Boat: { boat_a: {} } } } },
      ...(questions.length > 0 && { questions }),
    } } })));
    return fetchInputMeta({ jurisdiction: "us-ny", programId: "snap" });
  };

  it("become yes/no facts without a default, and nothing where the package asks none", async () => {
    const without = await read();
    expect(without.dtypes).toEqual({ rent: "decimal", age: "integer" });
    expect(without.questions).toEqual({});
    expect(without.unconfirmed).toEqual({});
    expect(await read(boat)).toEqual({
      ...without,
      dtypes: { ...without.dtypes, lives_on_a_boat: "bool" },
      defaultEntities: new Map([...without.defaultEntities!, ["lives_on_a_boat", "Household"]]),
      unconfirmed: { lives_on_a_boat: true },
      questions: { lives_on_a_boat: ask },
    });
  });

  it("leave an input of the same name its type, default and entity", async () => {
    const asked = await read({ name: "age", entity: "Household", ask: "How old are you?" });
    expect(asked).toEqual({ ...await read(), questions: { age: "How old are you?" } });
    expect([asked.dtypes.age, asked.defaults.age, asked.defaultEntities!.get("age")]).toEqual(["integer", 21, "Person"]);
  });

  it("count once under one name, the first valid one", async () => {
    expect(await read({ ...boat, ask: "" }, boat, { name: boat.name, entity: "Person", ask: "Do you live on a boat?" })).toEqual(await read(boat));
  });

  it.each([
    ["an entity that only the sample has", { ...boat, entity: "Boat" }],
    ["an entity without an instance in the sample", { ...boat, entity: "Asset" }],
    ["no text", { name: boat.name, entity: boat.entity }],
    ["a blank text", { ...boat, ask: " " }],
    ["a name that a run doesn't take", { ...boat, name: "lives-on-a-boat" }],
  ])("are left out with %s", async (_, question) => {
    expect(await read(question)).toEqual(await read());
  });
});

describe("the rule behind the final benefit", () => {
  const benefit = "us-az:policies/des/benefit#na_regular_month_allotment";
  const graphOf = (...ids: string[]) => ({ rules: ids.map((legalId) => ({ legalId })) }) as Awaited<ReturnType<typeof fetchProgramGraph>>;
  const benefitRule = async (pkg: object) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: pkg } })));
    return (await fetchInputMeta({ jurisdiction: "us-az", programId: "snap" })).benefitRule;
  };
  const output_aliases = { snap_benefit_amount: "na_regular_month_allotment", snap_net_income: "na_net_income" };

  it("comes from the package, and is missed only while the graph lacks it", async () => {
    const rule = await benefitRule({ output_aliases, outputs: [{ name: "snap_benefit_amount", legal_id: benefit }, { name: "na_regular_month_allotment", legal_id: benefit }] });
    expect(rule).toBe(benefit);
    expect(stopsBeforeBenefit(graphOf("us:statutes/7/2017#snap_net_income"), rule)).toBe(true);
    // A rule of that name in another file is not the one behind the result.
    expect(stopsBeforeBenefit(graphOf("us:other#na_regular_month_allotment"), rule)).toBe(true);
    expect(stopsBeforeBenefit(graphOf("us:other#rent", benefit), rule)).toBe(false);
  });
  it("goes by name where the package gives no id", async () => {
    const rule = await benefitRule({ output_aliases });
    expect(stopsBeforeBenefit(graphOf("us:other#rent"), rule)).toBe(true);
    expect(stopsBeforeBenefit(graphOf(benefit), rule)).toBe(false);
  });
  it.each([{}, { output_aliases: { snap_net_income: "na_net_income" } }, { outputs: [{ name: "snap_benefit_amount", legal_id: benefit }] }])(
    "says nothing for a package without that entry: %j", async (pkg) => {
      expect(stopsBeforeBenefit(graphOf("us:other#rent"), await benefitRule(pkg))).toBe(false);
    });
  it("is in a run's results under each of its names, returned or traced", () => {
    const run = (outputs: Record<string, number | null>, ...traced: string[]) => ({ outputs, trace: traced.map((variable) => ({ variable, value: 298 })) });
    expect(resultsStopBeforeBenefit(run({ snap_net_income: 0 }, "snap_net_income"), benefit)).toBe(true);
    expect(resultsStopBeforeBenefit(run({ snap_benefit_amount: null }), benefit)).toBe(true);
    for (const name of ["snap_benefit_amount", "na_regular_month_allotment", benefit]) {
      expect(resultsStopBeforeBenefit(run({ [name]: 0 }), benefit)).toBe(false);
      expect(resultsStopBeforeBenefit(run({}, name), benefit)).toBe(false);
    }
    expect(resultsStopBeforeBenefit(run({}), undefined)).toBe(false);
  });
});

describe("root input readiness", () => {
  it("reads inputs without executing a household", async () => {
    const inputs = [
      { name: "income", dtype: "decimal", default: 0, entity: "Household" },
      { name: "temporary", dtype: "bool", default: false, entity: "Household", default_when_unmentioned: true, default_when_unmentioned_from: 2025, default_when_unmentioned_until: 2028 },
      { name: "ongoing", dtype: "bool", default: false, entity: "Household", default_when_unmentioned: true, default_when_unmentioned_from: 2025 },
    ];
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: { inputs } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(fetchRootInputs("us:statutes/26/21")).resolves.toEqual(inputs);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "/api/axiom/runtime/root-inputs?root=us%3Astatutes%2F26%2F21",
      { cache: "no-store", signal: expect.any(AbortSignal) },
    );
  });
  it("accepts a valid root with no external inputs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { inputs: [] } })));
    await expect(fetchRootInputs("us:statutes/tt/1")).resolves.toEqual([]);
  });
  it("preserves the compiler's refusal reason", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(
      { error: { code: "compile_failed", message: "An imported source cannot compile." } }, { status: 422 },
    )));
    await expect(fetchRootInputs("us:statutes/42/402/a")).rejects.toThrow("An imported source cannot compile.");
  });
  it("keeps the public issue that a paused file's refusal names", async () => {
    const issue = "https://github.com/TheAxiomFoundation/rulespec-be/issues/174";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(
      { error: { code: "calculation_paused", message: "Runs are paused.", issue } }, { status: 422 },
    )));
    await expect(fetchRootCatalog("be:statutes/disability/allowances")).rejects.toMatchObject({ name: "RunUnavailableError", message: "Runs are paused.", issue });
  });
  it.each([
    [400, "invalid_root", "source identifier"],
    [404, "root_not_found", "serving catalog"],
    [422, "composition_root", "assembles a program"],
    [422, "composition_in_closure", "depends on a program"],
    [422, "relationships_unsupported", "relates people to units"],
  ])("explains HTTP %s %s without a server message", async (status, code, message) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code } }, { status: Number(status) })));
    await expect(fetchRootInputs("us:policies/example")).rejects.toThrow(String(message));
  });
  it("does not turn malformed success into an empty ready catalog", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: {} })));
    await expect(fetchRootInputs("us:statutes/tt/1")).rejects.toThrow("incomplete input catalog");
  });
  it("explains a non-JSON outage as unavailable, without the body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Service unavailable", { status: 503 })));
    const error = await fetchRootInputs("us:statutes/tt/1").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "ApiRequestError", kind: "unavailable", status: 503, message: UNAVAILABLE_MESSAGE });
  });
  it("maps a timeout of the catalog request to unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError")));
    await expect(fetchRootInputs("us:statutes/tt/1")).rejects.toMatchObject({ kind: "unavailable", code: "timeout", status: null });
  });
});

describe("root relation catalog", () => {
  const relation = { legalId: "us:statutes/26/32#qualifying_child_of_tax_unit", relationId: "us:statutes/26/32#relation.qualifying_child_of_tax_unit", fileLegalId: "us:statutes/26/32", name: "qualifying_child_of_tax_unit", arity: 2, arguments: ["TaxUnit", "Person"], supported: true, personSlot: 1, unitEntity: "TaxUnit" };
  it("reads the closure's relations and whether roles must be stated", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { inputs: [], relations: [relation], relation_membership: "explicit" } })));
    await expect(fetchRootCatalog("us:statutes/26/32")).resolves.toEqual({ inputs: [], relations: [relation], relationMembership: "explicit" });
  });
  it("treats an older proxy payload as the membership convention with no relations", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { inputs: [] } })));
    await expect(fetchRootCatalog("us:statutes/26/21")).resolves.toEqual({ inputs: [], relations: [], relationMembership: "convention" });
  });
  it("refuses an explicit catalog that names no relations", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { inputs: [], relation_membership: "explicit" } })));
    await expect(fetchRootCatalog("us:statutes/26/32")).rejects.toThrow("incomplete relationship catalog");
  });
});

describe("failed requests are typed, and never carry the response body", () => {
  // The 2026-11-19 response, as the visitor saw it printed on the page.
  const internalError = {
    status: "error",
    error: { code: "internal_error", message: "An unexpected error occurred." },
    meta: { request_id: "req-123", api_version: "v1" },
  };
  const compose = () => fetchComposedGraph("us:statutes/26/21");

  it.each([
    ["HTTP 500 internal_error", () => Response.json(internalError, { status: 500 }), UNAVAILABLE_MESSAGE, 500, "internal_error"],
    ["HTTP 503 mirror_unavailable", () => Response.json({ ...internalError, error: { code: "mirror_unavailable", message: "x" } }, { status: 503 }), MIRROR_UNAVAILABLE_MESSAGE, 503, "mirror_unavailable"],
    ["HTTP 502 from the proxy", () => Response.json({ status: "error", error: { code: "upstream_unreachable" } }, { status: 502 }), UNAVAILABLE_MESSAGE, 502, "upstream_unreachable"],
    ["HTTP 429", () => Response.json({ error: { code: "rate_limited" } }, { status: 429 }), UNAVAILABLE_MESSAGE, 429, "rate_limited"],
    ["an HTML error page", () => new Response("<html>522</html>", { status: 522 }), UNAVAILABLE_MESSAGE, 522, null],
  ])("compose: %s is unavailable", async (_label, respond, message, status, code) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond()));
    const error = await compose().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ kind: "unavailable", message, status, code });
    expect((error as Error).message).not.toMatch(/[{}<>]|internal_error|request_id/);
  });

  it.each([
    ["a network failure", new TypeError("Failed to fetch"), "network_error"],
    ["a timeout", new DOMException("timed out", "TimeoutError"), "timeout"],
  ])("compose: %s is unavailable", async (_label, thrown, code) => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(thrown));
    await expect(compose()).rejects.toMatchObject({ kind: "unavailable", status: null, code, message: UNAVAILABLE_MESSAGE });
  });

  it("compose: 404 stays not found, with its own sentence", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code: "not_found" } }, { status: 404 })));
    await expect(compose()).rejects.toMatchObject({
      kind: "not_found",
      message: "This encoding is not available in the graph viewer yet.",
    });
  });

  it("compose: a refused request is a client error, not an outage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code: "invalid_focus" } }, { status: 400 })));
    await expect(compose()).rejects.toMatchObject({ kind: "client", status: 400, code: "invalid_focus" });
  });

  it("the program list and a program graph map the same way", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json(internalError, { status: 500 })));
    await expect(fetchAllPrograms()).rejects.toMatchObject({ kind: "unavailable", message: UNAVAILABLE_MESSAGE });
    await expect(fetchProgramGraph({ jurisdiction: "us-co", programId: "co-snap" })).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("keeps the status, code and request id in one reference line", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(internalError, { status: 500 })));
    const failure = toLoadFailure(await compose().catch((caught: unknown) => caught));
    expect(failure).toEqual({
      kind: "unavailable",
      message: UNAVAILABLE_MESSAGE,
      reference: "HTTP 500 · internal_error · request req-123",
    });
  });

  it("gives any other error a plain sentence and no reference", () => {
    expect(toLoadFailure(new Error("compose response missing data.graph"))).toEqual({
      kind: "unknown",
      message: "This could not be shown. Please try again.",
      reference: null,
    });
  });
});

describe("fetchInputMeta's default owners (#441)", () => {
  it("names the one entity that declares an input, and none for a shared name", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: { entities: [
      { entity: "TaxUnit", inputs: [{ name: "rate", dtype: "decimal", default: 1 }] },
      { entity: "Person", inputs: [{ name: "rate", dtype: "decimal", default: 2 }, { name: "constructor", dtype: "integer", default: 3 }] },
    ] } } })));
    const program = { jurisdiction: "us", programId: "made-up" } as Parameters<typeof fetchInputMeta>[0];
    const { defaultEntities } = await fetchInputMeta(program);
    expect([...defaultEntities!]).toEqual([["rate", null], ["constructor", "Person"]]);
  });

  it("keeps a repeated name clear only when entity, type and default agree", async () => {
    const program = { jurisdiction: "us", programId: "made-up" } as Parameters<typeof fetchInputMeta>[0];
    const slot = { name: "in_city", dtype: "bool", default: false };
    const entityOf = async (entities: unknown[]) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: { entities } } })));
      return (await fetchInputMeta(program)).defaultEntities!.get("in_city");
    };
    expect(await entityOf([{ entity: "Household", inputs: [slot, slot, slot] }])).toBe("Household");
    expect(await entityOf([{ entity: "Household", inputs: [slot, { ...slot, default: true }, slot] }])).toBeNull();
    expect(await entityOf([{ entity: "Household", inputs: [slot, { ...slot, dtype: "integer" }] }])).toBeNull();
    expect(await entityOf([{ entity: "Household", inputs: [slot] }, { entity: "Person", inputs: [slot] }])).toBeNull();
  });
});

it("reads known errors before the first calculation", async () => {
  const knownErrors = [{ file: "be:example", text: "Wrong amount.", issue: "https://github.com/example", rules: ["amount"] }];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { inputs: [], known_errors: knownErrors } })));
  expect((await fetchRootCatalog("be:example")).knownErrors).toEqual(knownErrors);
});

describe("a program that gives no answer for some results", () => {
  const program = { jurisdiction: "us-az", programId: "snap" } as Parameters<typeof fetchInputMeta>[0];
  const withheld = [{ outputs: ["na_benefit", "benefit_amount"], reason: "The benefit needs a table that this program doesn't have." }];

  it("stands in the list of programs", async () => {
    const pkg = (program_id: string, status: string) => ({ program_id, status, jurisdiction: "us-az", runtime_id: program_id, mode: "compiled", default_outputs: [] });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { packages: [pkg("a", "ready"), pkg("b", "partial"), pkg("c", "unavailable")] } })));
    expect((await fetchAllPrograms()).map(({ programId }) => programId).sort()).toEqual(["a", "b"]);
  });

  it("brings its reasons as they came, and asks past every copy when told to", async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json({ data: { package: { status: "partial", withheld, entities: [] }, graph: { rules: [] } } }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await fetchInputMeta(program)).withheld).toEqual(withheld);
    await fetchInputMeta(program, { fresh: true });
    await fetchProgramGraph(program, { fresh: true });
    expect(fetchMock.mock.calls.map(([url]) => url.split("/runtime")[1])).toEqual([
      "/packages/us-az/snap", "/packages/us-az/snap?fresh=1", "/packages/us-az/snap/graph?fresh=1",
    ]);
  });
});

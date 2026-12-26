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
  listedWithheldReason,
  resultsStopBeforeBenefit,
  stopsBeforeBenefit,
  toLoadFailure,
} from "./api";

afterEach(() => vi.unstubAllGlobals());
const foodPlan = "thrifty_food_plan_amount_for_budgetary_unit_size";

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

it("lists the programs that run, also one that withholds some outputs", async () => {
  const packages = [["us-az", "partial"], ["us-ny", "ready"], ["us-co", "unavailable"]]
    .map(([jurisdiction, status]) => ({ program_id: "snap", jurisdiction, status }));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { packages } })));
  expect((await fetchAllPrograms()).map(({ jurisdiction }) => jurisdiction)).toEqual(["us-az", "us-ny"]);
});

it("carries why a package withholds the final benefit, and asks for no input that only the benefit reads", async () => {
  const reason = "Arizona SNAP amounts are withheld: made-up reason";
  const served = (withheld?: object[]) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { package: {
    output_aliases: { snap_benefit_amount: "na_regular_month_allotment" },
    ...(withheld ? { withheld } : {}),
    entities: [{ entity: "Household", inputs: [{ name: foodPlan, dtype: "decimal", default: 292 }] }],
  } } })));
  const meta = () => fetchInputMeta({ jurisdiction: "us-az", programId: "snap" });
  served([{ outputs: ["other"], reason: "another reason" }, { outputs: ["snap_eligible", "snap_benefit_amount"], reason }]);
  const held = await meta();
  expect(held.benefitWithheld).toBe(reason);
  expect(held.placeholders).toEqual({});
  expect(held.unconfirmed).toEqual({});
  // The net income's reason follows where it is another one.
  served([{ outputs: ["na_net_income", "snap_net_income"], reason: "Made-up reason two." }, { outputs: ["snap_benefit_amount"], reason }]);
  expect((await meta()).benefitWithheld).toBe(`${reason}. Made-up reason two`);
  served([{ outputs: ["snap_benefit_amount", "snap_net_income"], reason }]);
  expect((await meta()).benefitWithheld).toBe(reason);
  for (const withheld of [undefined, [], [{ outputs: ["other"], reason }]]) {
    served(withheld);
    const other = await meta();
    expect(other).not.toHaveProperty("benefitWithheld");
    expect(Object.keys(other.placeholders ?? {})).toEqual([foodPlan]);
  }
});

it.each([["us-az", {}, true], ["us-ny", {}, false], ["us-ny", { fresh: true }, true]])(
  "reads the details of %s past the browser's copy where they must be current (%j)", async (jurisdiction, options, anew) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: { package: {} } }));
    vi.stubGlobal("fetch", fetcher);
    await fetchInputMeta({ jurisdiction, programId: "snap" }, options);
    const url = `/api/axiom/runtime/packages/${jurisdiction}/snap`;
    expect(fetcher.mock.calls).toEqual([anew ? [url, { cache: "no-store" }] : [url]]);
  });

it("takes the reason from the list of programs while a program's details aren't loaded", async () => {
  const reason = "made-up reason";
  const partial = (jurisdiction: string, outputs: string[]) =>
    ({ program_id: "snap", jurisdiction, status: "partial", withheld: [{ outputs, reason }] });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { packages: [
    partial("us-az", ["snap_eligible", "snap_benefit_amount"]),
    partial("us-nm", ["snap_eligible"]),
    { program_id: "snap", jurisdiction: "us-ut", status: "partial" },
    { program_id: "snap", jurisdiction: "us-ny", status: "ready" },
  ] } })));
  const programs = await fetchAllPrograms();
  const why = (jurisdiction: string) => listedWithheldReason(programs, { jurisdiction, programId: "snap" });
  expect(why("us-az")).toBe(reason);
  const general = "This program gives no answer for some of its results";
  expect([why("us-nm"), why("us-ut")]).toEqual([general, general]);
  expect([why("us-ny"), why("us-co"), listedWithheldReason(programs, null)]).toEqual([undefined, undefined, undefined]);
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
    const inputs = [{ name: "income", dtype: "decimal", default: 0, entity: "Household" }];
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

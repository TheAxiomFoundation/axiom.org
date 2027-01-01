import { compositionScope } from "@/lib/axiom/runtime/composition-readiness";
import { describeRelation } from "@/lib/axiom/runtime/relation-roles";
import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  getRuntimePackageMock,
  runCalculateMock,
  runCalculateRootMock,
  isConfiguredMock,
  runtimeProxyGetMock,
} = vi.hoisted(() => ({
  getRuntimePackageMock: vi.fn(),
  runCalculateMock: vi.fn(),
  runCalculateRootMock: vi.fn(),
  isConfiguredMock: vi.fn(),
  runtimeProxyGetMock: vi.fn(),
}));

vi.mock("@/lib/axiom/runtime/api", () => ({
  inputNameOf: (id: string) => id,
  getRuntimePackage: getRuntimePackageMock,
  runCalculate: runCalculateMock,
  runCalculateRoot: runCalculateRootMock,
  isRuntimeApiConfigured: isConfiguredMock,
  runtimeProxyGet: runtimeProxyGetMock,
}));

import { POST } from "./route";
import { _resetRunRouteState } from "../run/limiter";

function post(body: unknown): Request {
  return new Request("http://localhost/api/axiom/runtime/calculate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/axiom/runtime/calculate (run-by-root)", () => {
  beforeEach(() => {
    _resetRunRouteState();
    getRuntimePackageMock.mockReset();
    runCalculateMock.mockReset();
    runCalculateRootMock.mockReset();
    isConfiguredMock.mockReset();
    isConfiguredMock.mockReturnValue(true);
  });

  it("sends a Colorado first month and its day only to the declared household", async () => {
    const values = { household_size: 1, employee_wages_received: 0, initial_application_month: true, application_date: "2026-01-16" };
    getRuntimePackageMock.mockResolvedValue({
      default_period: "2026-01",
      sample_request: { household: { period: "2026-01", entities: { Household: { h: {} }, Person: { p: {} } } } },
      entities: [{ entity: "Household", inputs: [
        { name: "household_size", dtype: "integer" }, { name: "employee_wages_received", dtype: "decimal" },
        { name: "initial_application_month", dtype: "bool" }, { name: "application_date", dtype: "date" },
        { name: "next_day", dtype: "date" }, { name: "start", dtype: "date" }, { name: "end", dtype: "date" },
        { name: "rent", dtype: "decimal" }, { name: "shared", dtype: "date" },
      ] }, { entity: "Person", inputs: [{ name: "shared", dtype: "integer" }] }],
    });
    runCalculateMock.mockResolvedValue({ outputs: { snap_benefit_amount: 153 } });
    const response = await POST(post({
      jurisdiction: "us-co", program_id: "co-snap",
      values: {
        ...values, next_day: "2026-02-30", start: "16.01.2026", end: "x".repeat(5000),
        rent: "2026-01-16", shared: "2026-01-16", undeclared: "2026-01-16",
      },
    }));
    expect(runCalculateMock).toHaveBeenCalledWith({
      household: { period: "2026-01", entities: { Household: { h: values }, Person: { p: {} } } }, variables: [],
    });
    expect(await response.json()).toMatchObject({
      applied: Object.keys(values), dropped: ["next_day", "start", "end", "rent", "shared", "undeclared"],
      outputs: { snap_benefit_amount: 153 },
    });
  });

  it("checks file and person days against the runtime catalog, including leap years", async () => {
    const root = "us:statutes/26/32";
    const inputs = ["born", "filed", "other"].map(name => ({ name, dtype: "date", entity: "Person" }));
    runtimeProxyGetMock.mockResolvedValueOnce({ status: 200, body: { data: { inputs: [...inputs, { name: "age", dtype: "integer" }] } } });
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: {}, trace: [] } });
    const response = await POST(post({
      root, facts: { born: "2000-02-29", filed: "1900-02-29", age: "2026-01-16", other: "2026-01-16T00:00:00Z" },
      people: { person_2: { born: "2024-02-29", filed: "2026-2-03", other: "0000-01-01" } },
    }));
    expect(runtimeProxyGetMock).toHaveBeenCalledWith(`/runtime/root-inputs?root=${encodeURIComponent(root)}`, expect.objectContaining({ fresh: true }));
    expect(runCalculateRootMock).toHaveBeenCalledWith({
      root, facts: { born: "2000-02-29" }, people: { person_2: { born: "2024-02-29" } }, variables: [],
    });
    expect(await response.json()).toMatchObject({
      applied: ["born"], dropped: ["filed", "age", "other", "person_2:filed", "person_2:other"],
    });
  });

  it("keeps numbers and yes/no answers alone when a file has no input list", async () => {
    runtimeProxyGetMock.mockReset().mockResolvedValueOnce({ status: 503, body: {} });
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: {}, trace: [] } });
    const facts = { age: 0, filed: false };
    const response = await POST(post({ root: "us:statutes/26/32", facts: { ...facts, born: "2026-01-16" } }));
    expect(runtimeProxyGetMock).toHaveBeenCalledTimes(1);
    expect(runCalculateRootMock).toHaveBeenCalledWith(expect.objectContaining({ facts }));
    expect(await response.json()).toMatchObject({ applied: ["age", "filed"], dropped: ["born"] });
  });

  it("preserves long encoding input and trace names for every person and reports rejected keys", async () => {
    const name = "last_enacted_appropriation_act_maximum_federal_pell_grant_applicable_to_award_year";
    const variable = "us:statutes/20/1070a/b/5#" + "long_".repeat(40);
    runCalculateRootMock.mockResolvedValue({kind:"ok",result:{outputs:{total:7060},trace:[]}});
    const response = await POST(post({root:"us:statutes/20/1070a/b/5",facts:{[name]:6000,"invalid-key":1},people:{person_2:{[name]:5000}},variables:[variable]}));
    expect(response.status).toBe(200);
    expect(runCalculateRootMock).toHaveBeenCalledWith({root:"us:statutes/20/1070a/b/5",facts:{[name]:6000},people:{person_2:{[name]:5000}},variables:[variable]});
    expect(await response.json()).toMatchObject({applied:[name],dropped:["invalid-key"]});
  });

  it("passes on every answer of every person, and counts them all toward the limit", async () => {
    const answers = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`answer_${index}`, index]));
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: {}, trace: [] } });
    const request = (facts: number) => POST(post({ root: "us:statutes/26/32", facts: answers(facts), people: { person_2: answers(900) }, variables: [] }));
    expect((await request(4100)).status).toBe(200);
    expect(runCalculateRootMock).toHaveBeenCalledWith({ root: "us:statutes/26/32", facts: answers(4100), people: { person_2: answers(900) }, variables: [] });
    const response = await request(4101);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "too_many_answers" });
    expect(runCalculateRootMock).toHaveBeenCalledTimes(1);
  });

  it("passes the run's month to the runtime and echoes it", async () => {
    runCalculateRootMock.mockResolvedValue({kind:"ok",result:{outputs:{applicable_individual:true},trace:[]}});
    const response = await POST(post({root:"us:statutes/42/1396a/xx",facts:{age:30},period:"2027-01",variables:[]}));
    expect(response.status).toBe(200);
    expect(runCalculateRootMock).toHaveBeenCalledWith({root:"us:statutes/42/1396a/xx",facts:{age:30},variables:[],period:"2027-01"});
    expect(await response.json()).toMatchObject({period:"2027-01"});
  });

  it.each(["2027", "2027-13", "January 2027", 202701])("refuses a malformed period (%s) instead of running another month", async (period) => {
    const response = await POST(post({root:"us:statutes/42/1396a/xx",facts:{},period,variables:[]}));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({error:"invalid_period"});
    expect(runCalculateRootMock).not.toHaveBeenCalled();
  });

  it("reports a null period when the request named none", async () => {
    runCalculateRootMock.mockResolvedValue({kind:"ok",result:{outputs:{},trace:[]}});
    const response = await POST(post({root:"us:statutes/42/1396a/xx",facts:{},variables:[]}));
    expect(runCalculateRootMock.mock.calls[0][0]).not.toHaveProperty("period");
    expect(await response.json()).toMatchObject({period:null});
  });

  it("passes the root shape through and returns the run envelope", async () => {
    runCalculateRootMock.mockResolvedValue({
      kind: "ok",
      result: {
        outputs: { net_income: 1200 },
        trace: [
          {
            rule_id: "net_income",
            variable: "net_income",
            value: 1200,
            sources: [],
          },
        ],
      },
    });

    const response = await POST(
      post({
        root: "us:statutes/7/2014/e/6/A",
        facts: { household_size: 2, bogus: "nope" },
        variables: ["net_income"],
      })
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.outputs.net_income).toBe(1200);
    expect(data.trace).toHaveLength(1);
    expect(data.applied).toEqual(["household_size"]);
    expect(data.dropped).toEqual(["bogus"]);
    expect(runCalculateRootMock).toHaveBeenCalledWith({
      root: "us:statutes/7/2014/e/6/A",
      facts: { household_size: 2 },
      variables: ["net_income"],
    });
    // The package path must not be consulted for root runs.
    expect(getRuntimePackageMock).not.toHaveBeenCalled();
  });

  it("sanitizes extra members like facts and forwards them as people", async () => {
    runCalculateRootMock.mockResolvedValue({
      kind: "ok",
      result: { outputs: {}, trace: [] },
    });
    const response = await POST(
      post({
        root: "us:statutes/26/32",
        facts: { age: 40 },
        people: {
          person_2: { age: 38, bogus: "nope" },
          person_13: { age: 1 }, // beyond the member-id bound
          "not-a-member": { age: 2 },
        },
        variables: ["eitc"],
      })
    );
    expect(response.status).toBe(200);
    expect(runCalculateRootMock).toHaveBeenCalledWith({
      root: "us:statutes/26/32",
      facts: { age: 40 },
      people: { person_2: { age: 38 } },
      variables: ["eitc"],
    });
  });

  it("omits people entirely when no valid member survives", async () => {
    runCalculateRootMock.mockResolvedValue({
      kind: "ok",
      result: { outputs: {}, trace: [] },
    });
    await POST(
      post({
        root: "us:statutes/26/32",
        facts: { age: 40 },
        people: { intruder: { age: 9 } },
        variables: [],
      })
    );
    expect(runCalculateRootMock).toHaveBeenCalledWith({
      root: "us:statutes/26/32",
      facts: { age: 40 },
      people: undefined,
      variables: [],
    });
  });

  it("404s root_calculate_unsupported when the upstream lacks the endpoint", async () => {
    runCalculateRootMock.mockResolvedValue({ kind: "unsupported" });
    const response = await POST(
      post({ root: "us:regulations/7-cfr/273/10", facts: {} })
    );
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("root_calculate_unsupported");
  });

  it("maps refusal and failure outcomes for root runs, message included", async () => {
    runCalculateRootMock.mockResolvedValue({
      kind: "refused",
      code: "compile_failed",
      message: "versioned derived formulas are not supported yet",
    });
    const refused = await POST(
      post({ root: "us:statutes/42/1396a/a/10", facts: {} })
    );
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({
      error: "compile_failed",
      message: "versioned derived formulas are not supported yet",
    });

    runCalculateRootMock.mockResolvedValue({ kind: "failed" });
    expect(
      (await POST(post({ root: "us:statutes/7/2014", facts: {} }))).status
    ).toBe(502);
  });

  it("rejects malformed roots without touching the upstream", async () => {
    for (const root of ["statutes/7/2014", "us:", "us:stat utes", 7, "x:#a", "us-la:statutes/47:297/4"]) {
      const response = await POST(post({ root }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_root");
    }
    expect(runCalculateRootMock).not.toHaveBeenCalled();
  });

  it("503s when the runtime API is unconfigured", async () => {
    isConfiguredMock.mockReturnValue(false);
    const response = await POST(
      post({ root: "us:statutes/7/2014", facts: {} })
    );
    expect(response.status).toBe(503);
  });

  it.each([
    { period: undefined, month: "2026-01", sample: {} },
    { period: undefined, month: "2027-10", sample: { period: "2027-10" } },
    { period: null, month: "2027-10", sample: { period: "2027-10" } },
    { period: "2027-10", month: "2027-10", sample: { period: "2027-10" } },
    { period: " 2027-10 ", month: "2027-10", sample: { period: "2027-10" } },
  ])("runs the package's month $month with a program request period of $period", async ({ period, month, sample }) => {
    getRuntimePackageMock.mockResolvedValue({
      sample_request: {
        household: { ...sample, entities: { unit: { u1: {} } } },
      },
      default_outputs: ["snap_allotment"],
      default_period: month,
      entities: [
        { entity: "unit", inputs: [{ name: "household_size" }] },
      ],
    });
    runCalculateMock.mockResolvedValue({
      outputs: { snap_allotment: 298 },
      trace: [],
    });

    const response = await POST(
      post({
        jurisdiction: "us-co",
        program_id: "co-snap",
        period,
        values: { household_size: 3 },
      })
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.outputs.snap_allotment).toBe(298);
    expect(data.period).toBe(month);
    expect(data.applied).toEqual(["household_size"]);
    expect(runCalculateMock).toHaveBeenCalledWith({
      household: { ...sample, entities: { unit: { u1: { household_size: 3 } } } },
      variables: ["snap_allotment"],
    });
    expect(runCalculateRootMock).not.toHaveBeenCalled();
  });

  it.each([
    ["2026-12", "2027-10", "This program runs only for October 2027."],
    [202710, "2027-10", "This program runs only for October 2027."],
    ["2026-12", undefined, "You can't choose another month for this program."],
    ["2026-12", "2026-13", "You can't choose another month for this program."],
  ])("refuses %s before calculating a program with default_period %s", async (period, defaultPeriod, message) => {
    getRuntimePackageMock.mockResolvedValue({
      default_period: defaultPeriod,
      sample_request: { household: { entities: {} } },
    });
    const response = await POST(post({ jurisdiction: "us-ny", program_id: "snap", period }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "period_not_available", message });
    expect(runCalculateMock).not.toHaveBeenCalled();
    expect(runCalculateRootMock).not.toHaveBeenCalled();
  });
});

vi.mock("@/lib/axiom/runtime/composition-readiness", () => ({compositionScope:vi.fn().mockResolvedValue({readiness:"ready",relations:[]})}));
it("refuses unsupported composition before executing flat facts", async () => {
 isConfiguredMock.mockReturnValue(true);
 _resetRunRouteState();
 vi.mocked(compositionScope).mockResolvedValueOnce({readiness:"relationships_unsupported",relations:[]});
 runCalculateRootMock.mockClear();
 const response = await POST(post({root:"us:statutes/26/22",facts:{payment_amount:1000}}));
 expect(response.status).toBe(422);
 expect(await response.json()).toEqual({error:"relationships_unsupported"});
 expect(runCalculateRootMock).not.toHaveBeenCalled();
});

describe("explicit relation roles (roles_required scopes)", () => {
  const relation = (file: string, name: string, args: string[]) =>
    describeRelation({ name, kind: "data_relation", data_relation: { arity: 2, arguments: args } }, file);
  const EITC = [
    relation("us:statutes/26/32", "qualifying_child_of_tax_unit", ["TaxUnit", "Person"]),
    relation("us:statutes/26/151", "exemption_individual_of_tax_unit", ["TaxUnit", "Person"]),
    relation("us-co:regulations/x", "member_of_household", ["Person", "Household"]),
  ];
  const roles = {
    "us:statutes/26/32#qualifying_child_of_tax_unit": ["person_4"],
    "us:statutes/26/151#exemption_individual_of_tax_unit": ["person_1", "person_4"],
    "us-co:regulations/x#member_of_household": [],
  };
  beforeEach(() => {
    _resetRunRouteState();
    runCalculateRootMock.mockReset();
    isConfiguredMock.mockReturnValue(true);
    vi.mocked(compositionScope).mockResolvedValue({ readiness: "roles_required", relations: EITC });
    runtimeProxyGetMock.mockReset();
    runtimeProxyGetMock.mockResolvedValue(catalogFor(EITC));
  });

  /** The runtime's root-inputs payload for these declarations (axiom-api#267). */
  const catalogFor = (relations: typeof EITC, patch: (entry: Record<string, unknown>, index: number) => Record<string, unknown> = (entry) => entry) => ({
    status: 200,
    body: {
      status: "ok",
      data: {
        inputs: [],
        relation_membership: ["convention", "explicit"],
        relations: relations.map((relation, index) =>
          patch(
            {
              name: relation.relationId,
              slot_entities: relation.arguments,
              tuple: relation.personSlot === 0 ? ["person:1:{index}", "household:1"] : ["household:1", "person:1:{index}"],
              explicit: true,
            },
            index,
          ),
        ),
      },
    },
  });

  it("refuses before running when the runtime binds a relation the source does not declare, or cannot take explicit roles", async () => {
    const extra = describeRelation({ name: "hidden_extra", kind: "data_relation", data_relation: { arity: 2, arguments: ["TaxUnit", "Person"] } }, "us:statutes/26/99");
    for (const catalog of [
      catalogFor([...EITC, extra]),
      catalogFor(EITC, (entry, index) => (index === 0 ? { ...entry, explicit: false } : entry)),
      catalogFor(EITC, (entry, index) => (index === 0 ? { ...entry, tuple: [...(entry.tuple as string[])].reverse() } : entry)),
      { status: 200, body: { status: "ok", data: { inputs: [], relations: [] } } },
    ]) {
      runtimeProxyGetMock.mockResolvedValueOnce(catalog);
      const response = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_4: {} }, relations: roles, variables: ["eitc"] }));
      expect(response.status).toBe(422);
      expect((await response.json()).error).toBe("relationships_unsupported");
    }
    runtimeProxyGetMock.mockResolvedValueOnce({ status: 502, body: {} });
    const unreadable = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_4: {} }, relations: roles, variables: ["eitc"] }));
    expect(unreadable.status).toBe(503);
    expect(runCalculateRootMock).not.toHaveBeenCalled();
    // The gate never trusts a cached catalog.
    for (const call of runtimeProxyGetMock.mock.calls) {
      expect(call).toEqual(["/runtime/root-inputs?root=us%3Astatutes%2F26%2F32", { timeoutMs: 20000, fresh: true }]);
    }
  });

  it("bounds role answers and never echoes arbitrary input", async () => {
    const tooMany = { ...roles, "us:statutes/26/32#qualifying_child_of_tax_unit": Array.from({ length: 13 }, () => "person_2") };
    const response = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_2: {} }, relations: tooMany, variables: [] }));
    expect(response.status).toBe(422);
    expect((await response.json()).message).toMatch(/more than 12 members/);
    const hostile = { ...roles, "us:statutes/26/32#qualifying_child_of_tax_unit": ["<script>alert(1)</script>"] };
    const echoed = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_2: {} }, relations: hostile, variables: [] }));
    expect((await echoed.json()).message).not.toContain("<script>");
    const hostileKey = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_2: {} }, relations: { ...roles, ["<img src=x>".repeat(50)]: [] }, variables: [] }));
    const body = await hostileKey.json();
    expect(body.error).toBe("unknown_relation");
    expect(body.message).not.toContain("<img");
  });

  it("refuses to run without every relation answered, before any upstream call", async () => {
    for (const relations of [undefined, {}, { ...roles, "us-co:regulations/x#member_of_household": undefined }]) {
      const response = await POST(post({ root: "us:statutes/26/32", facts: {}, relations, variables: ["eitc"] }));
      expect(response.status).toBe(422);
      expect((await response.json()).error).toBe("relation_roles_required");
    }
    const unknown = await POST(post({ root: "us:statutes/26/32", facts: {}, relations: { ...roles, "us:statutes/26/32#qualifying_child_of_tax_unit": ["person_3"] }, variables: [] }));
    expect(await unknown.json()).toMatchObject({ error: "unknown_member", message: "person_3 is not a person in this scenario." });
    expect(runCalculateRootMock).not.toHaveBeenCalled();
  });

  it("sends every relation (empty ones too) with tuples in declared slot order, numbering people by household order", async () => {
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: { eitc: 3400 }, trace: [] }, relationMembership: "explicit" });
    const response = await POST(post({ root: "us:statutes/26/32", facts: { is_taxpayer: true }, people: { person_2: {}, person_4: { age: 8 } }, relations: roles, variables: ["eitc"] }));
    expect(response.status).toBe(200);
    expect((await response.json()).outputs).toEqual({ eitc: 3400 });
    expect(runCalculateRootMock).toHaveBeenCalledWith({
      root: "us:statutes/26/32",
      facts: { is_taxpayer: true },
      people: { person_2: {}, person_4: { age: 8 } },
      variables: ["eitc"],
      relations: [
        { name: "us:statutes/26/32#relation.qualifying_child_of_tax_unit", tuples: [["household:1", "person:1:3"]] },
        { name: "us:statutes/26/151#relation.exemption_individual_of_tax_unit", tuples: [["household:1", "person:1:1"], ["household:1", "person:1:3"]] },
        // Unticked, yet named: an omitted relation would bind everyone upstream.
        { name: "us-co:regulations/x#relation.member_of_household", tuples: [] },
      ],
    });
  });

  it("withholds results a runtime computed under the convention instead of the roles", async () => {
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: { eitc: 3400 }, trace: [] }, relationMembership: "convention" });
    const response = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_4: {} }, relations: roles, variables: ["eitc"] }));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error).toBe("relationships_unsupported");
    expect(body.outputs).toBeUndefined();
  });

  it("presents a household the runtime refused, in its own words", async () => {
    runCalculateRootMock.mockResolvedValue({ kind: "refused", code: "invalid_household", message: "household.relations[0]: a tuple does not fit" });
    const response = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_4: {} }, relations: roles, variables: ["eitc"] }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid_household", message: "household.relations[0]: a tuple does not fit" });
  });

  it("keeps single-relation scopes on the membership convention", async () => {
    vi.mocked(compositionScope).mockResolvedValue({ readiness: "ready", relations: [EITC[0]!] });
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: { n: 1 }, trace: [] }, relationMembership: "convention" });
    const response = await POST(post({ root: "us:statutes/26/21", facts: {}, relations: roles, variables: ["n"] }));
    expect(response.status).toBe(200);
    expect(runCalculateRootMock).toHaveBeenCalledWith({ root: "us:statutes/26/21", facts: {}, people: undefined, variables: ["n"] });
  });

  it("rejects supplied instances in scopes without instance kinds before any upstream call", async () => {
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: {}, trace: [] }, relationMembership: "explicit" });
    for (const readiness of ["ready", "roles_required"] as const) {
      vi.mocked(compositionScope).mockResolvedValue({ readiness, relations: readiness === "ready" ? [EITC[0]!] : EITC });
      for (const instances of [null, true, 7, "Payment", [], { Payment: {} }]) {
        const response = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_4: {} }, relations: roles, instances }));
        expect(response.status).toBe(422);
        expect((await response.json()).error).toBe("unknown_instance_kind");
      }
    }
    expect(runCalculateRootMock).not.toHaveBeenCalled();
    expect(runtimeProxyGetMock).not.toHaveBeenCalled();
  });

  it("accepts empty instance objects without adding allocations to scopes without instance kinds", async () => {
    runCalculateRootMock.mockResolvedValue({ kind: "ok", result: { outputs: {}, trace: [] }, relationMembership: "explicit" });
    const response = await POST(post({ root: "us:statutes/26/32", facts: {}, people: { person_4: {} }, relations: roles, instances: {} }));
    expect(response.status).toBe(200);
    expect(runCalculateRootMock.mock.calls[0]![0]).not.toHaveProperty("instances");
    expect(await response.json()).not.toHaveProperty("allocated_instances");
  });
});

describe("per-request instances (26 USC 22 payments of the tax unit)", () => {
  const relation = (file: string, name: string, args: string[]) =>
    describeRelation({ name, kind: "data_relation", data_relation: { arity: 2, arguments: args } }, file);
  const S22 = [
    relation("us:statutes/26/22", "taxpayer_or_spouse_of_tax_unit", ["TaxUnit", "Person"]),
    relation("us:statutes/26/22", "section_22_payment_of_tax_unit", ["TaxUnit", "Payment"]),
  ];
  const roles = {
    "us:statutes/26/22#taxpayer_or_spouse_of_tax_unit": ["person_1"],
    "us:statutes/26/22#section_22_payment_of_tax_unit": ["payment_2"],
  };
  const instances = {
    Payment: {
      payment_1: { payment_amount: 400 },
      payment_2: { payment_amount: 1000, payment_received_as_pension_annuity_or_similar_allowance: true, note: "x" },
    },
  };
  /** The runtime's root-inputs payload for §22 (axiom-api#268). */
  const catalog = (patch: (data: Record<string, unknown>) => Record<string, unknown> = (data) => data) => ({
    status: 200,
    body: {
      status: "ok",
      data: patch({
        inputs: [],
        relation_membership: ["convention", "explicit"],
        instance_kinds: [{ entity: "Payment", id_template: "payment:1:{index}" }],
        relations: [
          { name: "us:statutes/26/22#relation.section_22_payment_of_tax_unit", slot_entities: ["TaxUnit", "Payment"], tuple: ["household:1", "payment:1:{index}"], explicit: true },
          { name: "us:statutes/26/22#relation.taxpayer_or_spouse_of_tax_unit", slot_entities: ["TaxUnit", "Person"], tuple: ["household:1", "person:1:{index}"], explicit: true },
        ],
      }),
    },
  });
  const ok = (allocated: unknown) => ({
    kind: "ok",
    result: { outputs: { section_22_service_injury_payment_exclusion: 1000 }, trace: [] },
    relationMembership: "explicit",
    allocatedInstances: allocated,
  });
  const echo = { Payment: { payment_1: "payment:1:1", payment_2: "payment:1:2" } };
  beforeEach(() => {
    _resetRunRouteState();
    runCalculateRootMock.mockReset();
    isConfiguredMock.mockReturnValue(true);
    vi.mocked(compositionScope).mockResolvedValue({ readiness: "roles_required", relations: S22 });
    runtimeProxyGetMock.mockReset();
    runtimeProxyGetMock.mockResolvedValue(catalog());
  });

  it("uses the same catalog for roles and each payment's date", async () => {
    runtimeProxyGetMock.mockResolvedValueOnce(catalog(data => ({
      ...data, inputs: [{ name: "received", entity: "Payment", dtype: "date" }],
    })));
    runCalculateRootMock.mockResolvedValue(ok(echo));
    const response = await POST(post({
      root: "us:statutes/26/22", facts: {}, relations: roles,
      instances: { Payment: { payment_1: { received: "2026-01-16" }, payment_2: { received: "2026-02-30" } } },
    }));
    expect(runtimeProxyGetMock).toHaveBeenCalledTimes(1);
    expect(runCalculateRootMock).toHaveBeenCalledWith(expect.objectContaining({
      instances: { Payment: { payment_1: { received: "2026-01-16" }, payment_2: {} } },
    }));
    expect(await response.json()).toMatchObject({ dropped: ["payment_2:received"] });
  });

  it("sends every payment and links the chosen ones by key, in declared slot order", async () => {
    runCalculateRootMock.mockResolvedValue(ok(echo));
    const response = await POST(post({ root: "us:statutes/26/22", facts: { adjusted_gross_income: 8500 }, relations: roles, instances, variables: ["section_22_service_injury_payment_exclusion"] }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.outputs).toEqual({ section_22_service_injury_payment_exclusion: 1000 });
    // A non-scalar answer is reported, never silently kept.
    expect(body.dropped).toContain("payment_2:note");
    // The runtime's key → instance map rides back for labelling.
    expect(body.allocated_instances).toEqual(echo);
    expect(runCalculateRootMock).toHaveBeenCalledWith({
      root: "us:statutes/26/22",
      facts: { adjusted_gross_income: 8500 },
      people: undefined,
      variables: ["section_22_service_injury_payment_exclusion"],
      relations: [
        { name: "us:statutes/26/22#relation.taxpayer_or_spouse_of_tax_unit", tuples: [["household:1", "person:1:1"]] },
        { name: "us:statutes/26/22#relation.section_22_payment_of_tax_unit", tuples: [["household:1", "payment_2"]] },
      ],
      instances: {
        Payment: {
          payment_1: { payment_amount: 400 },
          payment_2: { payment_amount: 1000, payment_received_as_pension_annuity_or_similar_allowance: true },
        },
      },
    });
  });

  it("sends the kind empty when the scenario has no payments", async () => {
    runCalculateRootMock.mockResolvedValue(ok({ Payment: {} }));
    const response = await POST(post({
      root: "us:statutes/26/22",
      facts: {},
      relations: { ...roles, "us:statutes/26/22#section_22_payment_of_tax_unit": [] },
      variables: [],
    }));
    expect(response.status).toBe(200);
    expect(runCalculateRootMock.mock.calls[0]![0]).toMatchObject({
      instances: { Payment: {} },
      relations: [expect.anything(), { name: "us:statutes/26/22#relation.section_22_payment_of_tax_unit", tuples: [] }],
    });
  });

  it("rejects malformed supplied payment containers instead of running an empty payment scenario", async () => {
    runCalculateRootMock.mockResolvedValue(ok({ Payment: {} }));
    const emptyRoles = { ...roles, "us:statutes/26/22#section_22_payment_of_tax_unit": [] };
    for (const malformed of [null, true, 7, "payment", []]) {
      for (const instances of [malformed, { Payment: malformed }]) {
        const response = await POST(post({ root: "us:statutes/26/22", facts: {}, relations: emptyRoles, instances }));
        expect(response.status).toBe(422);
        expect((await response.json()).error).toBe(instances === malformed ? "unknown_instance_kind" : "unknown_instance");
      }
    }
    expect(runCalculateRootMock).not.toHaveBeenCalled();
    expect(runtimeProxyGetMock).not.toHaveBeenCalled();
  });

  it("refuses links and instances the scenario cannot hold, before any upstream call", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ relations: { ...roles, "us:statutes/26/22#section_22_payment_of_tax_unit": ["payment_3"] }, instances }, "unknown_instance"],
      [{ relations: { ...roles, "us:statutes/26/22#section_22_payment_of_tax_unit": ["person_1"] }, instances }, "unknown_instance"],
      [{ relations: roles, instances: { ...instances, Asset: {} } }, "unknown_instance_kind"],
      [{ relations: roles, instances: { Payment: { pay_1: {} } } }, "unknown_instance"],
      [{ relations: roles, instances: { Payment: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`payment_${i + 1}`, {}])) } }, "unknown_instance"],
    ];
    for (const [body, error] of cases) {
      const response = await POST(post({ root: "us:statutes/26/22", facts: {}, variables: [], ...body }));
      expect(response.status).toBe(422);
      const payload = await response.json();
      expect(payload.error).toBe(error);
      expect(payload.message).not.toContain("<");
    }
    expect(runCalculateRootMock).not.toHaveBeenCalled();
    expect(runtimeProxyGetMock).not.toHaveBeenCalled();
  });

  it("refuses before running when the runtime cannot allocate payments or lists them differently", async () => {
    for (const patched of [
      catalog(({ instance_kinds: _gone, ...data }) => data),
      catalog((data) => ({ ...data, instance_kinds: [] })),
      catalog((data) => ({ ...data, relations: (data.relations as Array<Record<string, unknown>>).map((r, i) => (i === 0 ? { ...r, explicit: false } : r)) })),
      catalog((data) => ({ ...data, relations: (data.relations as Array<Record<string, unknown>>).map((r, i) => (i === 0 ? { ...r, tuple: ["person:1:{index}", "household:1"] } : r)) })),
    ]) {
      runtimeProxyGetMock.mockResolvedValueOnce(patched);
      const response = await POST(post({ root: "us:statutes/26/22", facts: {}, relations: roles, instances, variables: [] }));
      expect(response.status).toBe(422);
      expect((await response.json()).error).toBe("relationships_unsupported");
    }
    expect(runCalculateRootMock).not.toHaveBeenCalled();
  });

  it("withholds a result whose runtime did not confirm every payment", async () => {
    for (const allocated of [null, {}, { Payment: { payment_1: "payment:1:1" } }]) {
      runCalculateRootMock.mockResolvedValueOnce(ok(allocated));
      const response = await POST(post({ root: "us:statutes/26/22", facts: {}, relations: roles, instances, variables: [] }));
      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body.error).toBe("relationships_unsupported");
      expect(body.outputs).toBeUndefined();
    }
  });
});

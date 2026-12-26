import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

const { getRuntimePackageMock, runCalculateMock, isConfiguredMock } =
  vi.hoisted(() => ({
    getRuntimePackageMock: vi.fn(),
    runCalculateMock: vi.fn(),
    isConfiguredMock: vi.fn(),
  }));

vi.mock("@/lib/axiom/runtime/api", () => ({
  getRuntimePackage: getRuntimePackageMock,
  runCalculate: runCalculateMock,
  isRuntimeApiConfigured: isConfiguredMock,
}));

import { POST } from "./route";
import { _resetRunRouteState } from "./limiter";

function post(body: unknown): Request {
  return new Request("http://localhost/api/axiom/runtime/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/axiom/runtime/run", () => {
  beforeEach(() => {
    _resetRunRouteState();
    getRuntimePackageMock.mockReset();
    runCalculateMock.mockReset();
    isConfiguredMock.mockReset();
    isConfiguredMock.mockReturnValue(true);
  });

  it("runs the package sample and returns outputs + trace", async () => {
    getRuntimePackageMock.mockResolvedValue({
      sample_request: { program_id: "co-snap" },
      default_period: "2026-01",
    });
    runCalculateMock.mockResolvedValue({
      outputs: { snap_benefit_amount: 298 },
      trace: [
        {
          rule_id: "snap_allotment",
          variable: "snap_benefit_amount",
          value: 298,
          sources: ["us-co:regulations/10-ccr-2506-1/4.207.2#snap_allotment"],
        },
      ],
    });

    const response = await POST(post({ jurisdiction: "us-co", program_id: "co-snap" }));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.outputs.snap_benefit_amount).toBe(298);
    expect(data.trace).toHaveLength(1);
    expect(data.period).toBe("2026-01");
    expect(data.sample).toBe(true);
    expect(runCalculateMock.mock.calls[0][0]).toEqual({ program_id: "co-snap" });
  });

  it("rejects malformed program coordinates", async () => {
    const response = await POST(
      post({ jurisdiction: "us co", program_id: "x/../y" })
    );
    expect(response.status).toBe(400);
    expect(getRuntimePackageMock).not.toHaveBeenCalled();
  });

  it("503s when the runtime API is unconfigured", async () => {
    isConfiguredMock.mockReturnValue(false);
    const response = await POST(post({ jurisdiction: "us", program_id: "eitc" }));
    expect(response.status).toBe(503);
  });

  it("404s for unknown packages and 502s on engine failure", async () => {
    getRuntimePackageMock.mockResolvedValue(null);
    expect(
      (await POST(post({ jurisdiction: "us", program_id: "nope" }))).status
    ).toBe(404);

    getRuntimePackageMock.mockResolvedValue({ sample_request: {} });
    runCalculateMock.mockResolvedValue(null);
    expect(
      (await POST(post({ jurisdiction: "us-co", program_id: "co-snap" })))
        .status
    ).toBe(502);
  });

  it("retries an uncertified refusal without section rules, then succeeds", async () => {
    getRuntimePackageMock.mockResolvedValue({
      sample_request: { program_id: "co-snap" },
      default_outputs: ["snap_allotment"],
    });
    runCalculateMock
      .mockResolvedValueOnce({ uncertified: true })
      .mockResolvedValueOnce({ outputs: { snap_allotment: 298 } });

    const response = await POST(
      post({
        jurisdiction: "us-co",
        program_id: "co-snap",
        section_rules: ["us:statutes/7/2017/a#snap_allotment"],
      })
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.outputs.snap_allotment).toBe(298);
    expect(runCalculateMock).toHaveBeenCalledTimes(2);
    // The retry drops the section rules and runs the bare sample.
    expect(runCalculateMock.mock.calls[1][0]).toEqual({
      program_id: "co-snap",
    });
  });

  it("drops section rules that need an input the sample leaves out, and fails when the sample itself does", async () => {
    getRuntimePackageMock.mockResolvedValue({ sample_request: { program_id: "co-snap" }, default_outputs: [] });
    const request = () => post({ jurisdiction: "us-co", program_id: "co-snap", section_rules: ["us:statutes/7/2017/a#snap_allotment"] });
    runCalculateMock.mockResolvedValue({ missingInput: "household_size" });
    expect((await POST(request())).status).toBe(502);

    runCalculateMock
      .mockResolvedValueOnce({ missingInput: "household_size" })
      .mockResolvedValueOnce({ outputs: { snap_allotment: 298 } });
    expect((await (await POST(request())).json()).outputs).toEqual({ snap_allotment: 298 });
  });

  it("drops section rules the package withholds, and says why when the sample itself asks for one", async () => {
    getRuntimePackageMock.mockResolvedValue({ sample_request: { program_id: "snap" }, default_outputs: [] });
    const request = () => post({ jurisdiction: "us-az", program_id: "snap", section_rules: ["us:statutes/7/2017/a#snap_allotment"] });
    runCalculateMock
      .mockResolvedValueOnce({ withheldRefusal: "made-up reason" })
      .mockResolvedValueOnce({ outputs: { snap_net_income: 100 } });
    expect((await (await POST(request())).json()).outputs).toEqual({ snap_net_income: 100 });

    _resetRunRouteState();
    runCalculateMock.mockResolvedValue({ withheldRefusal: "made-up reason" });
    const refused = await POST(request());
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "withheld_output", message: "made-up reason", withheld: [{ outputs: ["snap_allotment"], reason: "made-up reason" }] });
  });

  describe("a section rule the package withholds", () => {
    const HELD = "us:policies/usda/snap/state-plan-composition#snap_benefit";
    const INCOME = "us:policies/usda/snap/state-plan-composition#snap_gross_monthly_income";
    const reason = "made-up reason";
    const sample = { program_id: "snap", variables: ["snap_net_income"] };
    const before = { sample_request: { ...sample, variables: ["snap_benefit_amount"] }, default_outputs: [], status: "ready" };
    const after = { sample_request: sample, default_outputs: [], status: "partial", withheld: [{ outputs: ["snap_benefit", "snap_benefit_amount"], reason }] };
    const run = (jurisdiction: string, ...section_rules: string[]) => POST(post({ jurisdiction, program_id: "snap", section_rules }));
    /** The runtime as it answers: refuses a withheld output, else gives 1 for each asked. */
    const serve = (pkg: { status: string; withheld?: Array<{ outputs: string[]; reason: string }> }) =>
      runCalculateMock.mockImplementation(async ({ variables }: { variables: string[] }) => {
        const held = pkg.withheld?.[0]?.outputs ?? [];
        return variables.some((name) => held.includes(name.split("#").pop()!))
          ? { withheldRefusal: `Output is withheld: ${reason}.` }
          : { outputs: Object.fromEntries(variables.map((name) => [name, 1])) };
      });

    it.each([[[HELD, INCOME]], [[INCOME, HELD]]])("goes alone, with its reason, and its neighbor is traced: %j", async (rules) => {
      getRuntimePackageMock.mockResolvedValue(after);
      serve(after);
      const response = await run("us-az", ...rules);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        outputs: { snap_net_income: 1, [INCOME]: 1 },
        trace: [], period: null, sample: true, provenance: null,
        withheld: after.withheld,
      });
      expect(runCalculateMock.mock.calls.map(([request]) => request)).toEqual([{ ...sample, variables: ["snap_net_income", INCOME] }]);
    });

    it("is not answered from a kept run once Arizona's package withholds it", async () => {
      getRuntimePackageMock.mockResolvedValue(before);
      serve(before);
      expect((await (await run("us-az", HELD, INCOME)).json()).outputs).toEqual({ snap_benefit_amount: 1, [HELD]: 1, [INCOME]: 1 });
      getRuntimePackageMock.mockResolvedValue(after);
      serve(after);
      const answer = await (await run("us-az", HELD, INCOME)).json();
      expect(answer.outputs).toEqual({ snap_net_income: 1, [INCOME]: 1 });
      expect(answer.withheld).toEqual(after.withheld);
    });

    it("starts over on the current details where another package's kept ones don't name it", async () => {
      getRuntimePackageMock.mockImplementation(async (_jurisdiction, _program, options?: { fresh?: boolean }) =>
        options?.fresh ? after : before);
      serve(after);
      const answer = await (await run("us-ny", HELD, INCOME)).json();
      expect(answer.outputs).toEqual({ snap_net_income: 1, [INCOME]: 1 });
      expect(answer.withheld).toEqual(after.withheld);
      expect(runCalculateMock).toHaveBeenCalledTimes(2);
      // That run is kept: no further call.
      expect((await (await run("us-ny", HELD, INCOME)).json())).toEqual(answer);
      expect(runCalculateMock).toHaveBeenCalledTimes(2);
    });

    it("passes on a reason that comes with the answer itself", async () => {
      getRuntimePackageMock.mockResolvedValue(after);
      const open = { outputs: ["snap_eligible"], reason: "a question to answer" };
      runCalculateMock.mockResolvedValue({ outputs: { snap_net_income: 1 }, withheld: [open, { outputs: ["snap_allotment"], reason }] });
      expect((await (await run("us-az", HELD, INCOME)).json()).withheld).toEqual([{ outputs: [...after.withheld[0]!.outputs, "snap_allotment"], reason }, open]);
      expect(runCalculateMock).toHaveBeenCalledTimes(1);
    });

    it("leaves a run of a ready package as it was, also with a list left on it", async () => {
      getRuntimePackageMock.mockResolvedValue({ ...after, status: "ready" });
      runCalculateMock.mockImplementation(async ({ variables }: { variables: string[] }) => ({ outputs: Object.fromEntries(variables.map((name) => [name, 0])) }));
      const answer = await (await run("us-az", HELD)).json();
      expect(answer.outputs).toEqual({ snap_net_income: 0, [HELD]: 0 });
      expect(answer).not.toHaveProperty("withheld");
    });

    it("isn't asked for where the sample itself names it, and the rest of the sample is answered", async () => {
      getRuntimePackageMock.mockResolvedValue({ ...after, sample_request: { ...sample, variables: ["snap_benefit_amount", "snap_net_income"] } });
      serve(after);
      const response = await run("us-az");
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ outputs: { snap_net_income: 1 }, withheld: after.withheld });
      expect(runCalculateMock.mock.calls.map(([request]) => request)).toEqual([sample]);
    });

    it("answers with the reasons alone, and no request, where the sample asks for nothing else", async () => {
      getRuntimePackageMock.mockResolvedValue({ ...after, sample_request: { ...sample, variables: ["snap_benefit_amount"] } });
      const refused = await run("us-az", HELD);
      expect(refused.status).toBe(422);
      expect(await refused.json()).toEqual({ error: "withheld_output", message: `${reason}.`, withheld: [{ outputs: ["snap_benefit_amount", "snap_benefit"], reason }] });
      expect(runCalculateMock).not.toHaveBeenCalled();
    });

    it("keeps the reason of a refusal through the retry that succeeds, and the neighbor traced", async () => {
      getRuntimePackageMock.mockResolvedValue({ ...before, sample_request: sample });
      runCalculateMock.mockImplementation(async ({ variables }: { variables: string[] }) =>
        variables.includes(HELD)
          ? { withheldRefusal: `Output ${HELD} is not served by package us-az/snap: ${reason}.` }
          : { outputs: Object.fromEntries(variables.map((name) => [name, 870])) });
      const answer = await (await run("us-az", HELD, INCOME)).json();
      expect(answer).toMatchObject({ outputs: { snap_net_income: 870, [INCOME]: 870 }, withheld: [{ outputs: ["snap_benefit"], reason }] });
      expect(runCalculateMock).toHaveBeenCalledTimes(2);
    });
  });

  it("422s uncertified_program when even the bare sample is refused", async () => {
    getRuntimePackageMock.mockResolvedValue({
      sample_request: { program_id: "co-snap" },
    });
    runCalculateMock.mockResolvedValue({ uncertified: true });

    const response = await POST(
      post({ jurisdiction: "us-co", program_id: "co-snap" })
    );
    expect(response.status).toBe(422);
    expect((await response.json()).error).toBe("uncertified_program");
  });

  it("refuses Arizona's sample while it leaves the food plan amount to the package's placeholder", async () => {
    const name = "thrifty_food_plan_amount_for_budgetary_unit_size";
    const serve = (facts: Record<string, number>) =>
      getRuntimePackageMock.mockResolvedValue({
        sample_request: { program_id: "snap", household: { facts } },
        default_outputs: [],
        entities: [{ entity: "Household", inputs: [{ name, default: 292 }] }],
      });
    const run = (jurisdiction: string) => POST(post({ jurisdiction, program_id: "snap" }));
    runCalculateMock.mockResolvedValue({ outputs: { na_regular_month_allotment: 335 } });

    serve({ household_size: 3 });
    const refused = await run("us-az");
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "missing_input", inputs: [name] });
    expect(runCalculateMock).not.toHaveBeenCalled();
    // Another program's input of that name is its own affair.
    expect((await run("us-ny")).status).toBe(200);
    // The live sample states the amount for its three people.
    serve({ household_size: 3, [name]: 768 });
    expect((await run("us-az")).status).toBe(200);
  });

  it("passes provenance through when the engine reports it", async () => {
    getRuntimePackageMock.mockResolvedValue({
      sample_request: { program_id: "co-snap" },
    });
    const provenance = {
      ledger_id: "ledger-1",
      certified_set_version: "v1",
      vintage: {
        encoding_release: "enc-1",
        engine_release: "eng-1",
        corpus_release: "cor-1",
      },
      certificates: [],
    };
    runCalculateMock.mockResolvedValue({
      outputs: { snap_allotment: 298 },
      provenance,
    });

    const response = await POST(
      post({ jurisdiction: "us-co", program_id: "co-snap" })
    );
    const data = await response.json();
    expect(data.provenance).toEqual(provenance);
  });

  describe("section rules", () => {
    const NARROW = "us:statutes/7/2017/a#snap_allotment";
    const WIDE = [
      "uk-isle-of-wight:policies/council-tax-reduction/2026#maximum_reduction",
      "us-la:statutes/47:297/4#child_care_expense_credit",
      "us:statutes/26/24#input.x",
    ];
    const run = (sectionRules: unknown[]) =>
      POST(
        post({
          jurisdiction: "us-la",
          program_id: "la-tax",
          section_rules: sectionRules,
        })
      );
    const variablesOf = (call: number) =>
      (runCalculateMock.mock.calls[call][0] as { variables?: string[] }).variables;
    let warn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      getRuntimePackageMock.mockResolvedValue({
        sample_request: { program_id: "la-tax" },
        default_outputs: ["credit"],
      });
      runCalculateMock.mockResolvedValue({ outputs: { credit: 1 } });
    });
    afterEach(() => warn.mockRestore());

    it.each(WIDE)("traces %s", async (id) => {
      expect((await run([id])).status).toBe(200);
      expect(variablesOf(0)).toEqual(["credit", id]);
      expect(warn).not.toHaveBeenCalled();
    });

    const lines = () => warn.mock.calls.map((call: unknown[]) => call.join(" "));
    const LEFT_OUT = "[runtime-run] section rule ids left out,";

    it("logs what it drops in one bounded ASCII line", async () => {
      const long = `us:statutes/../${"x".repeat(150)}#a`;
      const dropped = [
        { wages: 41234 },
        "wages of 41234",
        ["us:statutes/7#wages-41234"],
        "us:statutes/..\nforged line#a",
        "us:statutes/../7#a\u202e",
        `us:statutes/../${"x".repeat(200)}#a`,
        long,
        ...Array.from({ length: 50 }, (_, i) => `us:statutes/../${i}#bad`),
      ];
      expect((await run([NARROW, ...dropped])).status).toBe(200);
      expect(variablesOf(0)).toEqual(["credit", NARROW]);
      expect(lines()).toEqual([
        `${LEFT_OUT} not rule ids: 57 ("us:statutes/../7#a\\u202e", "${long.slice(0, 100)}", "us:statutes/../0#bad")`,
      ]);
    });

    it.each([
      ["first", (narrow: string[]) => [...narrow, WIDE[2]]],
      ["last", (narrow: string[]) => [WIDE[2], ...narrow]],
    ])("counts a repeated id once under the limit, repeats %s", async (_, order) => {
      await run(order(Array<string>(12).fill(NARROW)));
      expect(variablesOf(0)).toEqual(["credit", NARROW, WIDE[2]]);
      expect(warn).not.toHaveBeenCalled();
    });

    it("keeps the narrower ids under the limit, and logs the rest", async () => {
      const narrow = Array.from({ length: 13 }, (_, i) => `us:statutes/7/${i}#r`);
      runCalculateMock.mockResolvedValueOnce(null);
      await run([WIDE[0], ...narrow]);
      expect(variablesOf(0)).toEqual(["credit", ...narrow.slice(0, 12)]);
      expect(lines()).toEqual([
        `${LEFT_OUT} over the limit of 12: 2 ("${narrow[12]}", "${WIDE[0]}")`,
      ]);
    });

    it.each([
      `us:${"#".repeat(80_000)} `,
      `us-${"-".repeat(80_000)} `,
      `us${"-ab".repeat(30_000)} `,
      `us:${"a/".repeat(40_000)} `,
      `us:${"a:.".repeat(30_000)}#a#`,
    ])("answers a long hostile entry quickly (%#)", async (id) => {
      const start = performance.now();
      expect((await run([id])).status).toBe(200);
      expect(performance.now() - start).toBeLessThan(500);
      expect(lines()).toEqual([`${LEFT_OUT} not rule ids: 1 ()`]);
    });

    it("leaves out every id the API is sure to refuse for its length, before the limit", async () => {
      const id = (length: number, start: string) =>
        `${start}${"1".repeat(length - start.length - 2)}#r`;
      const wide = "us-la:statutes/47:";
      const narrow = "us:statutes/";
      const sent = Array.from({ length: 10 }, (_, i) => `us:statutes/7/${i}#r`);
      await run([id(201, wide), id(200, wide), id(201, narrow), ...sent, id(200, narrow)]);
      expect(variablesOf(0)).toEqual(["credit", ...sent, id(200, narrow), id(200, wide)]);
      expect(lines()).toEqual([`${LEFT_OUT} longer than 200 characters: 2 ()`]);
    });

    it("sends an id once when the sample names it too, and never takes it out", async () => {
      getRuntimePackageMock.mockResolvedValue({
        sample_request: { program_id: "la-tax", variables: ["own", "own", WIDE[1]] },
        default_outputs: ["credit"],
      });
      refuseOnce(null);
      expect((await run([WIDE[1], WIDE[2], NARROW])).status).toBe(200);
      expect(variablesOf(0)).toEqual(["own", WIDE[1], NARROW, WIDE[2]]);
      expect(variablesOf(1)).toEqual(["own", WIDE[1], NARROW]);
      expect(lines()).toEqual([`${LEFT_OUT} ${REFUSED}: 1 ("${WIDE[2]}")`]);
    });

    it.each([[null, 502], [{ uncertified: true } as const, 422]])(
      "does not repeat a run that taking ids out would not change (%j)",
      async (answer, status) => {
        getRuntimePackageMock.mockResolvedValue({
          sample_request: { program_id: "la-tax", variables: [WIDE[1], NARROW] },
        });
        refuseOnce(answer);
        expect((await run([WIDE[1], NARROW])).status).toBe(status);
        expect(runCalculateMock).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
      }
    );

    it("adds the ids to the sample's own variables when it names some", async () => {
      getRuntimePackageMock.mockResolvedValue({
        sample_request: { program_id: "la-tax", variables: ["own"] },
        default_outputs: ["credit"],
      });
      await run([WIDE[1]]);
      expect(variablesOf(0)).toEqual(["own", WIDE[1]]);
    });

    // The runtime can refuse a colon, and one refused output refuses the
    // whole calculation: the ids that ran before must still run.
    // The client calls back only for a refusal it answers with null.
    type Refusal = { uncertified: true } | { missingInput: string } | null;
    const refuseOnce = (answer: Refusal) =>
      runCalculateMock.mockImplementationOnce(
        async (_request: unknown, onRefused?: () => void) => {
          if (answer === null) onRefused?.();
          return answer;
        }
      );
    const REFUSED = "the API gave no result with them";

    it.each([[null], [{ uncertified: true } as const]])(
      "runs the narrower ids when the run with wider ones is refused (%j)",
      async (answer) => {
        refuseOnce(answer);
        expect((await run([WIDE[1], NARROW])).status).toBe(200);
        expect(runCalculateMock).toHaveBeenCalledTimes(2);
        expect(variablesOf(1)).toEqual(["credit", NARROW]);
        expect(lines()).toEqual([`${LEFT_OUT} ${REFUSED}: 1 ("${WIDE[1]}")`]);
      }
    );

    // Every order of answers: the ids of each call, the status and the ids
    // logged. "ok" is the default answer.
    const MISSING = { missingInput: "household_size" };
    const UNCERTIFIED = { uncertified: true } as const;
    const W = WIDE[1]!;
    const N = NARROW;
    it.each<[string, string[], Refusal[], string[][], number, string[]]>([
      ["a wider id lacks an input", [W, N], [MISSING], [[N, W], [N]], 200, [W]],
      ["a narrower id lacks one", [N], [MISSING], [[N], []], 200, [N]],
      ["a narrower id beside a wider one lacks one", [W, N], [MISSING, MISSING], [[N, W], [N], []], 200, [W, N]],
      ["the sample lacks one, both kinds sent", [W, N], [MISSING, MISSING, MISSING], [[N, W], [N], []], 502, [W, N]],
      ["the sample lacks one, wider only", [W], [MISSING, MISSING], [[W], []], 502, [W]],
      ["the sample lacks one, no ids", [], [MISSING], [[]], 502, []],
      ["refused, then an input is missing", [W, N], [null, MISSING], [[N, W], [N], []], 200, [W, N]],
      ["an input is missing, then refused", [W, N], [MISSING, null], [[N, W], [N]], 502, [W]],
      ["uncertified, then an input is missing", [W, N], [UNCERTIFIED, MISSING], [[N, W], [N], []], 200, [W, N]],
      ["an input is missing, then uncertified throughout", [W, N], [MISSING, UNCERTIFIED, UNCERTIFIED], [[N, W], [N], []], 422, [W, N]],
      ["refused twice", [W, N], [null, null], [[N, W], [N]], 502, [W]],
    ])("%s", async (_, ids, answers, calls, status, logged) => {
      answers.forEach(refuseOnce);
      expect((await run(ids)).status).toBe(status);
      const sent = runCalculateMock.mock.calls.map(([request]) => request);
      expect(sent).toEqual(
        calls.map((added) => ({
          program_id: "la-tax",
          ...(added.length > 0 ? { variables: ["credit", ...added] } : {}),
        }))
      );
      expect(new Set(sent.map((request) => JSON.stringify(request))).size).toBe(sent.length);
      expect(lines()).toEqual(logged.map((id) => `${LEFT_OUT} ${REFUSED}: 1 ("${id}")`));
    });

    it("logs both groups when the narrower ids are uncertified too", async () => {
      refuseOnce({ uncertified: true });
      refuseOnce({ uncertified: true });
      expect((await run([WIDE[1], NARROW])).status).toBe(200);
      expect(runCalculateMock).toHaveBeenCalledTimes(3);
      expect(runCalculateMock.mock.calls[2][0]).toEqual({ program_id: "la-tax" });
      expect(lines()).toEqual([
        `${LEFT_OUT} ${REFUSED}: 1 ("${WIDE[1]}")`,
        `${LEFT_OUT} ${REFUSED}: 1 ("${NARROW}")`,
      ]);
    });

    it("runs the bare sample once when only wider ids were sent and refused", async () => {
      refuseOnce(null);
      refuseOnce({ uncertified: true });
      expect((await run([WIDE[1]])).status).toBe(422);
      expect(runCalculateMock).toHaveBeenCalledTimes(2);
      expect(runCalculateMock.mock.calls[1][0]).toEqual({ program_id: "la-tax" });
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it("does not try narrower ids again when they are refused as unknown", async () => {
      refuseOnce(null);
      expect((await run([NARROW])).status).toBe(502);
      expect(runCalculateMock).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    });

    it("does not try again, or keep the answer, when the API fails", async () => {
      runCalculateMock.mockResolvedValueOnce(null);
      expect((await run([WIDE[1], NARROW])).status).toBe(502);
      expect(runCalculateMock).toHaveBeenCalledTimes(1);
      expect((await run([WIDE[1], NARROW])).status).toBe(200);
      expect(variablesOf(1)).toEqual(["credit", NARROW, WIDE[1]]);
    });
  });
});

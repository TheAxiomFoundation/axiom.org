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
    expect(runCalculateMock).toHaveBeenCalledWith({ program_id: "co-snap" });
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

    it("logs dropped ids once per request, bounded and escaped", async () => {
      const dropped = [
        "us:statutes/../7#a\nforged line\u2028\u202e",
        "x".repeat(5000),
        { wages: 41234 },
        ...Array.from({ length: 50 }, (_, i) => `bad id ${i}`),
      ];
      expect((await run([NARROW, ...dropped])).status).toBe(200);
      expect(variablesOf(0)).toEqual(["credit", NARROW]);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = warn.mock.calls[0].join(" ");
      expect(line).toContain("53 section rule ids dropped");
      expect(line).toContain("us:statutes/../7#a\\u000aforged line\\u2028\\u202e");
      expect(line).toMatch(/^[\x20-\x7e]+$/);
      expect(line.length).toBeLessThan(1000);
      expect(line).not.toContain("41234");
      expect(line).not.toContain("bad id 40");
    });

    // The runtime can refuse a colon, and one refused output refuses the
    // whole calculation: the ids that ran before must still run.
    const refuseOnce = () =>
      runCalculateMock.mockImplementationOnce(
        async (_request: unknown, onRefused?: () => void) => {
          onRefused?.();
          return null;
        }
      );

    it.each([
      ["refused", refuseOnce],
      ["uncertified", () => runCalculateMock.mockResolvedValueOnce({ uncertified: true })],
    ])("falls back to the narrower ids when the wider ones are %s, and logs it", async (_, fail) => {
      fail();
      expect((await run([WIDE[1], NARROW])).status).toBe(200);
      expect(runCalculateMock).toHaveBeenCalledTimes(2);
      expect(variablesOf(1)).toEqual(["credit", NARROW]);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = warn.mock.calls[0].join(" ");
      expect(line).toContain("1 section rule ids dropped, refused by the API");
      expect(line).toContain(WIDE[1]);
    });

    it("runs the bare sample when only wider ids were sent and they are refused", async () => {
      refuseOnce();
      expect((await run([WIDE[1]])).status).toBe(200);
      expect(runCalculateMock.mock.calls[1][0]).toEqual({ program_id: "la-tax" });
    });

    it("does not try again, or keep the answer, when the API fails", async () => {
      runCalculateMock.mockResolvedValueOnce(null);
      expect((await run([WIDE[1], NARROW])).status).toBe(502);
      expect(runCalculateMock).toHaveBeenCalledTimes(1);
      expect((await run([WIDE[1], NARROW])).status).toBe(200);
      expect(variablesOf(1)).toEqual(["credit", NARROW, WIDE[1]]);
    });

    it("never lets a wider id take a narrower id's place under the cap", async () => {
      const narrow = Array.from({ length: 12 }, (_, i) => `us:statutes/7/${i}#r`);
      await run([...WIDE, ...narrow]);
      expect(variablesOf(0)).toEqual(["credit", ...narrow]);
    });
  });
});

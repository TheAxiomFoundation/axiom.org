// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const { calculate } = vi.hoisted(() => ({ calculate: vi.fn() }));
vi.mock("@/lib/axiom/runtime/api", async (original) => ({
  ...(await original<typeof import("@/lib/axiom/runtime/api")>()),
  isRuntimeApiConfigured: () => true,
  runCalculateRoot: calculate,
}));
vi.mock("@/lib/axiom/runtime/composition-readiness", () => ({ compositionScope: async () => ({ readiness: "ready", relations: [] }) }));

import { _resetRunRouteState } from "../run/limiter";
import { POST } from "./route";

const TAX = "self_employment_tax", STEP = "self_employment_oasdi_tax";
beforeEach(() => {
  _resetRunRouteState();
  // The runtime answers with exactly what the request names.
  calculate.mockReset().mockImplementation(async ({ facts, variables }: { facts: Record<string, number>; variables: string[] }) => {
    const all: Record<string, number> = { [TAX]: 0.153 * (facts.self_employment_income ?? 0), [STEP]: 0.124 * (facts.self_employment_income ?? 0) };
    return { kind: "ok", result: { outputs: Object.fromEntries(variables.map((name) => [name, all[name] ?? 0])), trace: [] } };
  });
});

const run = async (more: Record<string, unknown>) => {
  const response = await POST(new Request("http://localhost/api/axiom/runtime/calculate", {
    method: "POST", body: JSON.stringify({ root: "us:statutes/26/1401", variables: [TAX, STEP], facts: { self_employment_income: 180_000 }, ...more }),
  }));
  return { status: response.status, body: await response.json(), runs: calculate.mock.calls.length };
};

it("gives no amount above the base of the month asked for", async () => {
  expect(await run({ period: "2025-01" })).toEqual({
    status: 422, runs: 1, body: { error: "withheld_output", message: "Axiom can't calculate this tax yet when net earnings are above $176,100." },
  });
});

it("answers where the result fits, with one run", async () => {
  const { status, body, runs } = await run({});
  expect([status, body.outputs[TAX], runs]).toEqual([200, 0.153 * 180_000, 1]);
});

it("asks to try again where the step is missing", async () => {
  expect(await run({ variables: [TAX] })).toEqual({
    status: 503, runs: 1, body: { error: "calculate_unchecked", message: "The amounts couldn't be checked, so none is shown. Try again shortly." },
  });
});

it("says what to enter instead before it runs anything", async () => {
  const facts = { adjusted_gross_income: 230_000, dividend_income: 30_000, qualified_plan_distributions: 40_000 };
  expect(await run({ root: "us:statutes/26/1411", variables: ["net_investment_income_tax"], facts })).toEqual({
    status: 422, runs: 0, body: { error: "withheld_output", message: "Enter payouts from a retirement plan only if you also counted them as annuity income. Otherwise enter 0." },
  });
});

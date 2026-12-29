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

const NAME = "net_earnings_from_self_employment";
type Request = { facts: Record<string, number>; period?: string };
beforeEach(() => {
  _resetRunRouteState();
  calculate.mockReset().mockImplementation(async ({ facts }: Request) => ({ kind: "ok", result: { outputs: { self_employment_tax_deduction: 0.0765 * (facts[NAME] ?? 0) }, trace: [] } }));
});

const run = async (more: Record<string, unknown>) => {
  const response = await POST(new Request("http://localhost/api/axiom/runtime/calculate", {
    method: "POST", body: JSON.stringify({ root: "us:statutes/26/164/f", variables: ["self_employment_tax_deduction"], facts: { [NAME]: 180_000 }, ...more }),
  }));
  return { status: response.status, body: await response.json() };
};

it("gives no amount above the base of the month asked for, and asks the same run a second time", async () => {
  expect(await run({ period: "2025-01" })).toEqual({
    status: 422, body: { error: "withheld_output", message: "Axiom can't calculate this deduction yet when net earnings and wages together are above $176,100." },
  });
  const [first, second] = calculate.mock.calls.map(([request]) => request as Request);
  expect(second).toEqual({ ...first, facts: { [NAME]: 176_100 } });
  expect(first).toMatchObject({ period: "2025-01", facts: { [NAME]: 180_000 } });
});

it("answers with one run where the entry fits", async () => {
  const { status, body } = await run({});
  expect([status, body.outputs]).toEqual([200, { self_employment_tax_deduction: 0.0765 * 180_000 }]);
  expect(calculate).toHaveBeenCalledOnce();
});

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

beforeEach(() => {
  _resetRunRouteState();
  calculate.mockReset().mockResolvedValue({ kind: "ok", result: { outputs: { self_employment_tax: 1 }, trace: [] } });
});

const run = (body: Record<string, unknown>) => POST(new Request("http://localhost/api/axiom/runtime/calculate", {
  method: "POST", body: JSON.stringify({ root: "us:statutes/26/1401", variables: [], ...body }),
}));

it("gives no amount for an entry that the file can't take in, and sends no run", async () => {
  const response = await run({ facts: { self_employment_income: 180_000 }, period: "2025-01" });
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({
    error: "withheld_output", message: "Axiom can't calculate this tax yet when net earnings are above $176,100 for 2025.",
  });
  expect(calculate).not.toHaveBeenCalled();
});

it("runs the same entry where it fits", async () => {
  const response = await run({ facts: { self_employment_income: 180_000 } });
  expect([response.status, (await response.json()).outputs]).toEqual([200, { self_employment_tax: 1 }]);
  expect(calculate).toHaveBeenCalledOnce();
});

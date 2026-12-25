// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import corpusSubtrees from "@/lib/axiom/corpus-subtrees.json";
import { PAUSED_FILES } from "@/lib/axiom/runtime/paused-files";

const { compose, calculate } = vi.hoisted(() => ({ compose: vi.fn(), calculate: vi.fn() }));
vi.mock("@/lib/axiom/runtime/api", async (original) => ({
  ...(await original<typeof import("@/lib/axiom/runtime/api")>()),
  isRuntimeApiConfigured: () => true,
  runCalculateRoot: calculate,
}));
vi.mock("@/lib/axiom/runtime/compose-cache", () => ({ cachedCompose: compose }));
// Every file holds one plain rule, so that only the list can refuse a run.
vi.mock("@/lib/supabase", () => ({ supabaseEncodings: { from: () => ({ select: () => ({ eq: () => ({ in: (_column: string, paths: string[]) => ({
  abortSignal: async () => ({ data: paths.map((file_path) => ({ file_path, raw_yaml: "rules: [{name: total, kind: derived}]" })) }),
}) }) }) }) } }));

import { _resetRunRouteState } from "../run/limiter";
import { POST } from "./route";

const modules: Array<{ target: string; jurisdiction: string; imports: string[] }> = corpusSubtrees.modules;
const importsOf = new Map(modules.map(({ target, imports }) => [target, imports]));
const belgian = modules.filter(({ jurisdiction }) => /^be(-|$)/.test(jurisdiction)).map(({ target }) => target);
// Every file that a run of the root reads, as compose lists them.
const closureOf = (root: string) => {
  const files = new Set([root]);
  for (const file of files) for (const id of importsOf.get(file) ?? []) files.add(id);
  return [...files];
};
const isListed = (target: string) => PAUSED_FILES.some(({ root }) => root === target);

const run = (root: string) => {
  _resetRunRouteState();
  return POST(new Request("http://localhost/api/axiom/runtime/calculate", {
    method: "POST",
    body: JSON.stringify({ root, facts: {}, variables: [] }),
  }));
};

beforeEach(() => {
  compose.mockReset().mockImplementation(async (root: string) => ({ status: 200, body: { data: { files: closureOf(root) } } }));
  calculate.mockReset().mockResolvedValue({ kind: "ok", result: { outputs: { total: 1 }, trace: [] } });
});

it.each(PAUSED_FILES)("refuses $root before it asks the API", async ({ root, reason }) => {
  const response = await run(root);
  expect(response.status).toBe(422);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "calculation_paused", message: reason });
  expect(compose).not.toHaveBeenCalled();
  expect(calculate).not.toHaveBeenCalled();
});

it.each(PAUSED_FILES)("refuses a file that takes in $root", async ({ root, reason }) => {
  compose.mockResolvedValue({ status: 200, body: { data: { files: ["be:law", root] } } });
  const response = await run("be:law");
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "calculation_paused", message: reason });
  expect(calculate).not.toHaveBeenCalled();
});

it("runs every other Belgian file of the saved catalog, except one that takes a listed file in", async () => {
  const others = belgian.filter((target) => !isListed(target));
  const refused: string[] = [];
  for (const target of others) {
    const response = await run(target);
    if (response.status === 422) refused.push(target);
    else expect(response.status, target).toBe(200);
  }
  expect(refused.sort()).toEqual([
    "be-bru:statutes/family_benefits/eligibility",
    "be-bru:statutes/family_benefits/selected_amount",
    "be-dg:statutes/family_benefits/eligibility",
    "be-vlg:statutes/family_benefits/eligibility",
    "be-wal:statutes/family_benefits/eligibility",
    "be:statutes/family_benefits/regional_routing",
    "be:statutes/income_guarantee_for_elderly/payable_amount",
    "be:statutes/social_integration/payable_amount",
  ]);
  expect(calculate).toHaveBeenCalledTimes(others.length - refused.length);
});

// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import corpusSubtrees from "@/lib/axiom/corpus-subtrees.json";

const { compose, calculate } = vi.hoisted(() => ({ compose: vi.fn(), calculate: vi.fn() }));
vi.mock("@/lib/axiom/runtime/api", async (original) => ({
  ...(await original<typeof import("@/lib/axiom/runtime/api")>()),
  isRuntimeApiConfigured: () => true,
  runtimeProxyGet: async () => ({ status: 200, body: { data: { inputs: [] } } }),
  runCalculateRoot: calculate,
}));
vi.mock("@/lib/axiom/runtime/compose-cache", () => ({ cachedCompose: compose }));
// Use plain rules to isolate the file list from relationship checks.
vi.mock("@/lib/supabase", () => ({ supabaseEncodings: { from: () => ({ select: () => ({ eq: () => ({ in: (_column: string, paths: string[]) => ({
  abortSignal: async () => ({ data: paths.map((file_path) => ({ file_path, raw_yaml: "rules: [{name: total, kind: derived}]" })) }),
}) }) }) }) } }));

import { _resetRunRouteState } from "../run/limiter";
import { knownErrorsAmong } from "@/lib/axiom/runtime/known-errors";
import { POST } from "./route";

const modules: Array<{ target: string; jurisdiction: string; imports: string[] }> = corpusSubtrees.modules;
const importsOf = new Map(modules.map(({ target, imports }) => [target, imports]));
// Every file that a run of the root reads, as compose lists them.
const closureOf = (root: string) => {
  const files = new Set([root]);
  for (const file of files) for (const id of importsOf.get(file) ?? []) files.add(id);
  return [...files];
};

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

const issue = "https://github.com/TheAxiomFoundation/rulespec-be/issues/157";
const child = {
  file: "be:statutes/income_tax/individual/tax_free_amount_tax",
  text: "The highest refundable credit per child is 570 euros here. A law of December 2025 made it 550 for income of 2025 and 2026.",
  issue,
  rules: ["belgium_pit_article_134_child_tax_credit_cap_per_child"],
};
const savings = {
  file: "be:statutes/income_tax/movable_withholding/rates",
  text: "Up to 1,050 euros of a person's savings interest a year stays untaxed here. A law of December 2025 made it 1,020 for income of 2025 and 2026.",
  issue,
  rules: ["belgium_regulated_savings_deposit_interest_exemption_amount"],
};
it.each([child.file, savings.file, "be:statutes/income_tax/individual/final_tax", "us:statutes/26/3101/a"])("adds no note to the results of %s", async (root) => {
  const response = await run(root);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.outputs).toEqual({ total: 1 });
  expect(body).not.toHaveProperty("known_errors");
});

it("finds a file's notes by any of its rules, once each in list order", () => {
  expect(knownErrorsAmong([savings.file + "#other", "be:plain", child.file, savings.file], [child, savings])).toEqual([child, savings]);
  expect(knownErrorsAmong(["be:plain"], [child, savings])).toEqual([]);
});

it("leaves an unrelated answer byte for byte unchanged", async () => {
  expect(await (await run("be:plain")).text()).toBe(
    '{"outputs":{"total":1},"trace":[],"period":null,"provenance":null,"applied":[],"dropped":[]}'
  );
});

it("only refuses when the same composition includes a paused file", async () => {
  compose.mockResolvedValueOnce({ status: 200, body: { data: {
    files: [child.file, "be:statutes/disability/allowances"],
  } } });
  const response = await run("be:mixed");
  expect(response.status).toBe(422);
  expect(await response.json()).not.toHaveProperty("known_errors");
  expect(calculate).not.toHaveBeenCalled();
});

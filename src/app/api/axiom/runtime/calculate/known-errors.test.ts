// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import corpusSubtrees from "@/lib/axiom/corpus-subtrees.json";

const { compose, calculate } = vi.hoisted(() => ({ compose: vi.fn(), calculate: vi.fn() }));
vi.mock("@/lib/axiom/runtime/api", async (original) => ({
  ...(await original<typeof import("@/lib/axiom/runtime/api")>()),
  isRuntimeApiConfigured: () => true,
  runCalculateRoot: calculate,
}));
vi.mock("@/lib/axiom/runtime/compose-cache", () => ({ cachedCompose: compose }));
// Use plain rules to isolate the file list from relationship checks.
vi.mock("@/lib/supabase", () => ({ supabaseEncodings: { from: () => ({ select: () => ({ eq: () => ({ in: (_column: string, paths: string[]) => ({
  abortSignal: async () => ({ data: paths.map((file_path) => ({ file_path, raw_yaml: "rules: [{name: total, kind: derived}]" })) }),
}) }) }) }) } }));

import { _resetRunRouteState } from "../run/limiter";
import { KNOWN_ERRORS } from "@/lib/axiom/runtime/known-errors";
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
const wageLimit = {
  file: "us:statutes/26/3101/a",
  text: "Axiom doesn't apply the wage limit on Social Security tax yet. Usually, count wages from each employer only up to the annual limit for the year you ask about. In 2026 that limit is $184,500. If the business got a new owner during the year, what the old owner paid you may count toward the same limit.",
  issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/951",
  about: "the wage limit",
  rules: ["oasdi_wage_tax"],
};
const agreement = {
  file: "us:statutes/26/3101/a",
  text: "Axiom doesn't check whether an agreement with another country covers your job. If your pay is under that country's social security system instead of the US one, this tax may not be due.",
  issue: "https://github.com/TheAxiomFoundation/rulespec-us/issues/4015",
  about: "agreements with other countries",
  rules: ["oasdi_wage_tax"],
};

it.each([
  { root: child.file, notes: [child] },
  { root: savings.file, notes: [savings] },
  { root: "be:statutes/income_tax/individual/final_tax", notes: [child, savings] },
  { root: "us:statutes/26/3101/a", notes: [wageLimit, agreement] },
])("keeps results and identifies known errors for $root", async ({ root, notes }) => {
  const response = await run(root);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.outputs).toEqual({ total: 1 });
  expect(body.known_errors).toEqual(notes);
});

// Who can get a wrong amount, and the issue that says why.
it.each([
  { section: "21", issue: 3996, says: [/^Some parents get too little here, often \$0\./, /studied full time/, /turned 13 during the year/, /your own child under 19/] },
  { section: "86", issue: 4005, says: [/payment for January reached you in December/, /paid back benefits from an earlier year/] },
  { section: "224", issue: 4009, says: [/for 2025 yet and shows an error/, /For 2026 it can\.$/] },
  { section: "225", issue: 4009, says: [/for 2025 yet and shows an error/, /For 2026 it can\.$/] },
  { section: "1401", issue: 48, says: [/not your profit: usually 92\.35% of the profit/, /\$184,500 together with your wages/] },
  { section: "1411", issue: 1052, says: [/too low, even \$0/, /Answer \$0 for both of them/, /only up to \$3,000, or \$1,500/] },
])("names what can go wrong in 26 USC $section", async ({ section, issue: number, says }) => {
  const file = `us:statutes/26/${section}`;
  const [note, ...more] = (await (await run(file)).json()).known_errors;
  expect(more).toEqual([]);
  expect(note).toMatchObject({ file, issue: `https://github.com/TheAxiomFoundation/rulespec-us/issues/${number}` });
  for (const part of says) expect(note.text).toMatch(part);
});

it("carries the note on 26 USC 1401 to the deduction that reads its tax", async () => {
  expect((await (await run("us:statutes/26/164/f")).json()).known_errors).toEqual(
    KNOWN_ERRORS.filter(({ file }) => file === "us:statutes/26/1401"),
  );
});

it("uses the complete composition through a one-rule file, once per error in list order", async () => {
  importsOf.set("be:outer", [savings.file, "be:one_rule"]);
  importsOf.set("be:one_rule", [child.file + "#other", savings.file + "#other"]);
  expect(await (await run("be:outer")).json()).toHaveProperty("known_errors", [child, savings]);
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

import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
const mocks = vi.hoisted(() => ({ eq: vi.fn(), abort: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabaseEncodings: { from: mocks.from } }));
beforeEach(() => {
  vi.clearAllMocks();
  const query = { select: vi.fn().mockReturnThis(), eq: mocks.eq, limit: vi.fn().mockReturnThis(), abortSignal: mocks.abort };
  mocks.eq.mockReturnValue(query);
  mocks.from.mockReturnValue(query);
});
it("returns the exact selected module rather than its cited source or a sibling file", async () => {
  mocks.abort.mockResolvedValue({ data: [{ file_path: "statutes/26/32.yaml", raw_yaml: "format: rulespec/v1\nrules: []" }], error: null });
  const response = await GET(new Request("http://localhost/api/axiom/rulespec?root=us%3Astatutes%2F26%2F32%23eitc"));
  expect(mocks.eq.mock.calls).toEqual([["jurisdiction", "us"], ["file_path", "statutes/26/32.yaml"]]);
  expect(await response.json()).toEqual({ root: "us:statutes/26/32", filePath: "statutes/26/32.yaml", content: "format: rulespec/v1\nrules: []" });
});
it("does not substitute another file when the selected module is missing", async () => {
  mocks.abort.mockResolvedValue({ data: [], error: null });
  expect((await GET(new Request("http://localhost/api/axiom/rulespec?root=us%3Astatutes%2F26%2F32"))).status).toBe(404);
});
it("rejects invalid module paths before querying", async () => {
  expect((await GET(new Request("http://localhost/api/axiom/rulespec?root=us%3A..%2F32"))).status).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
});
it.each([
  ["uk-isle-of-wight:policies/council-tax-reduction/2026", "uk-isle-of-wight", "policies/council-tax-reduction/2026.yaml"],
  ["us-la:statutes/47:297/4#child_care_expense_credit", "us-la", "statutes/47:297/4.yaml"],
  ["us:statutes/26/24#input.x", "us", "statutes/26/24.yaml"],
  ["us:statutes/42/1396u–1", "us", "statutes/42/1396u–1.yaml"],
  [`us:${"a".repeat(240)}`, "us", `${"a".repeat(240)}.yaml`],
])("opens %s", async (root, jurisdiction, file) => {
  mocks.abort.mockResolvedValue({ data: [{ file_path: file, raw_yaml: "rules: []" }], error: null });
  expect((await GET(new Request(`http://localhost/api/axiom/rulespec?root=${encodeURIComponent(root)}`))).status).toBe(200);
  expect(mocks.eq.mock.calls).toEqual([["jurisdiction", jurisdiction], ["file_path", file]]);
});
it.each([
  "us-la:statutes/47:297/../../26/32",
  "us-la:statutes/47:297/./4",
  "us:statutes/47:297/..",
  "us:statutes//47:297",
  "us:/statutes/26",
  "us:statutes/26/",
  "us:statutes\\..\\26",
  "us:statutes%2F..%2F26",
  "us:statutes/26\n",
  "us:statutes/26\u0000",
  "us:https://example.com/x",
  "us:uk:statutes/1",
  "uk-:statutes/1",
  "uk--wight:statutes/1",
  "uk/../us:statutes/1",
  "UK-Wight:statutes/1",
  `us:${"a".repeat(241)}`,
])("refuses %j before querying", async root => {
  expect((await GET(new Request(`http://localhost/api/axiom/rulespec?root=${encodeURIComponent(root)}`))).status).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
});

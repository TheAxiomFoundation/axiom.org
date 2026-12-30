import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearComposeCache } from "@/lib/axiom/runtime/compose-cache";
import { compositionScope } from "@/lib/axiom/runtime/composition-readiness";
import { describeRelation } from "@/lib/axiom/runtime/relation-roles";
import { _resetRunRouteState } from "../run/limiter";
import { POST } from "./route";

vi.mock("@/lib/axiom/runtime/composition-readiness", () => ({ compositionScope: vi.fn() }));

const root = "us:statutes/26/9999";
const facts = { age: 70, filing_status: 1, rent: 900 };
const people = { person_2: { age: 66 } };
const period = "2026-01";
const member = describeRelation({
  name: "member", kind: "data_relation", data_relation: { arity: 2, arguments: ["TaxUnit", "Person"] },
}, root);
const inputs = ["age", "filing_status", "rent", "wages", "self_employment_income"]
  .map(name => ({ legalId: "i." + name, name }));
const rules = [
  { entity: "Person", inputDeps: ["i.age", "i.filing_status", "i.self_employment_income"] },
  { entity: "TaxUnit", inputDeps: ["i.filing_status"] },
  { entity: "Household", inputDeps: ["i.rent", "i.wages"] },
];
const catalog = {
  inputs: [{ name: "wages", entity: "Person" }],
  relation_membership: ["convention", "explicit"],
  relations: [{
    name: member.relationId, slot_entities: member.arguments,
    tuple: ["household:1", "person:1:{index}"], explicit: true,
  }],
};

beforeEach(() => {
  clearComposeCache();
  _resetRunRouteState();
  vi.stubEnv("AXIOM_RUNTIME_API_BASE", "https://example.test/v1");
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "ready", relations: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function run(overrides: object, failure?: "500" | "throw" | "empty" | "list" | "missingDeps") {
  const calls: { path: string; init: RequestInit }[] = [];
  const bodies: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push({ path, init });
    if (path === "/v1/graph/compose") {
      if (failure === "throw") throw new Error("offline");
      const graph = { inputs, rules: failure === "empty" ? [] : rules };
      if (failure === "missingDeps") {
        return Response.json({ data: { graph: { inputs, rules: [{ entity: "Person" }] } } });
      }
      return Response.json({ data: { graph } }, { status: failure === "500" ? 500 : 200 });
    }
    if (path === "/v1/runtime/root-inputs") {
      return Response.json({ data: catalog }, { status: failure === "list" ? 500 : 200 });
    }
    if (path === "/v1/calculate") {
      bodies.push(String(init.body));
      const outputs = "root" in overrides ? { self_employment_tax: 1 } : { credit: 1 };
      return Response.json({ status: "ok", data: { outputs, explicit_relations: [member.relationId] } });
    }
    throw new Error(url);
  });
  const response = await POST(new Request("http://localhost/api/axiom/runtime/calculate", {
    method: "POST", body: JSON.stringify({ root, facts, variables: ["credit"], ...overrides }),
  }));
  expect(bodies).toHaveLength(1);
  const paths = calls.map(call => call.path);
  return { body: bodies[0], calls, paths, status: response.status, result: await response.json() };
}

it("sends one person without asking for the graph", async () => {
  const plain = await run({});
  expect(plain.paths).toEqual(["/v1/calculate"]);
  expect(plain.body).toBe('{"root":"us:statutes/26/9999","facts":{"age":70,"filing_status":1,"rent":900},"variables":["credit"]}');
  const monthly = await run({ period });
  expect(monthly.paths).toEqual(["/v1/calculate"]);
  expect(monthly.body).toBe('{"root":"us:statutes/26/9999","facts":{"age":70,"filing_status":1,"rent":900},"variables":["credit"],"household":{"period":"2026-01"}}');
});

it("names both people without reading the list when there is no relation", async () => {
  const plain = await run({ people });
  expect(plain.paths).toEqual(["/v1/graph/compose", "/v1/calculate"]);
  expect(plain.body).toBe('{"root":"us:statutes/26/9999","facts":{"filing_status":1,"rent":900},"variables":["credit"],"household":{"people":{"person_1":{"age":70,"filing_status":1},"person_2":{"age":66}}}}');
  expect(plain.result.applied).toEqual(["age", "filing_status", "rent"]);
  const monthly = await run({ people, period });
  expect(monthly.body).toBe('{"root":"us:statutes/26/9999","facts":{"filing_status":1,"rent":900},"variables":["credit"],"household":{"people":{"person_1":{"age":70,"filing_status":1},"person_2":{"age":66}},"period":"2026-01"}}');
});

it("uses the roles list once for a single member", async () => {
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "roles_required", relations: [member] });
  const sent = await run({ facts: { age: 70, wages: 20 }, relations: { [root + "#member"]: ["person_1"] } });
  expect(sent.status).toBe(200);
  expect(sent.paths).toEqual(["/v1/runtime/root-inputs", "/v1/graph/compose", "/v1/calculate"]);
  expect(sent.body).toBe('{"root":"us:statutes/26/9999","facts":{},"variables":["credit"],"household":{"people":{"person_1":{"age":70,"wages":20}},"relations":[{"name":"us:statutes/26/9999#relation.member","tuples":[["household:1","person:1:1"]]}]}}');
});

it("reads the list for a relation and uses the graph alone if the list fails", async () => {
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "ready", relations: [member] });
  const entry = { facts: { age: 70, wages: 20 }, people };
  const sent = await run(entry);
  expect(sent.paths).toEqual(["/v1/graph/compose", "/v1/runtime/root-inputs", "/v1/calculate"]);
  expect(sent.body).toBe('{"root":"us:statutes/26/9999","facts":{},"variables":["credit"],"household":{"people":{"person_1":{"age":70,"wages":20},"person_2":{"age":66}}}}');
  const fallback = await run(entry, "list");
  expect(fallback.paths).toEqual(["/v1/runtime/root-inputs", "/v1/calculate"]);
  expect(fallback.body).toBe('{"root":"us:statutes/26/9999","facts":{"wages":20},"variables":["credit"],"household":{"people":{"person_1":{"age":70},"person_2":{"age":66}}}}');
});

it("skips the graph for empty facts and the list for unambiguous answers", async () => {
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "ready", relations: [member] });
  expect((await run({ facts: {}, people })).paths).toEqual(["/v1/calculate"]);
  expect((await run({ facts: { age: 70, filing_status: 1 }, people })).paths)
    .toEqual(["/v1/graph/compose", "/v1/calculate"]);
});

it.each(["500", "throw", "empty"] as const)("keeps flat answers without a usable graph (%s)", async failure => {
  const sent = await run({ people }, failure);
  expect(sent.status).toBe(200);
  expect(sent.body).toBe('{"root":"us:statutes/26/9999","facts":{"age":70,"filing_status":1,"rent":900},"variables":["credit"],"household":{"people":{"person_1":{},"person_2":{"age":66}}}}');
});

it("checks the first person's original entry before showing self-employment tax", async () => {
  const sent = await run({
    root: "us:statutes/26/1401", variables: ["self_employment_tax"],
    facts: { self_employment_income: 184501 }, people,
  });
  expect(sent.body).toBe('{"root":"us:statutes/26/1401","facts":{},"variables":["self_employment_tax"],"household":{"people":{"person_1":{"self_employment_income":184501},"person_2":{"age":66}}}}');
  expect(sent.status).toBe(422);
  expect(sent.result.error).toBe("withheld_output");
});

it("keeps flat answers when a graph rule lacks inputDeps", async () => {
  const sent = await run({ people }, "missingDeps");
  expect(sent.status).toBe(200);
  expect(sent.paths).toEqual(["/v1/graph/compose", "/v1/calculate"]);
  expect(JSON.parse(sent.body)).toEqual({
    root, facts, variables: ["credit"], household: { people: { person_1: {}, ...people } },
  });
});

async function listRequest(entry: object) {
  const limits = new Map<AbortSignal, number>();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const signal = new AbortController().signal;
    limits.set(signal, ms);
    return signal;
  });
  try {
    const { calls } = await run(entry);
    const requests = calls.filter(call => call.path === "/v1/runtime/root-inputs");
    expect(requests).toHaveLength(1);
    const { init } = requests[0];
    return { init, limit: limits.get(init.signal!) };
  } finally {
    timeout.mockRestore();
  }
}

it("allows five seconds for the cached list when a relation and a second person need it", async () => {
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "ready", relations: [member] });
  const { init, limit } = await listRequest({ facts: { age: 70, wages: 20 }, people });
  expect(limit).toBe(5_000);
  expect(init.cache).not.toBe("no-store");
  expect(init.next?.revalidate).toBeTypeOf("number");
  expect(init.next?.revalidate).toBeGreaterThan(0);
});

it("allows twenty seconds for a fresh list when roles are required", async () => {
  vi.mocked(compositionScope).mockResolvedValue({ readiness: "roles_required", relations: [member] });
  const { init, limit } = await listRequest({
    facts: { age: 70, wages: 20 }, relations: { [root + "#member"]: ["person_1"] },
  });
  expect(limit).toBe(20_000);
  expect(init.cache).toBe("no-store");
});

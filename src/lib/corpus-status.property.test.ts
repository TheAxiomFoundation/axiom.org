import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { corpusLookupPathsForCitation } from "@/lib/axiom/ops-citations";

// Graph availability asks the serving API; here it is an input the test sets.
const graph = vi.hoisted(() => ({ citations: new Set<string>() }));
vi.mock("@/lib/axiom/ops-graph-availability", () => ({
  availableGraphCitations: vi.fn(async () => new Set(graph.citations)),
}));

import {
  getEncodingStatus,
  type EncodingStatusRun,
  type LiveEncodingRun,
} from "./corpus-status";
import { resetOpsLive } from "@/lib/axiom/ops-live";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  graph.citations = new Set();
});

// Small alphabets so generated citations share prefixes and near-miss
// siblings ("a" vs "ab"), which is where document-root matching can go wrong.
const segment = fc.constantFrom("a", "b", "ab");
const parsedCitation = fc
  .tuple(fc.constantFrom("us", "uk"), fc.array(segment, { minLength: 2, maxLength: 5 }))
  .map(([scope, segments]) => `${scope}:${segments.join("/")}`);
const citation = fc.oneof(
  { weight: 6, arbitrary: parsedCitation },
  { weight: 1, arbitrary: fc.constant("not a citation") }
);
const text = fc.constantFrom(null, "", "   ", "Label A", " Label B ", "Heading C");

const runRow = fc.record({
  citation: fc.option(citation, { nil: null }),
  has_issues: fc.option(fc.boolean(), { nil: null }),
  data_source: fc.option(fc.constantFrom("reviewer_agent", "ci"), { nil: null }),
});
const liveRow = fc.record({
  citation,
  status: fc.constantFrom("running", "completed", "failed"),
});

/** Supabase rows as they would come back for any path; the mock applies the
 *  request's `in.(...)` filter, as PostgREST does. */
const scenario = fc
  .record({
    runs: fc.array(runRow, { maxLength: 10 }),
    live: fc.array(liveRow, { maxLength: 5 }),
    liveFails: fc.boolean(),
    activeFails: fc.boolean(),
    navFails: fc.boolean(),
    provisionsFails: fc.boolean(),
  })
  .chain((base) => {
    const citations = [
      ...base.runs.map((run) => run.citation),
      ...base.live.map((run) => run.citation),
    ].filter((value): value is string => value != null);
    // Every path a lookup could ask for, plus near-miss siblings.
    const pool = [
      ...new Set(
        citations.flatMap((value) =>
          prefixes(corpusLookupPathsForCitation(value).at(-1)).flatMap((path) => [
            path,
            `${path}b`,
          ])
        )
      ),
    ];
    const poolPath = pool.length > 0 ? fc.constantFrom(...pool) : fc.constant("us/a/a");
    return fc.record({
      base: fc.constant(base),
      nav: fc.array(fc.record({ path: poolPath, label: text }), { maxLength: 12 }),
      provisions: fc.array(
        fc.record({
          citation_path: fc.option(poolPath, { nil: null }),
          heading: text,
          parent_id: fc.constantFrom(null, "parent"),
        }),
        { maxLength: 12 }
      ),
      graph: fc.subarray([...new Set(citations)]),
    });
  });

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

describe("getEncodingStatus properties", () => {
  it("keeps an older active run and the new start when abandoned starts fill history", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    const ago = (ms: number) => new Date(now - ms).toISOString();
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 199, max: 300 }),
          fc.integer({ min: 0, max: 600_000 }),
          fc.boolean(),
          async (abandoned, age, historyAvailable) => {
            const run = (id: string, minutes: number, heartbeat = minutes * 60_000) => ({
              id,
              status: "running",
              started_at: ago(minutes * 60_000),
              last_heartbeat_at: ago(heartbeat),
            });
            const rows = [
              run("active", 20, age),
              ...Array.from({ length: abandoned }, (_, i) => run(`stalled-${i}`, 11)),
              run("new", historyAvailable ? 0 : 1),
            ];
            const reads: URLSearchParams[] = [];
            vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
              const url = new URL(String(input));
              if (!url.pathname.endsWith("/live_encoding_runs")) return json([]);
              const query = url.searchParams;
              reads.push(query);
              const since = query.get("last_heartbeat_at")!.slice("gte.".length);
              const history = query.get("order") === "started_at.desc";
              if (history && !historyAvailable) return json([], 404);
              const by = history ? "started_at" : "last_heartbeat_at";
              return json(
                rows
                  .filter((row) => row.last_heartbeat_at >= since)
                  .sort((a, b) => b[by].localeCompare(a[by]))
                  .slice(0, Number(query.get("limit")))
              );
            });

            const result = await getEncodingStatus();
            const ids = result.value!.live_runs.map((row) => row.id);
            expect(ids[0]).toBe("new");
            expect(ids.at(-1)).toBe("active");
            expect(ids).toHaveLength(historyAvailable ? 201 : 2);
            expect(new Set(ids).size).toBe(ids.length);
            const active = reads.find((query) => query.get("status") === "eq.running");
            expect(active?.get("last_heartbeat_at")).toBe(`gte.${ago(600_000)}`);
            expect(active?.get("order")).toBe("last_heartbeat_at.desc");
            expect(active?.get("limit")).toBe("500");
          }
        ),
        { examples: [[199, 0, true], [199, 600_000, true], [199, 0, false]], endOnFailure: true }
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns what /ops reads, resolved from only the rows it asked for", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        resetOpsLive();
        const { fetchMock, requested } = stubSupabase(s);
        graph.citations = new Set(s.graph);

        const status = await getEncodingStatus();

        const runs = runRows(s);
        // If history fails, the running rows can still come from the second read.
        const live = liveRows(s).filter(
          (run) => !s.base.liveFails || (!s.base.activeFails && run.status === "running")
        );
        const citations = [...runs.map((r) => r.citation), ...live.map((r) => r.citation)];
        const expectedLookups = new Set(
          citations.flatMap((value) =>
            value ? prefixes(corpusLookupPathsForCitation(value).at(-1)) : []
          )
        );
        // The generator stays under the 200-path lookup cap, so no path is dropped.
        expect(expectedLookups.size).toBeLessThanOrEqual(200);

        expect(status.error).toBeNull();
        expect(status.source).toBe("supabase");
        const value = status.value!;
        expect(Object.keys(value).sort()).toEqual([
          "citation_document_paths",
          "citation_labels",
          "latest_runs",
          "live_runs",
          "refreshed_at",
        ]);

        // Runs pass through in order; graph_available is exactly membership.
        expect(value.latest_runs).toEqual(
          runs.map((run) => ({
            ...run,
            graph_available: run.citation != null && graph.citations.has(run.citation),
          }))
        );
        // Each live row appears once, even when both reads include it.
        expect(value.live_runs).toEqual(live);

        // History and active runs are separate reads. Look up only parsed citations.
        const tables = fetchMock.mock.calls.map(([input]) =>
          new URL(String(input)).pathname.replace("/rest/v1/", "")
        );
        const lookups = expectedLookups.size > 0 ? ["current_navigation_nodes", "current_provisions"] : [];
        expect(tables.sort()).toEqual(
          ["encoding_runs", "live_encoding_runs", "live_encoding_runs", ...lookups].sort()
        );
        if (expectedLookups.size > 0) {
          expect(requested.current_navigation_nodes).toEqual(expectedLookups);
          expect(requested.current_provisions).toEqual(expectedLookups);
        }

        // Labels: a provision's first non-blank heading, else the last
        // non-blank navigation label, trimmed; nothing for other paths.
        const nav = s.base.navFails ? [] : s.nav.filter((row) => expectedLookups.has(row.path));
        const provisions = s.base.provisionsFails
          ? []
          : s.provisions.filter(
              (row) => row.citation_path != null && expectedLookups.has(row.citation_path)
            );
        const expectedLabels: Record<string, string> = {};
        for (const row of nav) {
          const label = row.label?.trim();
          if (label) expectedLabels[row.path] = label;
        }
        const headed = new Set<string>();
        for (const row of provisions) {
          const heading = row.heading?.trim();
          if (heading && !headed.has(row.citation_path!)) {
            expectedLabels[row.citation_path!] = heading;
            headed.add(row.citation_path!);
          }
        }
        expect(value.citation_labels).toEqual(expectedLabels);

        // Document root: the shortest parentless provision with a heading of
        // its own that is the citation's leaf or an ancestor of it on a "/"
        // boundary, else the shortest parentless one.
        const parentless = provisions.filter((row) => row.parent_id === null);
        const roots = parentless.map((row) => row.citation_path!);
        const headedRoots = new Set(parentless.filter((row) => row.heading?.trim()).map((row) => row.citation_path!));
        const expectedRoots: Record<string, string> = {};
        for (const value of citations) {
          if (!value) continue;
          const leaf = corpusLookupPathsForCitation(value).at(-1);
          if (!leaf) continue;
          const matches = roots.filter((root) => leaf === root || leaf.startsWith(`${root}/`));
          if (matches.length === 0) continue;
          const headed = matches.filter((root) => headedRoots.has(root));
          expectedRoots[value] = (headed.length ? headed : matches).reduce((a, b) => (b.length < a.length ? b : a));
        }
        expect(value.citation_document_paths).toEqual(expectedRoots);
      })
    );
  });

  it("fails the status only when the encoding runs read fails", async () => {
    await fc.assert(
      fc.asyncProperty(
        scenario,
        fc.constantFrom<500 | 503 | "non-array">(500, 503, "non-array"),
        async (s, failure) => {
          resetOpsLive();
          stubSupabase(s, failure);

          const status = await getEncodingStatus();

          expect(status.value).toBeNull();
          expect(status.source).toBeNull();
          expect(status.error).toMatch(
            failure === "non-array"
              ? /non-array payload for encodings\.encoding_runs/
              : new RegExp(`Supabase returned ${failure} for encodings\\.encoding_runs`)
          );
        }
      )
    );
  });
});

function prefixes(path: string | undefined): string[] {
  if (!path) return [];
  const segments = path.split("/");
  const out: string[] = [];
  for (let depth = 3; depth <= segments.length; depth++) {
    out.push(segments.slice(0, depth).join("/"));
  }
  return out;
}

function runRows(s: Scenario): EncodingStatusRun[] {
  return s.base.runs.map((run, i) => ({
    id: `run-${i}`,
    timestamp: `2026-09-29T00:00:${String(59 - i).padStart(2, "0")}.000Z`,
    citation: run.citation,
    total_duration_ms: 1000 + i,
    agent_type: "encoder",
    agent_model: "model",
    data_source: run.data_source,
    has_issues: run.has_issues,
    session_id: null,
    encoder_version: "0.0.1",
  }));
}

function liveRows(s: Scenario): LiveEncodingRun[] {
  return s.base.live.map((run, i) => ({
    id: `live-${i}`,
    citation: run.citation,
    status: run.status,
    started_at: "2026-09-29T00:00:00.000Z",
    last_heartbeat_at: "2026-09-29T00:01:00.000Z",
    finished_at: null,
    phase: null,
    attempt: 1,
    backend: "codex",
    model: "model",
    encoder_version: "0.0.1",
    run_id: null,
    runner: { hostname: `host-${i}` },
  }));
}

function stubSupabase(s: Scenario, runsFailure?: 500 | 503 | "non-array") {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  const requested: Record<string, Set<string>> = {};
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const filter = url.searchParams.get(table === "current_navigation_nodes" ? "path" : "citation_path");
    const inList = new Set([...(filter ?? "").matchAll(/"([^"]*)"/g)].map((m) => m[1]));
    if (filter) requested[table] = inList;

    if (table === "encoding_runs") {
      if (runsFailure === "non-array") return json({ rows: [] });
      if (runsFailure) return json({ message: "down" }, runsFailure);
      return json(runRows(s));
    }
    // One table's read failing (a 500: PostgREST answering about that query).
    // A gateway error (503, 522) means the database is down and skips the rest.
    if (table === "live_encoding_runs") {
      if (url.searchParams.get("status") === "eq.running") {
        return s.base.activeFails
          ? json({ message: "missing" }, 404)
          : json(liveRows(s).filter((run) => run.status === "running"));
      }
      if (s.base.liveFails) return json({ message: "failed" }, 500);
      // Simulate a heartbeat between the two successful reads.
      return json(liveRows(s).map((row) =>
        !s.base.activeFails && row.status === "running"
          ? { ...row, last_heartbeat_at: "2026-09-29T00:00:30.000Z" }
          : row
      ));
    }
    if (table === "current_navigation_nodes") {
      return s.base.navFails
        ? json({ message: "failed" }, 500)
        : json(s.nav.filter((row) => inList.has(row.path)));
    }
    if (table === "current_provisions") {
      return s.base.provisionsFails
        ? json({ message: "failed" }, 500)
        : json(
            s.provisions.filter(
              (row) => row.citation_path != null && inList.has(row.citation_path)
            )
          );
    }
    return json({ message: `unexpected read of ${table}` }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, requested };
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSnapStates } from "./snap-states-data";
import { resetOpsLive } from "./ops-live";
import { pipelineAttempt } from "@/test/pipeline-attempt";

const NOW = Date.parse("2026-12-16T15:00:00Z");

function jsonResponse(value: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => value } as Response;
}

function stubSupabase() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
}

const document = (i: number, bundle = "us-vt/snap") => ({
  bundle_id: bundle,
  name: `Document ${i}`,
  citation_path: `${bundle.split("/")[0]}/manual/snap/${i}`,
  scope: "in",
  in_corpus: true,
  provisions: 2,
  encoded_provisions: 1,
  unvalidated_provisions: 0,
  partly_provisions: 0,
  deferred_provisions: 0,
  provisions_in_progress: 0,
  provisions_failed: 0,
});

beforeEach(() => resetOpsLive());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getSnapStates", () => {
  it("is empty without Supabase configuration", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(await getSnapStates(NOW, null)).toEqual({ rows: [], projection: null, collectedAt: null, error: null });
  });

  it("reads the SNAP bundles, every page of their documents, and the landings", async () => {
    stubSupabase();
    const fullPage = Array.from({ length: 1000 }, (_, i) => document(i));
    const requests: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        requests.push(url);
        const offset = url.searchParams.get("offset");
        if (url.pathname.endsWith("/program_bundles")) {
          return jsonResponse([
            { id: "us/snap", jurisdiction: "us", parity: null, collected_at: "2026-12-16T14:00:00Z" },
            { id: "us-vt/snap", jurisdiction: "us-vt", parity: null, collected_at: "2026-12-16T14:57:00Z" },
          ]);
        }
        if (url.pathname.endsWith("/program_bundle_documents")) {
          return jsonResponse(offset === "0" ? fullPage : offset === "1000" ? [document(1000), document(1001)] : []);
        }
        return jsonResponse(
          offset === "0"
            ? [
                pipelineAttempt({
                  id: "1",
                  citation: "us-vt/manual/snap/7/a",
                  pr_state: "merged",
                  pr_targets_default: true,
                  pr_merged_at: "2026-12-10T12:00:00Z",
                }),
              ]
            : []
        );
      })
    );

    const data = await getSnapStates(NOW, "2027-06-30");
    expect(data.error).toBeNull();
    expect(data.collectedAt).toBe("2026-12-16T14:57:00Z");
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({ jurisdiction: "us-vt", documents: 1002, units: 2004, landed: 1002, recentLandings: 1 });
    expect(data.projection).toMatchObject({ statesLeft: 1, remaining: 1002, pace: 0.25 });
    expect(data.projection?.target?.date).toBe("2027-06-30");

    const documents = requests.filter((u) => u.pathname.endsWith("/program_bundle_documents"));
    expect(documents[0].searchParams.get("bundle_id")).toBe("like.us-*/snap");
    expect(documents[0].searchParams.get("tier")).toBe("eq.full");
    // The first group of pages is read side by side; the short page ends the read.
    expect(documents.map((u) => u.searchParams.get("offset")).sort()).toEqual(["0", "1000", "2000", "3000", "4000"]);
    expect(requests.find((u) => u.pathname.endsWith("/program_bundles"))?.searchParams.get("program")).toBe("eq.snap");
  });

  it("is empty when the tables are not there, and names any other failure", async () => {
    stubSupabase();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 404)));
    expect(await getSnapStates(NOW, null)).toMatchObject({ rows: [], error: null });

    resetOpsLive();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 400)));
    expect((await getSnapStates(NOW, null)).error).toMatch(/returned 400/);
  });

  it("passes on a failed read of the landings", async () => {
    stubSupabase();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        new URL(String(input)).pathname.endsWith("/pipeline_attempts") ? jsonResponse({}, 400) : jsonResponse([])
      )
    );
    expect((await getSnapStates(NOW, null)).error).toMatch(/returned 400/);
  });
});

/**
 * With AXIOM_OPS_GITHUB_SNAPSHOT on, no /ops loader path may reach the site's
 * GitHub client: here every client function throws, and every request to a
 * GitHub host fails the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, fakeWorld, FIXTURE_NOW } from "@/test/fake-github";
import { getCorpusView, resetCorpusViewFailure } from "./corpus-releases";
import { collectOpsGithub, createGitHubReader, emptyCounts } from "./ops-github-collect";
import { resetOpsGithubSnapshot } from "./ops-github-snapshot-data";
import { loadFlow } from "./pipeline-flow-data";
import { getIngestEvents, resetIngestRead } from "./pipeline-ingest-data";
import { FLOW_WORKFLOWS } from "./workflow-health";
import { getWorkflowHealth } from "./workflow-health-data";

const reached = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("@/lib/github/client", () => {
  const refuse = (name: string) =>
    vi.fn(() => {
      reached.calls.push(name);
      throw new Error(`the GitHub client was reached: ${name}`);
    });
  return {
    githubJson: refuse("githubJson"),
    githubGraphql: refuse("githubGraphql"),
    githubGraphqlCached: refuse("githubGraphqlCached"),
    githubRequestHeaders: refuse("githubRequestHeaders"),
    hasGitHubCredential: refuse("hasGitHubCredential"),
    resetGitHubClient: vi.fn(),
  };
});
vi.mock("next/cache", () => ({ unstable_cache: <T,>(fn: T) => fn }));
vi.mock("./pipeline-events-data", () => ({
  getPipelineEvents: vi.fn(async () => ({ events: [], origin: "event_log", error: null })),
  getStationTargets: vi.fn(async () => ({ targets: [], seeded: false })),
}));

beforeEach(() => {
  vi.useFakeTimers({ now: FIXTURE_NOW + 60_000, toFake: ["Date"] });
  reached.calls = [];
  resetOpsGithubSnapshot();
  resetCorpusViewFailure();
  resetIngestRead();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function siteWithSnapshot(rows: boolean) {
  const world = fakeWorld();
  if (rows) {
    const { fetch } = fakeFetch(world);
    const reader = createGitHubReader({ token: "t", fetch, counts: emptyCounts() });
    world.tables.ops_github_snapshots = await collectOpsGithub({
      readers: { github: reader, workflows: () => reader },
      counts: emptyCounts(),
      previous: {},
      registered: new Set(),
      releaseJurisdictions: ["us-al"],
      now: FIXTURE_NOW,
    });
  }
  const site = fakeFetch(world, { blockGitHub: true });
  vi.stubGlobal("fetch", site.fetch);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("AXIOM_GITHUB_TOKEN", "token");
  vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", "1");
  return site.log;
}

describe("with the snapshot switch on", () => {
  it.each([true, false])("no loader reaches the GitHub client (snapshot rows present: %s)", async (rows) => {
    const log = await siteWithSnapshot(rows);
    const corpus = await getCorpusView();
    const ingest = await getIngestEvents();
    const health = await getWorkflowHealth(FLOW_WORKFLOWS);
    const line = await loadFlow({ days: 30, jurisdiction: null, workflows: false });
    const api = await loadFlow({ days: 90, jurisdiction: "us", workflows: true });
    expect(corpus).not.toBeNull();
    expect(ingest.events.length).toBeGreaterThan(0);
    expect(health.every((w) => (rows ? w.read !== null : w.read === null))).toBe(true);
    expect(line.error).toBeNull();
    expect(api.error).toBeNull();
    expect(reached.calls).toEqual([]);
    expect(log.github).toEqual([]);
  });

  it("the switch off still reads GitHub as before (the client is reached)", async () => {
    await siteWithSnapshot(true);
    vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", "");
    await getCorpusView();
    expect(reached.calls.length).toBeGreaterThan(0);
  });
});

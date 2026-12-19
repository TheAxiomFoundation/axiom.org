/**
 * The snapshot contract: on the same recorded GitHub answers, the loaders
 * fed by the collector's rows show what the loaders that read GitHub show,
 * and with the switch on a page view makes no GitHub request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, fakeWorld, FIXTURE_NOW, type FakeWorld } from "@/test/fake-github";
import { githubClientStats, resetGitHubClient } from "@/lib/github/client";
import { getCorpusView, readCorpusView, readCorpusViewFromSnapshot, resetCorpusViewFailure } from "./corpus-releases";
import { collectOpsGithub, createGitHubReader, emptyCounts, newSlots } from "./ops-github-collect";
import {
  isSnapshotPayload,
  OPS_GITHUB_SNAPSHOT_SCHEMA,
  OPS_GITHUB_STALE_AFTER_MS,
  snapshotFromRow,
  snapshotTime,
  type OpsGithubSnapshotRow,
} from "./ops-github-snapshot";
import { opsGithubSnapshotOn, readOpsGithubSnapshot, resetOpsGithubSnapshot } from "./ops-github-snapshot-data";
import { getIngestEvents, readIngest, readIngestFromSnapshot, resetIngestRead } from "./pipeline-ingest-data";
import { releaseRoot } from "./pipeline-ingest";
import { loadFlow } from "./pipeline-flow-data";
import { FLOW_WORKFLOWS, readWorkflow } from "./workflow-health";
import { getWorkflowHealth, workflowHealthFromSnapshot } from "./workflow-health-data";

vi.mock("next/cache", () => ({ unstable_cache: <T,>(fn: T) => fn }));
vi.mock("./pipeline-events-data", () => ({
  getPipelineEvents: vi.fn(async () => ({ events: [], origin: "event_log", error: null })),
  getStationTargets: vi.fn(async () => ({ targets: [], seeded: false })),
}));

/** One collector pass against the recorded answers. */
async function collect(world: FakeWorld, previous: Record<string, OpsGithubSnapshotRow> = {}, now = FIXTURE_NOW) {
  const { fetch, log } = fakeFetch(world);
  const counts = emptyCounts();
  const slots = newSlots();
  const reader = (etags?: unknown) => createGitHubReader({ token: "t", fetch, counts, slots, etags: etags as never });
  const github = reader((previous.ingest_events?.state as { etags?: unknown } | undefined)?.etags);
  const workflows = reader((previous.workflow_health?.state as { etags?: unknown } | undefined)?.etags);
  const rows = await collectOpsGithub({
    readers: { github, workflows: () => workflows },
    counts,
    previous,
    registered: new Set((world.tables.release_objects as Array<{ release_name: string }>).map((r) => r.release_name)),
    releaseJurisdictions: (world.tables.release_objects as Array<{ release_name: string }>).map((r) => releaseRoot(r.release_name)),
    now,
  });
  return { rows, counts, log, byDataset: Object.fromEntries(rows.map((row) => [row.dataset, row])) as Record<string, OpsGithubSnapshotRow> };
}

function site(world: FakeWorld, blockGitHub = false) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("AXIOM_GITHUB_TOKEN", "token");
  const fake = fakeFetch(world, { blockGitHub });
  vi.stubGlobal("fetch", fake.fetch);
  return fake;
}

const withoutTimes = <T extends object>(view: T) => ({ ...view, readAt: undefined, snapshotNote: undefined });

beforeEach(() => {
  // Snapshot reads judge a row's age by the clock: the fixture's pass was a minute ago.
  vi.useFakeTimers({ now: FIXTURE_NOW + 60_000, toFake: ["Date"] });
  resetGitHubClient();
  resetOpsGithubSnapshot();
  resetCorpusViewFailure();
  resetIngestRead();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("snapshot rows", () => {
  it("are three, of this schema version, with payloads of the shape the site reads", async () => {
    const { rows } = await collect(fakeWorld());
    expect(rows.map((row) => row.dataset)).toEqual(["corpus_view", "ingest_events", "workflow_health"]);
    for (const row of rows) {
      expect(row.schema_version).toBe(OPS_GITHUB_SNAPSHOT_SCHEMA);
      expect(row.generated_at).toBe(new Date(FIXTURE_NOW).toISOString());
      expect(isSnapshotPayload(row.dataset, row.payload)).toBe(true);
      // A row goes through JSON (jsonb) and stays valid.
      expect(isSnapshotPayload(row.dataset, JSON.parse(JSON.stringify(row.payload)))).toBe(true);
    }
  });

  it("refuse payloads of another shape", () => {
    expect(isSnapshotPayload("corpus_view", { repos: ["us"], pins: { us: { release: 3 } }, openPrs: null, lastPublish: null, errors: [] })).toBe(false);
    expect(isSnapshotPayload("corpus_view", { repos: "us" })).toBe(false);
    expect(isSnapshotPayload("corpus_view", { repos: [], pins: {}, openPrs: { count: "1" }, lastPublish: null, errors: [] })).toBe(false);
    expect(isSnapshotPayload("corpus_view", { repos: [], pins: {}, openPrs: null, lastPublish: { at: 1 }, errors: [] })).toBe(false);
    expect(isSnapshotPayload("ingest_events", { runs: [{ id: "7" }], prs: {}, pins: [], errors: [] })).toBe(false);
    expect(isSnapshotPayload("ingest_events", { runs: [], prs: { 1: { number: 1 } }, pins: null, errors: [] })).toBe(false);
    expect(isSnapshotPayload("ingest_events", { runs: [], prs: {}, pins: [{ repo: "x" }], errors: [] })).toBe(false);
    expect(isSnapshotPayload("ingest_events", { runs: [], prs: {}, pins: null, errors: [] })).toBe(true);
    expect(isSnapshotPayload("workflow_health", { workflows: [{ repo: "a", file: "b", read: { state: "active", last: { at: 1 } } }] })).toBe(false);
    expect(isSnapshotPayload("workflow_health", { workflows: [{ repo: "a", file: "b", read: { state: "active", last: null, running: { conclusion: "x", at: "y", url: "z" }, week: null } }] })).toBe(false);
    expect(isSnapshotPayload("workflow_health", { workflows: [{ repo: "a", file: "b", read: { state: "active", last: null, running: null, week: { runs: 1 } } }] })).toBe(false);
    expect(isSnapshotPayload("workflow_health", { workflows: [{ repo: "a", file: "b", branch: "main", read: null }] })).toBe(true);
  });

  it("are read as missing, of another version, malformed, fresh or old", () => {
    const row = { dataset: "workflow_health", schema_version: OPS_GITHUB_SNAPSHOT_SCHEMA, generated_at: "2026-11-02T00:00:00Z", payload: { workflows: [] } };
    expect(snapshotFromRow("workflow_health", undefined)).toMatchObject({ payload: null, note: "no GitHub snapshot yet" });
    expect(snapshotFromRow("workflow_health", { ...row, schema_version: 99 }).note).toBe(`GitHub snapshot has schema 99, the site reads ${OPS_GITHUB_SNAPSHOT_SCHEMA}`);
    expect(snapshotFromRow("workflow_health", { ...row, payload: {} }).note).toBe("GitHub snapshot is malformed");
    expect(snapshotFromRow("workflow_health", { ...row, generated_at: "soon" }).note).toBe("GitHub snapshot is malformed");
    expect(snapshotFromRow("workflow_health", row, Date.parse(row.generated_at) + 60_000)).toMatchObject({ stale: false, note: null, generatedAt: row.generated_at });
    const old = snapshotFromRow("workflow_health", row, Date.parse(row.generated_at) + OPS_GITHUB_STALE_AFTER_MS + 1);
    expect(old).toMatchObject({ stale: true, note: "GitHub data as of Nov 1, 7:00 PM EST" });
    expect(snapshotTime("2026-12-19T06:05:00Z")).toBe("Dec 19, 1:05 AM EST");
  });
});

describe("the switch", () => {
  it("is off unless AXIOM_OPS_GITHUB_SNAPSHOT says on", () => {
    expect(opsGithubSnapshotOn()).toBe(false);
    for (const on of ["1", "true", " ON "]) {
      vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", on);
      expect(opsGithubSnapshotOn()).toBe(true);
    }
    vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", "0");
    expect(opsGithubSnapshotOn()).toBe(false);
  });
});

describe("the loaders on the snapshot show what the loaders on GitHub show", () => {
  it("corpus panel", async () => {
    const world = fakeWorld();
    const { rows } = await collect(world);
    world.tables.ops_github_snapshots = rows;
    site(world);
    const live = await readCorpusView();
    expect(live.jurisdictions.length).toBeGreaterThan(3);
    // An archived repo with a release keeps its encoder row.
    expect(live.jurisdictions.find((j) => j.jurisdiction === "us-al")?.encoder?.release).toBe("us-al-rulespec-1");
    const snapshot = await readCorpusViewFromSnapshot();
    expect(withoutTimes(snapshot)).toEqual(withoutTimes(live));
    expect(snapshot.snapshotNote).toBeNull();
  });

  it("ingest stations", async () => {
    const world = fakeWorld();
    const { rows } = await collect(world);
    world.tables.ops_github_snapshots = rows;
    site(world);
    const live = await readIngest(FIXTURE_NOW);
    expect(live.error).toBeNull();
    expect(live.events.some((e) => e.station === "release_pin")).toBe(true);
    vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", "1");
    const snapshot = await readIngestFromSnapshot();
    expect(snapshot).toEqual(live);
  });

  it("workflow alerts", async () => {
    const world = fakeWorld();
    const { rows } = await collect(world);
    world.tables.ops_github_snapshots = rows;
    site(world);
    const live = await getWorkflowHealth(FLOW_WORKFLOWS, (spec) => readWorkflow(spec, FIXTURE_NOW));
    expect(live.every((w) => w.read?.state === "active")).toBe(true);
    const snapshot = await workflowHealthFromSnapshot(FLOW_WORKFLOWS);
    expect(snapshot.map((w) => ({ ...w, snapshotNote: undefined }))).toEqual(live);
  });
});

describe("with the switch on", () => {
  it("a page view and /api/ops/flow make no GitHub request", async () => {
    const world = fakeWorld();
    const { rows } = await collect(world);
    world.tables.ops_github_snapshots = rows;
    const { log } = site(world, true);
    vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", "1");
    const corpus = await getCorpusView();
    const ingest = await getIngestEvents();
    const flow = await loadFlow({ days: 30, jurisdiction: null, now: FIXTURE_NOW + 60_000 });
    expect(corpus?.jurisdictions.find((j) => j.jurisdiction === "us")?.encoder?.release).toBe("us-rulespec-b");
    expect(ingest.error).toBeNull();
    expect(ingest.events.length).toBeGreaterThan(0);
    expect(flow.error).toBeNull();
    expect(log.github).toEqual([]);
    expect(githubClientStats().upstream).toBe(0);
  });

  it("an old snapshot is shown with its time; a missing one leaves the GitHub parts out, still with no GitHub request", async () => {
    const world = fakeWorld();
    const { rows } = await collect(world);
    world.tables.ops_github_snapshots = rows;
    const { log } = site(world, true);
    vi.stubEnv("AXIOM_OPS_GITHUB_SNAPSHOT", "1");
    const later = FIXTURE_NOW + OPS_GITHUB_STALE_AFTER_MS + 60_000;
    vi.setSystemTime(later);
    {
      const corpus = await readCorpusViewFromSnapshot();
      expect(corpus.snapshotNote).toBe("GitHub data as of Nov 1, 7:00 PM EST");
      expect(corpus.openPrs?.count).toBe(47);
      const ingest = await readIngestFromSnapshot();
      expect(ingest.error).toBe("GitHub data as of Nov 1, 7:00 PM EST");
      const health = await workflowHealthFromSnapshot(FLOW_WORKFLOWS);
      expect(health[0].snapshotNote).toBe("GitHub data as of Nov 1, 7:00 PM EST");
      // /api/ops/flow carries the stamp once, not in every workflow's detail.
      const flow = await loadFlow({ days: 30, jurisdiction: null, now: later });
      expect(flow.snapshotNote).toBe("GitHub data as of Nov 1, 7:00 PM EST");
      expect(flow.model.alerts.some((a) => a.detail.includes("as of"))).toBe(false);

      // The table answers with no row.
      world.tables.ops_github_snapshots = [];
      resetOpsGithubSnapshot();
      const bare = await readCorpusViewFromSnapshot();
      expect(bare).toMatchObject({ openPrs: null, lastPublish: null, snapshotNote: "no GitHub snapshot yet" });
      expect(bare.jurisdictions.every((j) => j.encoder === null)).toBe(true);
      const ingestBare = await readIngestFromSnapshot();
      expect(ingestBare.unmeasured).toEqual({ release_pin: "no GitHub snapshot to read" });
      expect((await workflowHealthFromSnapshot(FLOW_WORKFLOWS)).every((w) => w.read === null)).toBe(true);
    }
    expect(log.github).toEqual([]);
  });

  it("a snapshot read that fails gives the last good copy with its time, else none", async () => {
    const world = fakeWorld();
    const { rows } = await collect(world);
    world.tables.ops_github_snapshots = rows;
    site(world, true);
    expect((await readOpsGithubSnapshot("corpus_view", FIXTURE_NOW)).payload).not.toBeNull();
    delete (world.tables as Record<string, unknown>).ops_github_snapshots; // 404: the table is gone
    const saved = await readOpsGithubSnapshot("corpus_view", FIXTURE_NOW);
    expect(saved).toMatchObject({ stale: false, note: "GitHub data as of Nov 1, 7:00 PM EST" });
    expect(saved.payload).not.toBeNull();
    const never = await readOpsGithubSnapshot("ingest_events", FIXTURE_NOW);
    expect(never).toMatchObject({ payload: null, note: expect.stringContaining("GitHub snapshot not read: Supabase returned 404") });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    resetOpsGithubSnapshot();
    expect((await readOpsGithubSnapshot("corpus_view")).note).toBe("GitHub snapshot not read: Supabase is not configured");
  });
});

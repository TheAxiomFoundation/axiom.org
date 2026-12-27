import { describe, expect, it, vi } from "vitest";
import { fakeFetch, fakeWorld, FIXTURE_NOW, type FakeWorld } from "@/test/fake-github";
import {
  collectOpsGithub,
  createGitHubReader,
  emptyCounts,
  FULL_READ_MS,
  INCREMENTAL_PAGE,
  newSlots,
  type CallCounts,
} from "./ops-github-collect";
import type { IngestGithubPayload, OpsGithubSnapshotRow } from "./ops-github-snapshot";
import { FLOW_WORKFLOWS } from "./workflow-health";

type Rows = Record<string, OpsGithubSnapshotRow>;

/** One pass; `fail` makes matching GitHub requests answer `status` (or throw). */
async function pass(
  world: FakeWorld,
  previous: Rows = {},
  options: { now?: number; fail?: (url: string, body: string) => number | null; apiReader?: boolean; releaseJurisdictions?: string[] } = {}
) {
  const fake = fakeFetch(world);
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const status = options.fail?.(String(input), String(init?.body ?? ""));
    if (status) return new Response(JSON.stringify({ message: "boom" }), { status, headers: { "Content-Type": "application/json" } });
    return fake.fetch(input, init);
  }) as typeof globalThis.fetch;
  const counts: CallCounts = emptyCounts();
  const slots = newSlots();
  const sleep = async () => {};
  const github = createGitHubReader({ token: "t", fetch, counts, slots, sleep, etags: (previous.ingest_events?.state as never)?.["etags"] });
  const workflows = createGitHubReader({ token: "t", fetch, counts, slots, sleep, etags: (previous.workflow_health?.state as never)?.["etags"] });
  const rows = await collectOpsGithub({
    readers: { github, workflows: (repo) => (repo === "axiom-api" && options.apiReader === false ? null : workflows) },
    counts,
    previous,
    registered: new Set(["us-rulespec-a", "us-rulespec-b", "uk-rulespec-1", "us-al-rulespec-1"]),
    releaseJurisdictions: options.releaseJurisdictions ?? ["us", "uk", "us-al"],
    now: options.now ?? FIXTURE_NOW,
  });
  const byDataset = Object.fromEntries(rows.map((row) => [row.dataset, row])) as Rows;
  return { byDataset, counts, log: fake.log, ingest: byDataset.ingest_events.payload as IngestGithubPayload };
}

const pinOf = (ingest: IngestGithubPayload, repo: string, release: string) => ingest.pins?.find((p) => p.repo === repo && p.release === release);

describe("collectOpsGithub", () => {
  it("reads every data set in a few batched queries on the first pass", async () => {
    const { byDataset, counts, ingest, log } = await pass(fakeWorld());
    // Discovery, one history query for the five repos, one commit lookup, one axiom-corpus lookup.
    expect(counts).toEqual({ rest: 1 + 2 * FLOW_WORKFLOWS.length, restNotModified: 0, graphql: 4, graphqlCost: 4 });
    expect(log.graphqlQueries[1]).toContain("history(first: 100");
    expect(byDataset.corpus_view.payload).toEqual({
      repos: ["us", "uk", "bo", "ch"],
      pins: {
        us: { release: "us-rulespec-b" },
        uk: { release: "uk-rulespec-1" },
        bo: { release: "bo-rulespec-x", manifest: true },
        ch: { release: null },
        "us-al": { release: "us-al-rulespec-1" },
      },
      openPrs: { count: 47, draft: 20, oldestAt: "2026-07-16T19:13:12Z", url: "https://github.com/TheAxiomFoundation/axiom-corpus/pulls" },
      lastPublish: { conclusion: "success", at: "2026-10-25T16:19:51Z", url: "https://github.com/run/7" },
      errors: [],
    });
    expect(Object.keys(ingest.prs).sort()).toEqual(["900", "933"]);
    expect(pinOf(ingest, "rulespec-us", "us-rulespec-b")).toEqual({ repo: "rulespec-us", release: "us-rulespec-b", at: "2026-10-26T19:26:56Z", ref_url: "https://github.com/pr/1914" });
    // Its only PR went into a side branch: the commit's own time.
    expect(pinOf(ingest, "rulespec-us", "us-rulespec-a")?.at).toBe("2026-10-14T10:00:00Z");
    // The ingest stations read live repos' pin history only.
    expect(ingest.pins).toHaveLength(4);
    expect(byDataset.workflow_health.payload).toMatchObject({ workflows: expect.arrayContaining([expect.objectContaining({ repo: "axiom-encode", file: "signing-supervisor.yml", branch: "main" })]) });
    // The fields read are kept beside each ETag, not whole answers.
    const etags = (byDataset.workflow_health.state as { etags: Record<string, { value: unknown }> }).etags;
    expect(JSON.stringify(etags)).not.toContain("xxxxx");
    expect(byDataset.ingest_events.calls).toEqual(counts);
  });

  it("on the next pass reads only what changed: 304s, the newest commits, no lookups", async () => {
    const world = fakeWorld();
    const first = await pass(world);
    const second = await pass(world, first.byDataset);
    expect(second.counts).toEqual({ rest: first.counts.rest, restNotModified: first.counts.rest, graphql: 2, graphqlCost: 2 });
    expect(second.log.graphqlQueries[1]).toContain(`history(first: ${INCREMENTAL_PAGE}`);
    for (const dataset of ["corpus_view", "ingest_events", "workflow_health"]) {
      expect(second.byDataset[dataset].payload).toEqual(first.byDataset[dataset].payload);
    }
  });

  it("looks up only a new pin and a new PR, and carries the rest", async () => {
    const world = fakeWorld();
    const first = await pass(world);
    world.repos["rulespec-us"].history.unshift({
      oid: "e1".padEnd(40, "0"),
      committedDate: "2026-11-01T10:00:00Z",
      release: "us-rulespec-c",
      prs: [{ number: 1990, url: "https://github.com/pr/1990", mergedAt: "2026-11-01T12:00:00Z", baseRefName: "main" }],
    });
    world.publishRuns.unshift({ ...world.publishRuns[1], id: 9, html_url: "https://github.com/run/9", head_commit: { timestamp: "2026-11-01T09:00:00Z", message: "Merge pull request #950 from x/z" } });
    world.corpusPrs[950] = { number: 950, url: "https://github.com/pr/950", createdAt: "2026-11-01T08:00:00Z", mergedAt: "2026-11-01T09:00:00Z" };
    const next = await pass(world, first.byDataset, { now: FIXTURE_NOW + 3_600_000 });
    expect(next.counts.graphql).toBe(4);
    const lookups = next.log.graphqlQueries.slice(2).join("\n");
    expect(lookups.match(/object\(oid:/g)).toHaveLength(1);
    expect(lookups.match(/pullRequest\(number:/g)).toHaveLength(1);
    expect(pinOf(next.ingest, "rulespec-us", "us-rulespec-c")?.ref_url).toBe("https://github.com/pr/1990");
    expect(pinOf(next.ingest, "rulespec-us", "us-rulespec-b")).toEqual(pinOf(first.ingest, "rulespec-us", "us-rulespec-b"));
    expect(Object.keys(next.ingest.prs).sort()).toEqual(["900", "933", "950"]);
    expect(next.ingest.pins).toHaveLength(5);
  });

  it("reads a repo in full again when its last commit is gone or a day has passed", async () => {
    const world = fakeWorld();
    const first = await pass(world);
    // History rewritten: the commit seen last is not there.
    world.repos["rulespec-uk"].history = [{ oid: "f1".padEnd(40, "0"), committedDate: "2026-09-11T00:00:00Z", release: "uk-rulespec-1", prs: [] }];
    const rewritten = await pass(world, first.byDataset);
    expect(rewritten.log.graphqlQueries.some((q) => q.includes('name: "rulespec-uk"') && q.includes("history(first: 100"))).toBe(true);
    expect(pinOf(rewritten.ingest, "rulespec-uk", "uk-rulespec-1")?.ref_url).toBe(`https://github.com/TheAxiomFoundation/rulespec-uk/commit/${"f1".padEnd(40, "0")}`);

    const dayLater = await pass(world, rewritten.byDataset, { now: FIXTURE_NOW + FULL_READ_MS + 60_000 });
    expect(dayLater.log.graphqlQueries[1]).toContain("history(first: 100");
    // A known first pin with its PR keeps it; one landed at its commit is looked up again (GitHub may link a PR late).
    const lookups = dayLater.log.graphqlQueries.filter((q) => q.includes("object(oid:")).join("\n");
    expect(lookups).toContain("f1".padEnd(40, "0"));
    expect(lookups).not.toContain("c3".padEnd(40, "0"));
    expect(dayLater.ingest.pins).toEqual(rewritten.ingest.pins);
  });

  it("pages through a long history", async () => {
    const world = fakeWorld();
    world.repos["rulespec-us"].history.push(
      ...Array.from({ length: 150 }, (_, i) => ({
        oid: `aa${String(i).padStart(3, "0")}`.padEnd(40, "0"),
        committedDate: new Date(Date.parse("2026-09-01T00:00:00Z") - i * 86_400_000).toISOString(),
        release: i === 149 ? "us-rulespec-0" : null,
        prs: [],
      }))
    );
    const { ingest, log } = await pass(world);
    expect(log.graphqlQueries.filter((q) => q.includes("after:"))).toHaveLength(1);
    expect(pinOf(ingest, "rulespec-us", "us-rulespec-0")).toBeDefined();
  });

  it("names what it could not read and keeps what it read before", async () => {
    const world = fakeWorld();
    const first = await pass(world);
    const broken = await pass(world, first.byDataset, {
      now: FIXTURE_NOW + 3_600_000,
      fail: (url, body) => (url.includes("publish.yml") ? 500 : body.includes("search(") ? 502 : body.includes("history(") ? 502 : null),
    });
    expect(broken.byDataset.corpus_view.payload).toMatchObject({ openPrs: null, lastPublish: null, pins: {} });
    expect((broken.byDataset.corpus_view.payload as { repos: string[] }).repos).toHaveLength(27);
    const errors = broken.ingest.errors.join("; ");
    expect(errors).toContain("publish runs: GitHub returned 500");
    expect(errors).toContain("rulespec-us pins: GitHub GraphQL returned 502");
    // The pin records of the last pass are kept.
    expect(pinOf(broken.ingest, "rulespec-us", "us-rulespec-b")).toEqual(pinOf(first.ingest, "rulespec-us", "us-rulespec-b"));
    expect(broken.ingest.runs).toEqual([]);
  });

  it("keeps a repo's last state when its alias fails in a partial GraphQL answer", async () => {
    const world = fakeWorld();
    const first = await pass(world);
    world.failingAliases = ["rulespec-uk"];
    const partial = await pass(world, first.byDataset, { now: FIXTURE_NOW + 3_600_000 });
    expect(partial.ingest.errors).toEqual(["rulespec-uk pins: GitHub GraphQL: Timeout on validation of query"]);
    expect(pinOf(partial.ingest, "rulespec-uk", "uk-rulespec-1")).toEqual(pinOf(first.ingest, "rulespec-uk", "uk-rulespec-1"));
    expect((partial.byDataset.ingest_events.state as { repos: Record<string, unknown> }).repos["rulespec-uk"]).toEqual(
      (first.byDataset.ingest_events.state as { repos: Record<string, unknown> }).repos["rulespec-uk"]
    );
    expect(pinOf(partial.ingest, "rulespec-us", "us-rulespec-b")).toBeDefined();
  });

  it("treats a release jurisdiction with no repo as unpinned, and keeps an archived repo's failure out of the ingest errors", async () => {
    const world = fakeWorld();
    // "zz" has a release but no repo: GitHub answers NOT_FOUND for it.
    const first = await pass(world, {}, { releaseJurisdictions: ["us", "uk", "us-al", "zz"] });
    expect(first.ingest.errors).toEqual([]);
    expect((first.byDataset.corpus_view.payload as { errors: string[]; pins: Record<string, unknown> })).toMatchObject({ errors: [] });
    expect((first.byDataset.corpus_view.payload as { pins: Record<string, unknown> }).pins.zz).toBeUndefined();
    world.failingAliases = ["rulespec-us-al"];
    const next = await pass(world, first.byDataset, { now: FIXTURE_NOW + 3_600_000 });
    expect(next.ingest.errors).toEqual([]);
    expect((next.byDataset.corpus_view.payload as { errors: string[] }).errors).toEqual([
      "rulespec-us-al pins: GitHub GraphQL: Timeout on validation of query",
    ]);
  });

  it("keeps a repo's last state when the PR lookup fails, so the next pass reads it again", async () => {
    const world = fakeWorld();
    const broken = await pass(world, {}, { fail: (_url, body) => (body.includes("associatedPullRequests") || body.includes("pullRequest(number") ? 502 : null) });
    expect(broken.ingest.pins).toEqual([]);
    expect(broken.ingest.errors.join("; ")).toContain("rulespec-us pins: GitHub GraphQL returned 502");
    expect(broken.ingest.errors.join("; ")).toContain("axiom-corpus PRs: GitHub GraphQL returned 502");
    expect((broken.byDataset.corpus_view.payload as { errors: string[] }).errors.join("; ")).toContain("release manifests:");
    expect(broken.byDataset.ingest_events.state).toMatchObject({ repos: {} });
    const healed = await pass(world, broken.byDataset);
    expect(healed.ingest.pins).toHaveLength(4);
  });

  it("leaves a workflow unknown when no reader can read its repo", async () => {
    const { byDataset } = await pass(fakeWorld(), {}, { apiReader: false });
    const workflows = (byDataset.workflow_health.payload as { workflows: Array<{ repo: string; read: unknown }> }).workflows;
    expect(workflows.filter((w) => w.repo === "axiom-api").every((w) => w.read === null)).toBe(true);
    expect(workflows.filter((w) => w.repo !== "axiom-api").every((w) => w.read !== null)).toBe(true);
  });

  it("reads the last publish once more when the runs read shows none", async () => {
    const world = fakeWorld();
    world.publishRuns = world.publishRuns.filter((r) => r.conclusion === "cancelled");
    const { byDataset, log } = await pass(world);
    expect(log.github.filter((url) => url.endsWith("per_page=10"))).toHaveLength(1);
    expect(byDataset.corpus_view.payload).toMatchObject({ lastPublish: null });
  });
});

describe("createGitHubReader", () => {
  const ok = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", ...headers } });

  it("retries a server error or a rate limit, then gives up", async () => {
    const sleep = vi.fn(async () => {});
    const answers = [new Response("", { status: 502 }), new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "retry-after": "1" } }), ok({ a: 1 })];
    const fetch = vi.fn(async () => answers.shift()!) as unknown as typeof globalThis.fetch;
    const reader = createGitHubReader({ token: "t", fetch, counts: emptyCounts(), sleep });
    expect(await reader.rest("https://api.github.com/x")).toEqual({ a: 1 });
    expect(sleep).toHaveBeenNthCalledWith(1, 2000);
    expect(sleep).toHaveBeenNthCalledWith(2, 1000);

    const always = vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof globalThis.fetch;
    const failing = createGitHubReader({ token: "t", fetch: always, counts: emptyCounts(), sleep, attempts: 2 });
    await expect(failing.rest("https://api.github.com/y?q=1")).rejects.toThrow("GitHub returned 503 for https://api.github.com/y");
  });

  it("does not retry a refusal, needs a token, and reports a GraphQL error", async () => {
    const counts = emptyCounts();
    const forbidden = vi.fn(async () => new Response("", { status: 403 })) as unknown as typeof globalThis.fetch;
    await expect(createGitHubReader({ token: "t", fetch: forbidden, counts }).rest("https://api.github.com/z")).rejects.toThrow("403");
    expect(forbidden).toHaveBeenCalledTimes(1);
    await expect(createGitHubReader({ token: null, fetch: forbidden, counts }).rest("https://api.github.com/z")).rejects.toThrow("no token");
    const errors = vi.fn(async () => ok({ errors: [{ message: "Something went wrong" }] })) as unknown as typeof globalThis.fetch;
    await expect(createGitHubReader({ token: "t", fetch: errors, counts }).graphql("query { x }")).rejects.toThrow("GitHub GraphQL: Something went wrong");
    const empty = vi.fn(async () => ok({})) as unknown as typeof globalThis.fetch;
    await expect(createGitHubReader({ token: "t", fetch: empty, counts }).graphql("query { x }")).rejects.toThrow("GitHub GraphQL: no data");
    const down = vi.fn(async () => new Response("", { status: 401 })) as unknown as typeof globalThis.fetch;
    await expect(createGitHubReader({ token: "t", fetch: down, counts }).graphql("query { x }")).rejects.toThrow("GitHub GraphQL returned 401");
  });

  it("keeps the ETags of the URLs read this pass only, and holds four requests at a time", async () => {
    let active = 0;
    let peak = 0;
    const fetch = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return ok({ v: 1 }, { etag: '"e"' });
    }) as unknown as typeof globalThis.fetch;
    const reader = createGitHubReader({ token: "t", fetch, counts: emptyCounts(), etags: { "https://api.github.com/old": { etag: '"o"', value: 1 } } });
    await Promise.all(Array.from({ length: 10 }, (_, i) => reader.rest(`https://api.github.com/n${i}`)));
    expect(peak).toBe(4);
    expect(Object.keys(reader.usedEtags())).toHaveLength(10);
    expect(reader.usedEtags()["https://api.github.com/old"]).toBeUndefined();
  });
});

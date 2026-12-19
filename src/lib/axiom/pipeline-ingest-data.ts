/**
 * Reads what the ingest stations of the encoding line are derived from (see
 * pipeline-ingest.ts): the signed releases and their activations from the
 * corpus tables, axiom-corpus's publish runs and PRs, and every rulespec
 * repo's pin history, from GitHub.
 *
 * The GitHub reads are cached with the result (INGEST_REVALIDATE_SECONDS),
 * like the Program coverage tab's corpus panel. The PRs and pin history come
 * from GitHub's GraphQL API, which needs a credential (the site's GitHub App,
 * or AXIOM_GITHUB_TOKEN when no App is configured; see src/lib/github); without
 * one, Corpus ingest has no times and Release pin is not measured.
 *
 * With AXIOM_OPS_GITHUB_SNAPSHOT=1 the GitHub inputs come from the
 * collector's snapshot row (ops-github-snapshot.ts) instead: the ingest
 * events then cost no GitHub call.
 */

import { unstable_cache } from "next/cache";
import { githubGraphql, githubJson, hasGitHubCredential } from "@/lib/github/client";
import { getSupabaseRestConfig, readSupabaseRows, type SupabaseRestConfig } from "@/lib/corpus-status";
import { getCorpusView, readRulespecRepos } from "./corpus-releases";
import { opsGithubSnapshotOn, readOpsGithubSnapshot, type SnapshotReader } from "./ops-github-snapshot-data";
import type { PipelineEvent } from "./pipeline-events";
import {
  commitPrNumber,
  firstPinCommits,
  ingestEvents,
  pinRecord,
  publishRunFromApi,
  type CommitPr,
  type CorpusPr,
  type IngestInputs,
  type PinHistoryNode,
  type PinRecord,
  type PublishRun,
  type PublishRunApi,
} from "./pipeline-ingest";

const ORG = "TheAxiomFoundation";
const INGEST_REVALIDATE_SECONDS = 900;
const ROW_PAGE = 1000;
const MAX_ROW_PAGES = 20;
/** Publish runs read back this far: past the 90-day window, for releases signed just before it. */
const RUN_HISTORY_DAYS = 120;
const MAX_RUN_PAGES = 6;
/** Toolchain commits per repo, 100 a page. */
const MAX_PIN_PAGES = 10;
/** PRs or commits per GraphQL query. */
const LOOKUP_BATCH = 60;
const REQUEST_TIMEOUT_MS = 15_000;
/** The page waits this long for a cold read, then shows the ingest stations as not measured. */
const READ_BUDGET_MS = 25_000;
/** After a failed read, the ingest stations show as not measured this long without reading again. */
export const INGEST_FAILURE_HOLD_MS = 5 * 60 * 1000;
const TOOLCHAIN = ".axiom/toolchain.toml";

export interface IngestResult {
  events: PipelineEvent[];
  /** Ingest stations with no measure, and why. */
  unmeasured: Record<string, string>;
  error: string | null;
}

async function githubJsonRead<T>(url: string): Promise<T> {
  return githubJson<T>(url, { timeoutMs: REQUEST_TIMEOUT_MS });
}

function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  return githubGraphql<T>(query, variables, { timeoutMs: REQUEST_TIMEOUT_MS });
}

async function readAll<T>(config: SupabaseRestConfig, table: string, query: Record<string, string>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_ROW_PAGES; page++) {
    const chunk = await readSupabaseRows<T>(config, "corpus", table, { ...query, limit: String(ROW_PAGE), offset: String(page * ROW_PAGE) }, { fresh: true, timeoutMs: REQUEST_TIMEOUT_MS });
    rows.push(...chunk);
    if (chunk.length < ROW_PAGE) return rows;
  }
  throw new Error(`corpus.${table} has more than ${MAX_ROW_PAGES * ROW_PAGE} rows`);
}

/** axiom-corpus's finished publish runs since `since` (YYYY-MM-DD): the first page, then the rest at once. */
export async function readPublishRuns(since: string): Promise<PublishRun[]> {
  const page = (n: number) =>
    githubJsonRead<{ total_count: number; workflow_runs: PublishRunApi[] }>(
      `https://api.github.com/repos/${ORG}/axiom-corpus/actions/workflows/publish.yml/runs?status=completed&exclude_pull_requests=true&per_page=100&page=${n}&created=${encodeURIComponent(`>=${since}`)}`
    );
  const first = await page(1);
  const pages = Math.min(MAX_RUN_PAGES, Math.ceil(first.total_count / 100));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 2)));
  return [first, ...rest].flatMap((body) => body.workflow_runs.map(publishRunFromApi));
}

/** axiom-corpus PRs by number. */
export async function readCorpusPrs(numbers: number[]): Promise<Record<number, CorpusPr>> {
  const out: Record<number, CorpusPr> = {};
  const unique = [...new Set(numbers)].filter((n) => Number.isInteger(n) && n > 0);
  for (let i = 0; i < unique.length; i += LOOKUP_BATCH) {
    const batch = unique.slice(i, i + LOOKUP_BATCH);
    const fields = batch.map((n) => `p${n}: pullRequest(number: ${n}) { number url createdAt mergedAt }`).join("\n");
    const data = await graphql<{ repository: Record<string, CorpusPr | null> }>(
      `query { repository(owner: "${ORG}", name: "axiom-corpus") { ${fields} } }`,
      {}
    );
    for (const pr of Object.values(data.repository)) if (pr) out[pr.number] = pr;
  }
  return out;
}

const HISTORY_QUERY = `query($name: String!, $after: String) {
  repository(owner: "${ORG}", name: $name) {
    defaultBranchRef { name target { ... on Commit {
      history(first: 100, path: "${TOOLCHAIN}", after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { oid committedDate file(path: "${TOOLCHAIN}") { object { ... on Blob { text } } } }
      }
    } } }
  }
}`;

/**
 * When a repo's default branch first pinned each release: the earliest
 * commit there whose toolchain file names it, landed by its PR's merge (or,
 * pushed directly, at its own time).
 */
export async function readRepoPins(repo: string): Promise<PinRecord[]> {
  const nodes: PinHistoryNode[] = [];
  let branch = "main";
  let after: string | null = null;
  for (let page = 0; page < MAX_PIN_PAGES; page++) {
    const data: {
      repository: {
        defaultBranchRef: { name: string; target: { history?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: PinHistoryNode[] } } } | null;
      } | null;
    } = await graphql(HISTORY_QUERY, { name: repo, after });
    const ref = data.repository?.defaultBranchRef;
    const history = ref?.target.history;
    if (!ref || !history) break;
    branch = ref.name;
    nodes.push(...history.nodes);
    if (!history.pageInfo.hasNextPage) break;
    after = history.pageInfo.endCursor;
  }
  const first = firstPinCommits(nodes);
  if (!first.size) return [];
  const entries = [...first.entries()];
  const prs = new Map<string, CommitPr[]>();
  for (let i = 0; i < entries.length; i += LOOKUP_BATCH) {
    const batch = entries.slice(i, i + LOOKUP_BATCH);
    const fields = batch
      .map(([, node], j) => `c${i + j}: object(oid: "${node.oid}") { ... on Commit { oid associatedPullRequests(first: 3) { nodes { number url mergedAt baseRefName } } } }`)
      .join("\n");
    const data = await graphql<{ repository: Record<string, { oid: string; associatedPullRequests: { nodes: CommitPr[] } } | null> }>(
      `query { repository(owner: "${ORG}", name: "${repo}") { ${fields} } }`,
      {}
    );
    for (const commit of Object.values(data.repository)) if (commit) prs.set(commit.oid, commit.associatedPullRequests.nodes);
  }
  return entries.map(([release, node]) => pinRecord(repo, branch, release, node, prs.get(node.oid) ?? []));
}

/** Runs `fn` over `items`, `limit` at a time. */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The ingest events and what could not be measured. Throws when the release
 * tables cannot be read, so a failure is not cached; a GitHub part that fails
 * leaves its stations unmeasured or untimed.
 */
export async function readIngest(now = Date.now()): Promise<IngestResult> {
  const config = getSupabaseRestConfig();
  if (!config) throw new Error("Supabase is not configured");
  const credential = hasGitHubCredential();
  const since = new Date(now - RUN_HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);
  const unmeasured: Record<string, string> = {};
  const errors: string[] = [];

  const [{ releases, activations }, runs, view, repos] = await Promise.all([
    readIngestTables(config),
    readPublishRuns(since).catch((error) => {
      errors.push(`publish runs: ${message(error)}`);
      return [] as PublishRun[];
    }),
    getCorpusView(),
    credential ? readRulespecRepos() : Promise.resolve([] as string[]),
  ]);

  let prs: Record<number, CorpusPr> = {};
  let pins: PinRecord[] = [];
  if (credential) {
    const numbers = runs.map((r) => commitPrNumber(r.commitMessage)).filter((n): n is number => n != null);
    const [prResult, pinResult] = await Promise.all([
      readCorpusPrs(numbers).catch((error) => {
        errors.push(`axiom-corpus PRs: ${message(error)}`);
        return {} as Record<number, CorpusPr>;
      }),
      pool(repos, 8, (j) =>
        readRepoPins(`rulespec-${j}`).catch((error) => {
          errors.push(`rulespec-${j} pins: ${message(error)}`);
          return [] as PinRecord[];
        })
      ),
    ]);
    prs = prResult;
    pins = pinResult.flat();
    if (!pins.length) unmeasured.release_pin = "pin history not readable";
  } else {
    unmeasured.release_pin = "needs a GitHub token to read the pin history";
  }

  const inputs: IngestInputs = { releases, runs, prs, activations, pins, toActivate: toActivate(view) };
  return { events: ingestEvents(inputs), unmeasured, error: errors.length ? errors.join("; ") : null };
}

/** The release tables the ingest stations read; throws when they cannot be read. */
async function readIngestTables(config: SupabaseRestConfig): Promise<Pick<IngestInputs, "releases" | "activations">> {
  const [releases, activations] = await Promise.all([
    readAll<{ release_name: string; created_at: string }>(config, "release_objects", { select: "release_name,created_at", order: "created_at.asc" }),
    readAll<{ release_name: string; activated_at: string }>(config, "scope_activation_history", { select: "release_name,activated_at", order: "id.asc" }),
  ]);
  return { releases: releases.map((r) => ({ name: r.release_name, signedAt: r.created_at })), activations };
}

const toActivate = (view: Awaited<ReturnType<typeof getCorpusView>>): IngestInputs["toActivate"] =>
  (view?.jurisdictions ?? []).flatMap((j) => (j.next ? [{ jurisdiction: j.jurisdiction, release: j.next.release }] : []));

/**
 * The ingest events with their GitHub inputs from the collector's snapshot:
 * no GitHub call. Throws when the release tables cannot be read. An old or
 * missing snapshot says so in `error`.
 */
export async function readIngestFromSnapshot(snapshot: SnapshotReader = readOpsGithubSnapshot): Promise<IngestResult> {
  const config = getSupabaseRestConfig();
  if (!config) throw new Error("Supabase is not configured");
  const [{ releases, activations }, view, read] = await Promise.all([readIngestTables(config), getCorpusView(), snapshot("ingest_events")]);
  const github = read.payload;
  const unmeasured: Record<string, string> = {};
  if (!github) unmeasured.release_pin = "no GitHub snapshot to read";
  else if (!github.pins?.length) unmeasured.release_pin = "pin history not readable";
  const errors = [...(read.note ? [read.note] : []), ...(github?.errors ?? [])];
  const inputs: IngestInputs = {
    releases,
    runs: github?.runs ?? [],
    prs: github?.prs ?? {},
    activations,
    pins: github?.pins ?? [],
    toActivate: toActivate(view),
  };
  return { events: ingestEvents(inputs), unmeasured, error: errors.length ? errors.join("; ") : null };
}

const cachedIngest = unstable_cache(() => readIngest(), ["ops-pipeline-ingest-v1"], { revalidate: INGEST_REVALIDATE_SECONDS });
const cachedSnapshotIngest = unstable_cache(() => readIngestFromSnapshot(), ["ops-pipeline-ingest-snapshot-v1"], {
  revalidate: INGEST_REVALIDATE_SECONDS,
});

/** The read in flight: views that come while a slow read runs wait for it instead of starting another. */
let inflight: Promise<IngestResult> | null = null;
let failedUntil = 0;
let lastFailure = "";

/** Tests: forget the read in flight and a failed read. */
export function resetIngestRead(): void {
  inflight = null;
  failedUntil = 0;
  lastFailure = "";
}

function sharedIngestRead(): Promise<IngestResult> {
  if (!inflight) {
    const read = opsGithubSnapshotOn() ? cachedSnapshotIngest : cachedIngest;
    const started = read()
      .catch((error: unknown) => {
        failedUntil = Date.now() + INGEST_FAILURE_HOLD_MS;
        lastFailure = message(error);
        throw error;
      })
      .finally(() => {
        if (inflight === started) inflight = null;
      });
    inflight = started;
  }
  return inflight;
}

/**
 * The ingest events, cached; every ingest station unmeasured when they
 * cannot be read in time. A read that outlasts the budget keeps running and
 * later views share it; a failed read is held for INGEST_FAILURE_HOLD_MS.
 */
export async function getIngestEvents(budgetMs = READ_BUDGET_MS): Promise<IngestResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (Date.now() < failedUntil) throw new Error(lastFailure);
    return await Promise.race([
      sharedIngestRead(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${Math.round(budgetMs / 1000)}s`)), budgetMs);
      }),
    ]);
  } catch (error) {
    const why = "release data not readable";
    return {
      events: [],
      unmeasured: { corpus_ingest: why, release_publish: why, release_activate: why, release_pin: why },
      error: `corpus releases: ${message(error)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The log plus the ingest events, unless the log already carries release
 * events (a writer put them in encodings.pipeline_events).
 */
export function withIngest(events: PipelineEvent[], ingest: PipelineEvent[]): PipelineEvent[] {
  return events.some((e) => e.source === "corpus_release") ? events : [...events, ...ingest];
}

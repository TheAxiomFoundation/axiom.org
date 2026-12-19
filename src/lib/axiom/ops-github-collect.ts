/**
 * Collects the GitHub part of the three /ops data sets (ops-github-snapshot.ts)
 * in one pass, as cheaply as GitHub allows:
 *
 * - **GraphQL, batched.** Repo discovery and axiom-corpus's open PRs are one
 *   query; the current pin and the toolchain history of ten rulespec repos
 *   are one query (aliases), where the site read each pin from raw GitHub
 *   and each repo's history in its own queries.
 * - **Incremental pin history.** Each repo's state keeps the newest
 *   toolchain commit seen and when each release was first pinned; a pass
 *   reads only the commits above that one (the first INCREMENTAL_PAGE), and
 *   looks up PRs only for a release pinned for the first time. A repo is
 *   read in full once a day (FULL_READ_MS), when its default branch changes,
 *   or when the commit seen last is no longer in its history.
 * - **Incremental lookups.** axiom-corpus PRs already known are carried.
 * - **Conditional REST.** Every REST answer's ETag is kept with the fields
 *   read, so an unchanged answer is a 304, which GitHub does not count.
 *
 * Every request is counted (`CallCounts`); the pass writes the counts with
 * its rows and the script logs them. Pure: the GitHub reader is injected.
 */

import {
  OPS_GITHUB_SNAPSHOT_SCHEMA,
  type CorpusGithubPayload,
  type IngestGithubPayload,
  type OpsGithubDataset,
  type OpsGithubSnapshotRow,
  type WorkflowHealthPayload,
} from "./ops-github-snapshot";
import type { CorpusView, EncoderPin } from "./corpus-releases";
import {
  commitPrNumber,
  firstPinCommits,
  parsePin,
  pinRecord,
  publishRunFromApi,
  type CommitPr,
  type CorpusPr,
  type PinHistoryNode,
  type PinRecord,
  type PublishRun,
  type PublishRunApi,
} from "./pipeline-ingest";
import { KNOWN_RULESPEC_JURISDICTIONS, rulespecJurisdictions } from "./rulespec-repos";
import { FLOW_WORKFLOWS, projectWorkflowApi, readWorkflow, type WorkflowRead, type WorkflowSpec } from "./workflow-health";

const ORG = "TheAxiomFoundation";
const CORPUS = "axiom-corpus";
const TOOLCHAIN = ".axiom/toolchain.toml";
const API = "https://api.github.com";
const GRAPHQL_URL = `${API}/graphql`;
/** Publish runs read back this far (pipeline-ingest-data.ts). */
const RUN_HISTORY_DAYS = 120;
const MAX_RUN_PAGES = 6;
/** Repos per history query. */
const REPOS_PER_QUERY = 10;
/** Toolchain commits read per repo in a full read, a page at a time. */
const FULL_PAGE = 100;
const MAX_PIN_PAGES = 10;
/** Toolchain commits read per repo in an incremental pass. */
export const INCREMENTAL_PAGE = 20;
/** A repo's history is read in full at least this often. */
export const FULL_READ_MS = 24 * 60 * 60 * 1000;
/** Lookups (PRs, commits, manifests) per GraphQL query. */
const LOOKUP_BATCH = 60;
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const OID_RE = /^[0-9a-f]{40}$/;

/* ── The GitHub reader ── */

export interface CallCounts {
  /** REST requests sent, 304s included. */
  rest: number;
  /** REST requests answered 304 (not counted by GitHub). */
  restNotModified: number;
  graphql: number;
  /** GraphQL points, as GitHub reports each query's cost. */
  graphqlCost: number;
}

export const emptyCounts = (): CallCounts => ({ rest: 0, restNotModified: 0, graphql: 0, graphqlCost: 0 });

/** A stored REST answer: its ETag and the fields kept from it. */
export interface EtagEntry {
  etag: string;
  value: unknown;
}
export type EtagStore = Record<string, EtagEntry>;

export interface GraphqlError {
  message: string;
  type?: string;
  path?: Array<string | number>;
}

export interface GitHubReader {
  /** GET a REST URL; `project` keeps the fields read (stored with the ETag). */
  rest<T>(url: string, project?: (body: unknown) => unknown): Promise<T>;
  /** One GraphQL query; throws when the answer has no data. */
  graphql<T>(query: string): Promise<T>;
  /** The same, with the errors of a partial answer (an alias that failed comes back null). */
  graphqlFull<T>(query: string): Promise<{ data: T; errors: GraphqlError[] }>;
  /** The ETags of the URLs read in this pass. */
  usedEtags(): EtagStore;
}

interface Slots {
  active: number;
  waiting: Array<() => void>;
}

export const newSlots = (): Slots => ({ active: 0, waiting: [] });

async function withSlot<T>(slots: Slots, limit: number, run: () => Promise<T>): Promise<T> {
  if (slots.active >= limit) await new Promise<void>((resolve) => slots.waiting.push(resolve));
  else slots.active += 1;
  try {
    return await run();
  } finally {
    const next = slots.waiting.shift();
    if (next) next();
    else slots.active -= 1;
  }
}

export interface ReaderOptions {
  /** Null: the reader refuses every call (a repo the pass has no token for). */
  token: string | null;
  /** Answers of the previous pass. */
  etags?: EtagStore;
  counts: CallCounts;
  /** Shared by every reader of the pass. */
  slots?: Slots;
  maxConcurrent?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
  timeoutMs?: number;
}

/** A REST/GraphQL reader with ETags, a concurrency limit, retries on 5xx/429/rate-limit 403, and counting. */
export function createGitHubReader(options: ReaderOptions): GitHubReader {
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const previous = options.etags ?? {};
  const used: EtagStore = {};
  const slots = options.slots ?? newSlots();
  const limit = options.maxConcurrent ?? 4;
  const attempts = options.attempts ?? 4;
  const counts = options.counts;

  async function send(url: string, init: RequestInit): Promise<Response> {
    if (!options.token) throw new Error(`no token to read ${url.replace(/\?.*/, "")}`);
    for (let attempt = 1; ; attempt++) {
      const response = await withSlot(slots, limit, () =>
        doFetch(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${options.token}` },
          signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        })
      );
      const limited = response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
      if ((response.status >= 500 || limited) && attempt < attempts) {
        const wait = Number(response.headers.get("retry-after") ?? 0) * 1000 || 2000 * attempt;
        await sleep(wait);
        continue;
      }
      return response;
    }
  }

  async function graphqlFull<T>(query: string): Promise<{ data: T; errors: GraphqlError[] }> {
    counts.graphql += 1;
    const response = await send(GRAPHQL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    if (!response.ok) throw new Error(`GitHub GraphQL returned ${response.status}`);
    const body = (await response.json()) as { data?: T & { rateLimit?: { cost?: number } }; errors?: GraphqlError[] };
    counts.graphqlCost += body.data?.rateLimit?.cost ?? 0;
    if (!body.data) throw new Error(`GitHub GraphQL: ${body.errors?.[0]?.message ?? "no data"}`);
    return { data: body.data, errors: body.errors ?? [] };
  }

  return {
    async rest<T>(url: string, project: (body: unknown) => unknown = (body) => body): Promise<T> {
      const stored = previous[url] ?? used[url];
      counts.rest += 1;
      const response = await send(url, {
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(stored ? { "If-None-Match": stored.etag } : {}),
        },
      });
      if (response.status === 304 && stored) {
        counts.restNotModified += 1;
        used[url] = stored;
        return stored.value as T;
      }
      if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${url.replace(/\?.*/, "")}`);
      const value = project(await response.json());
      const etag = response.headers.get("etag");
      if (etag) used[url] = { etag, value };
      return value as T;
    },

    async graphql<T>(query: string): Promise<T> {
      return (await graphqlFull<T>(query)).data;
    },

    graphqlFull,

    usedEtags: () => ({ ...used }),
  };
}

/** A GraphQL document with its cost reported. */
const gql = (body: string) => `query { rateLimit { cost } ${body} }`;
const str = (value: string) => JSON.stringify(value);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/* ── Corpus panel: repos and axiom-corpus's open PRs ── */

interface DiscoveryData {
  repos: { nodes: Array<{ name?: string; isArchived?: boolean } | null> } | null;
  corpus: { open: { totalCount: number; nodes: Array<{ createdAt: string }> } } | null;
  drafts: { issueCount: number } | null;
}

export const DISCOVERY_QUERY = gql(`
  repos: search(query: ${str(`org:${ORG} rulespec- in:name archived:false`)}, type: REPOSITORY, first: 100) {
    nodes { ... on Repository { name isArchived } }
  }
  corpus: repository(owner: "${ORG}", name: "${CORPUS}") {
    open: pullRequests(states: OPEN, first: 1, orderBy: { field: CREATED_AT, direction: ASC }) { totalCount nodes { createdAt } }
  }
  drafts: search(query: ${str(`repo:${ORG}/${CORPUS} is:pr is:open draft:true`)}, type: ISSUE, first: 1) { issueCount }
`);

async function discover(reader: GitHubReader, errors: string[]): Promise<{ repos: string[]; openPrs: CorpusView["openPrs"] }> {
  let data: DiscoveryData;
  try {
    data = await reader.graphql<DiscoveryData>(DISCOVERY_QUERY);
  } catch (error) {
    errors.push(`discovery: ${message(error)}`);
    return { repos: KNOWN_RULESPEC_JURISDICTIONS, openPrs: null };
  }
  const repos = rulespecJurisdictions(
    (data.repos?.nodes ?? []).flatMap((node) => (node?.name ? [{ name: node.name, archived: node.isArchived ?? false }] : []))
  );
  const open = data.corpus?.open;
  return {
    repos,
    openPrs: open
      ? {
          count: open.totalCount,
          draft: data.drafts?.issueCount ?? null,
          oldestAt: open.nodes[0]?.createdAt ?? null,
          url: `https://github.com/${ORG}/${CORPUS}/pulls`,
        }
      : null,
  };
}

/* ── Publish runs (REST, conditional) ── */

/** The publish run fields kept beside an ETag. */
function projectRuns(body: unknown): { total_count: number; workflow_runs: PublishRunApi[] } {
  const value = (body ?? {}) as { total_count?: number; workflow_runs?: PublishRunApi[] };
  return {
    total_count: value.total_count ?? 0,
    workflow_runs: (value.workflow_runs ?? []).map((r) => ({
      id: r.id,
      html_url: r.html_url,
      head_sha: r.head_sha,
      created_at: r.created_at,
      updated_at: r.updated_at,
      conclusion: r.conclusion,
      status: r.status,
      head_commit: r.head_commit
        ? { timestamp: r.head_commit.timestamp, message: r.head_commit.message?.split("\n")[0] }
        : null,
    })),
  };
}

/** axiom-corpus's finished publish runs since `since`, as pipeline-ingest-data.ts reads them. */
export async function collectPublishRuns(reader: GitHubReader, since: string): Promise<PublishRun[]> {
  const page = (n: number) =>
    reader.rest<ReturnType<typeof projectRuns>>(
      `${API}/repos/${ORG}/${CORPUS}/actions/workflows/publish.yml/runs?status=completed&exclude_pull_requests=true&per_page=100&page=${n}&created=${encodeURIComponent(`>=${since}`)}`,
      projectRuns
    );
  const first = await page(1);
  const pages = Math.min(MAX_RUN_PAGES, Math.ceil(first.total_count / 100));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 2)));
  return [first, ...rest].flatMap((body) => body.workflow_runs.map(publishRunFromApi));
}

/**
 * The newest publish run that finished either way, as corpus-releases.ts
 * reads it (the ten newest finished runs): from the runs already read, else
 * one more read.
 */
export async function lastPublish(reader: GitHubReader, runs: PublishRun[] | null): Promise<CorpusView["lastPublish"]> {
  const pick = (list: Array<{ conclusion: string | null; createdAt: string; url: string }>) => {
    const run = list.slice(0, 10).find((r) => r.conclusion === "success" || r.conclusion === "failure");
    return run ? { conclusion: run.conclusion!, at: run.createdAt, url: run.url } : null;
  };
  if (runs && (runs.length >= 10 || pick(runs))) return pick(runs);
  try {
    const body = await reader.rest<ReturnType<typeof projectRuns>>(
      `${API}/repos/${ORG}/${CORPUS}/actions/workflows/publish.yml/runs?status=completed&per_page=10`,
      projectRuns
    );
    return pick(body.workflow_runs.map(publishRunFromApi));
  } catch {
    return null;
  }
}

/* ── Pins and pin history (GraphQL, batched, incremental) ── */

/** When a repo first pinned a release, with the commit it was read from. */
export interface FirstPin {
  oid: string;
  committedDate: string;
  at: string;
  ref_url: string | null;
}

/** What the collector remembers of a repo's toolchain history between passes. */
export interface RepoPinState {
  branch: string;
  /** The newest toolchain commit seen. */
  head: string | null;
  /** When the history was last read in full. */
  fullAt: string;
  firsts: Record<string, FirstPin>;
}

interface HistoryPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: PinHistoryNode[];
}

interface RepoPinData {
  pin: { text?: string | null } | null;
  defaultBranchRef: { name: string; target: { history?: HistoryPage } } | null;
}

const historyField = (first: number, after: string | null) =>
  `history(first: ${first}, path: "${TOOLCHAIN}"${after ? `, after: ${str(after)}` : ""}) {
          pageInfo { hasNextPage endCursor }
          nodes { oid committedDate file(path: "${TOOLCHAIN}") { object { ... on Blob { text } } } }
        }`;

/** One query: the current pin (raw main, as the site read it) and the first history page of up to ten repos. */
export function pinsQuery(repos: Array<{ repo: string; first: number }>): string {
  return gql(
    repos
      .map(
        ({ repo, first }, i) => `r${i}: repository(owner: "${ORG}", name: ${str(repo)}) {
    pin: object(expression: "main:${TOOLCHAIN}") { ... on Blob { text } }
    defaultBranchRef { name target { ... on Commit { ${historyField(first, null)} } } }
  }`
      )
      .join("\n")
  );
}

/** One history page of a repo's default branch: the first (`after` null) or the one after a cursor. */
async function moreHistory(reader: GitHubReader, repo: string, after: string | null): Promise<HistoryPage | null> {
  const data = await reader.graphql<{ repository: { defaultBranchRef: { target: { history?: HistoryPage } } | null } | null }>(
    gql(`repository(owner: "${ORG}", name: ${str(repo)}) { defaultBranchRef { target { ... on Commit { ${historyField(FULL_PAGE, after)} } } } }`)
  );
  return data.repository?.defaultBranchRef?.target.history ?? null;
}

/** Every history page after `page`, up to MAX_PIN_PAGES in all. */
async function allHistory(reader: GitHubReader, repo: string, page: HistoryPage): Promise<PinHistoryNode[]> {
  const nodes = [...page.nodes];
  let info = page.pageInfo;
  for (let n = 1; n < MAX_PIN_PAGES && info.hasNextPage && info.endCursor; n++) {
    const next = await moreHistory(reader, repo, info.endCursor);
    if (!next) break;
    nodes.push(...next.nodes);
    info = next.pageInfo;
  }
  return nodes;
}

interface CommitLookup {
  repo: string;
  oid: string;
}

/** The PRs of each commit, by oid; ten repos or LOOKUP_BATCH commits to a query. */
export async function lookupCommitPrs(reader: GitHubReader, commits: CommitLookup[]): Promise<Map<string, CommitPr[]>> {
  const out = new Map<string, CommitPr[]>();
  const valid = commits.filter((c) => NAME_RE.test(c.repo) && OID_RE.test(c.oid));
  for (let i = 0; i < valid.length; i += LOOKUP_BATCH) {
    const batch = valid.slice(i, i + LOOKUP_BATCH);
    const byRepo = new Map<string, string[]>();
    for (const c of batch) byRepo.set(c.repo, [...(byRepo.get(c.repo) ?? []), c.oid]);
    const fields = [...byRepo.entries()].map(
      ([repo, oids], r) =>
        `r${r}: repository(owner: "${ORG}", name: ${str(repo)}) { ${oids
          .map((oid, j) => `c${j}: object(oid: "${oid}") { ... on Commit { oid associatedPullRequests(first: 3) { nodes { number url mergedAt baseRefName } } } }`)
          .join(" ")} }`
    );
    const data = await reader.graphql<Record<string, Record<string, { oid: string; associatedPullRequests: { nodes: CommitPr[] } } | null> | null>>(
      gql(fields.join("\n"))
    );
    for (const [key, repo] of Object.entries(data)) {
      if (key === "rateLimit" || !repo) continue;
      for (const commit of Object.values(repo)) if (commit?.oid) out.set(commit.oid, commit.associatedPullRequests.nodes);
    }
  }
  return out;
}

export interface PinsResult {
  /** Current pins by jurisdiction. */
  pins: Record<string, EncoderPin>;
  records: PinRecord[];
  state: Record<string, RepoPinState>;
}

/**
 * Each repo's current pin and first pins, reading only what changed since
 * `previous`. A repo whose read fails keeps its previous state and records,
 * with an error named as the site names it ("rulespec-us pins: ...").
 */
export async function collectPins(
  reader: GitHubReader,
  jurisdictions: string[],
  previous: Record<string, RepoPinState>,
  now: number,
  errors: string[]
): Promise<PinsResult> {
  const pins: Record<string, EncoderPin> = {};
  const state: Record<string, RepoPinState> = {};
  const repos = jurisdictions.filter((j) => NAME_RE.test(j)).map((j) => ({ jurisdiction: j, repo: `rulespec-${j}` }));
  const isFull = (repo: string) => {
    const prev = previous[repo];
    return !prev || now - Date.parse(prev.fullAt) > FULL_READ_MS;
  };

  // The first page of each repo, ten repos to a query.
  const pages = new Map<string, RepoPinData | null>();
  for (let i = 0; i < repos.length; i += REPOS_PER_QUERY) {
    const chunk = repos.slice(i, i + REPOS_PER_QUERY);
    try {
      const { data, errors: failed } = await reader.graphqlFull<Record<string, RepoPinData | null>>(
        pinsQuery(chunk.map(({ repo }) => ({ repo, first: isFull(repo) ? FULL_PAGE : INCREMENTAL_PAGE })))
      );
      chunk.forEach(({ repo }, j) => {
        // An alias that failed (a timeout, no access) is a failed read, not a missing repo: its state is kept.
        // A repo that does not exist (NOT_FOUND) has no pin, as a 404 on the raw file had none.
        const failure = failed.find((e) => e.path?.[0] === `r${j}` && e.type !== "NOT_FOUND");
        if (failure) errors.push(`${repo} pins: GitHub GraphQL: ${failure.message}`);
        else pages.set(repo, data[`r${j}`] ?? null);
      });
    } catch (error) {
      for (const { repo } of chunk) errors.push(`${repo} pins: ${message(error)}`);
    }
  }

  // Each repo's new commits, and the first pins that need their PR looked up.
  const pending: Array<{ repo: string; branch: string; release: string; node: PinHistoryNode }> = [];
  const next = new Map<string, RepoPinState>();
  for (const { jurisdiction, repo } of repos) {
    const prev = previous[repo];
    if (!pages.has(repo)) {
      if (prev) state[repo] = prev;
      continue;
    }
    const data = pages.get(repo);
    if (data?.pin) pins[jurisdiction] = { release: parsePin(data.pin.text ?? "") };
    const ref = data?.defaultBranchRef;
    const page = ref?.target.history;
    if (!ref || !page) continue; // No repo, no default branch or no toolchain history: no pin records (as the site reads it).
    try {
      let full = isFull(repo) || prev?.branch !== ref.name;
      let nodes = page.nodes;
      if (!full) {
        const seen = nodes.findIndex((node) => node.oid === prev!.head);
        if (seen >= 0) nodes = nodes.slice(0, seen);
        else if (prev!.head === null && nodes.length === 0) nodes = [];
        else full = true; // The commit seen last is not in the first page: read it all.
      }
      if (full) {
        // A full read's first page came with the query; an incremental one that missed starts again.
        const first = isFull(repo) ? page : await moreHistory(reader, repo, null);
        nodes = first ? await allHistory(reader, repo, first) : [];
      }
      const firsts: Record<string, FirstPin> = full ? {} : { ...prev!.firsts };
      for (const [release, node] of firstPinCommits(nodes)) {
        const known = (full ? prev?.firsts[release] : firsts[release]) ?? null;
        // A first pin read before GitHub linked its PR is looked up again on the next full read.
        if (known && known.oid === node.oid && !(full && known.ref_url?.includes("/commit/"))) firsts[release] = known;
        else if (full || !known || Date.parse(node.committedDate) < Date.parse(known.committedDate)) {
          pending.push({ repo, branch: ref.name, release, node });
        }
      }
      next.set(repo, {
        branch: ref.name,
        head: page.nodes[0]?.oid ?? (full ? null : prev!.head),
        fullAt: full ? new Date(now).toISOString() : prev!.fullAt,
        firsts,
      });
    } catch (error) {
      errors.push(`${repo} pins: ${message(error)}`);
      if (prev) state[repo] = prev;
    }
  }

  // PRs of the commits that first pinned a release.
  let prs: Map<string, CommitPr[]> | null = null;
  try {
    prs = await lookupCommitPrs(reader, pending.map(({ repo, node }) => ({ repo, oid: node.oid })));
  } catch (error) {
    // The repos with lookups keep their previous state, so the next pass reads them again.
    for (const repo of new Set(pending.map((p) => p.repo))) {
      errors.push(`${repo} pins: ${message(error)}`);
      next.delete(repo);
      if (previous[repo]) state[repo] = previous[repo];
    }
  }
  for (const { repo, branch, release, node } of pending) {
    const repoState = next.get(repo);
    if (!repoState || !prs) continue;
    const record = pinRecord(repo, branch, release, node, prs.get(node.oid) ?? []);
    repoState.firsts[release] = { oid: node.oid, committedDate: node.committedDate, at: record.at, ref_url: record.ref_url };
  }
  for (const [repo, repoState] of next) state[repo] = repoState;

  const records = Object.entries(state).flatMap(([repo, repoState]) =>
    Object.entries(repoState.firsts).map(([release, first]) => ({ repo, release, at: first.at, ref_url: first.ref_url }))
  );
  return { pins, records, state };
}

/* ── axiom-corpus lookups: PRs by number, release manifests ── */

/** axiom-corpus PRs by number, and which releases have a manifest; LOOKUP_BATCH to a query. */
export async function lookupCorpus(
  reader: GitHubReader,
  numbers: number[],
  manifests: string[]
): Promise<{ prs: Record<string, CorpusPr>; manifests: Set<string> }> {
  const items = [
    ...numbers.filter((n) => Number.isInteger(n) && n > 0).map((n) => ({ alias: `p${n}`, field: `pullRequest(number: ${n}) { number url createdAt mergedAt }` })),
    ...manifests
      .filter((name) => NAME_RE.test(name))
      .map((name, i) => ({ alias: `m${i}`, name, field: `object(expression: ${str(`main:manifests/releases/${name}.json`)}) { __typename }` })),
  ];
  const prs: Record<string, CorpusPr> = {};
  const found = new Set<string>();
  for (let i = 0; i < items.length; i += LOOKUP_BATCH) {
    const batch = items.slice(i, i + LOOKUP_BATCH);
    const data = await reader.graphql<{ repository: Record<string, unknown> | null }>(
      gql(`repository(owner: "${ORG}", name: "${CORPUS}") { ${batch.map((item) => `${item.alias}: ${item.field}`).join(" ")} }`)
    );
    for (const item of batch) {
      const value = data.repository?.[item.alias] as (CorpusPr & { __typename?: string }) | null | undefined;
      if (!value) continue;
      if ("name" in item) found.add(item.name as string);
      else prs[String(value.number)] = { number: value.number, url: value.url, createdAt: value.createdAt, mergedAt: value.mergedAt };
    }
  }
  return { prs, manifests: found };
}

/* ── The pass ── */

export interface CollectOptions {
  readers: {
    /** axiom-corpus and the rulespec repos (GraphQL, publish runs). */
    github: GitHubReader;
    /** Workflow reads, by repository; a repo with no reader leaves its workflows unknown. */
    workflows: (repo: string) => GitHubReader | null;
  };
  counts: CallCounts;
  /** The rows of the previous pass. */
  previous: Partial<{ [D in OpsGithubDataset]: OpsGithubSnapshotRow<D> }>;
  /** Release names registered in corpus.release_objects; a pin naming another is checked against the manifests. */
  registered: Set<string>;
  /** The jurisdictions the registered releases are for: their pins are read even without a live repo. */
  releaseJurisdictions?: string[];
  now?: number;
  workflows?: WorkflowSpec[];
}

interface IngestState {
  repos?: Record<string, RepoPinState>;
}

/** One pass: the three rows to write. */
export async function collectOpsGithub(options: CollectOptions): Promise<OpsGithubSnapshotRow[]> {
  const now = options.now ?? Date.now();
  const generatedAt = new Date(now).toISOString();
  const { github } = options.readers;
  const corpusErrors: string[] = [];
  const ingestErrors: string[] = [];
  const previousIngest = options.previous.ingest_events;
  const ingestState = (previousIngest?.state ?? {}) as IngestState;
  const since = new Date(now - RUN_HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);

  const workflowReaders = new Set<GitHubReader>();
  const workflowsRead = Promise.all(
    (options.workflows ?? FLOW_WORKFLOWS).map(async (spec) => {
      const reader = options.readers.workflows(spec.repo);
      let read: WorkflowRead | null = null;
      if (reader) {
        workflowReaders.add(reader);
        read = await readWorkflow(spec, now, <T,>(url: string) => reader.rest<T>(url, projectWorkflowApi)).catch(() => null);
      }
      return { repo: spec.repo, file: spec.file, ...(spec.branch ? { branch: spec.branch } : {}), read };
    })
  );
  const runsRead = collectPublishRuns(github, since).catch((error) => {
    ingestErrors.push(`publish runs: ${message(error)}`);
    return null;
  });
  const { repos, openPrs } = await discover(github, corpusErrors);
  const pinErrors: string[] = [];
  // The corpus panel pins every jurisdiction with a repo or a release (an archived repo's too);
  // the ingest stations read the pin history of live repos only, as the site does.
  const pinned = [...new Set([...(options.releaseJurisdictions ?? []), ...repos])];
  const [runs, pinsAll] = await Promise.all([runsRead, collectPins(github, pinned, ingestState.repos ?? {}, now, pinErrors)]);
  const liveRepos = new Set(repos.map((j) => `rulespec-${j}`));
  const pinsResult = { ...pinsAll, records: pinsAll.records.filter((record) => liveRepos.has(record.repo)) };
  // The ingest stations name only their own repos' failures.
  ingestErrors.push(...pinErrors.filter((error) => liveRepos.has(error.slice(0, error.indexOf(" pins:")))));
  corpusErrors.push(...pinErrors);

  // axiom-corpus PRs the runs' commits name: known ones are carried, new ones looked up.
  const known = (previousIngest?.payload.prs ?? {}) as Record<string, CorpusPr>;
  const numbers = [...new Set((runs ?? []).map((r) => commitPrNumber(r.commitMessage)).filter((n): n is number => n != null))];
  // A manifest found once stays found; one not found is looked for again.
  const previousPins = (options.previous.corpus_view?.payload.pins ?? {}) as Record<string, EncoderPin>;
  const manifestKnown = new Set(Object.values(previousPins).flatMap((pin) => (pin.manifest && pin.release ? [pin.release] : [])));
  const unregistered = [
    ...new Set(
      Object.values(pinsResult.pins).flatMap((pin) =>
        pin.release && !options.registered.has(pin.release) && !manifestKnown.has(pin.release) ? [pin.release] : []
      )
    ),
  ];
  const missing = numbers.filter((n) => !known[String(n)]);
  let looked: Awaited<ReturnType<typeof lookupCorpus>> = { prs: {}, manifests: new Set() };
  try {
    looked = await lookupCorpus(github, missing, unregistered);
  } catch (error) {
    if (missing.length) ingestErrors.push(`axiom-corpus PRs: ${message(error)}`);
    if (unregistered.length) corpusErrors.push(`release manifests: ${message(error)}`);
  }
  const prs: Record<string, CorpusPr> = {};
  for (const n of numbers) {
    const pr = known[String(n)] ?? looked.prs[String(n)];
    if (pr) prs[String(n)] = pr;
  }
  const pins: Record<string, EncoderPin> = {};
  for (const [jurisdiction, pin] of Object.entries(pinsResult.pins)) {
    pins[jurisdiction] =
      pin.release && !options.registered.has(pin.release)
        ? { ...pin, manifest: manifestKnown.has(pin.release) || looked.manifests.has(pin.release) }
        : pin;
  }

  const corpus: CorpusGithubPayload = {
    repos,
    pins,
    openPrs,
    lastPublish: await lastPublish(github, runs),
    errors: corpusErrors,
  };
  const ingest: IngestGithubPayload = { runs: runs ?? [], prs, pins: pinsResult.records, errors: ingestErrors };
  const workflowHealth: WorkflowHealthPayload = { workflows: await workflowsRead };
  const base = { schema_version: OPS_GITHUB_SNAPSHOT_SCHEMA, generated_at: generatedAt, calls: options.counts };
  return [
    { ...base, dataset: "corpus_view", payload: corpus, state: {} },
    { ...base, dataset: "ingest_events", payload: ingest, state: { repos: pinsResult.state, etags: github.usedEtags() } },
    {
      ...base,
      dataset: "workflow_health",
      payload: workflowHealth,
      state: { etags: Object.assign({}, ...[...workflowReaders].map((reader) => reader.usedEtags())) },
    },
  ];
}

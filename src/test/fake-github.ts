/**
 * A recorded slice of what /ops reads, served the way GitHub and Supabase
 * answer: REST (with ETags and 304s), raw files, the GraphQL queries of the
 * site's loaders and of the snapshot collector, and the corpus tables. The
 * snapshot contract tests run the live loaders and the collector against
 * the same answers and compare what the page would show.
 */

export const ORG = "TheAxiomFoundation";
export const FIXTURE_NOW = Date.parse("2026-11-02T00:00:00Z");

const oid = (prefix: string) => prefix.padEnd(40, "0");
const toml = (release: string | null) => (release ? `[toolchain]\naxiom_corpus_release = "${release}"\n` : "# NON-VALIDATING PLACEHOLDER\n[toolchain]\n");

interface FakeCommit {
  oid: string;
  committedDate: string;
  release: string | null;
  prs: Array<{ number: number; url: string; mergedAt: string | null; baseRefName: string }>;
}

export interface FakeRepo {
  archived?: boolean;
  /** The toolchain file on main now; undefined: no file. */
  pin?: string | null;
  branch: string;
  /** Toolchain history, newest first. */
  history: FakeCommit[];
}

export interface FakeWorld {
  repos: Record<string, FakeRepo>;
  /** Repos whose GraphQL alias fails (null with an error), as a timeout or missing access would. */
  failingAliases: string[];
  manifests: string[];
  openPrs: { count: number; drafts: number; oldestAt: string };
  publishRuns: Array<Record<string, unknown>>;
  corpusPrs: Record<number, { number: number; url: string; createdAt: string; mergedAt: string | null }>;
  workflowRuns: Array<Record<string, unknown>>;
  tables: Record<string, unknown[]>;
}

export function fakeWorld(): FakeWorld {
  return {
    repos: {
      "rulespec-us": {
        pin: "us-rulespec-b",
        branch: "main",
        history: [
          { oid: oid("c3"), committedDate: "2026-10-26T10:00:00Z", release: "us-rulespec-b", prs: [{ number: 1914, url: "https://github.com/pr/1914", mergedAt: "2026-10-26T19:26:56Z", baseRefName: "main" }] },
          { oid: oid("c2"), committedDate: "2026-10-14T10:00:00Z", release: "us-rulespec-a", prs: [{ number: 5, url: "https://github.com/pr/5", mergedAt: "2026-10-14T09:00:00Z", baseRefName: "side" }] },
          { oid: oid("c1"), committedDate: "2026-10-01T10:00:00Z", release: null, prs: [] },
        ],
      },
      "rulespec-uk": {
        pin: "uk-rulespec-1",
        branch: "main",
        history: [{ oid: oid("a1"), committedDate: "2026-09-10T00:00:00Z", release: "uk-rulespec-1", prs: [] }],
      },
      "rulespec-bo": {
        pin: "bo-rulespec-x",
        branch: "main",
        history: [{ oid: oid("b1"), committedDate: "2026-09-20T00:00:00Z", release: "bo-rulespec-x", prs: [{ number: 2, url: "https://github.com/pr/2", mergedAt: "2026-09-21T00:00:00Z", baseRefName: "main" }] }],
      },
      "rulespec-ch": { pin: null, branch: "main", history: [{ oid: oid("d1"), committedDate: "2026-09-01T00:00:00Z", release: null, prs: [] }] },
      "rulespec-graph-viewer": { branch: "main", history: [] },
      // Archived, but a release is still cut for it: the corpus panel shows its pin.
      "rulespec-us-al": {
        archived: true,
        pin: "us-al-rulespec-1",
        branch: "main",
        history: [{ oid: oid("ab"), committedDate: "2026-08-01T00:00:00Z", release: "us-al-rulespec-1", prs: [] }],
      },
    },
    failingAliases: [],
    manifests: ["bo-rulespec-x"],
    openPrs: { count: 47, drafts: 20, oldestAt: "2026-07-16T19:13:12Z" },
    publishRuns: [
      { id: 8, html_url: "https://github.com/run/8", head_sha: "h8", created_at: "2026-10-27T00:00:00Z", updated_at: "2026-10-27T00:05:00Z", conclusion: "cancelled", status: "completed", head_commit: { timestamp: "2026-10-26T23:00:00Z", message: "Tidy" } },
      { id: 7, html_url: "https://github.com/run/7", head_sha: "abc", created_at: "2026-10-25T16:19:51Z", updated_at: "2026-10-25T16:34:57Z", conclusion: "success", status: "completed", head_commit: { timestamp: "2026-10-25T15:37:34Z", message: "Merge pull request #933 from x/y\n\nbody" } },
      { id: 5, html_url: "https://github.com/run/5", head_sha: "def", created_at: "2026-10-13T17:40:00Z", updated_at: "2026-10-13T17:50:00Z", conclusion: "failure", status: "completed", head_commit: { timestamp: "2026-10-13T17:32:23Z", message: "Cut the US release (#900)" } },
    ],
    corpusPrs: {
      933: { number: 933, url: "https://github.com/pr/933", createdAt: "2026-10-25T11:45:00Z", mergedAt: "2026-10-25T15:37:34Z" },
      900: { number: 900, url: "https://github.com/pr/900", createdAt: "2026-10-13T10:00:00Z", mergedAt: "2026-10-13T17:32:23Z" },
    },
    workflowRuns: [
      { status: "completed", conclusion: "success", created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:05:00Z", run_started_at: "2026-11-01T10:00:10Z", html_url: "https://github.com/run/w1", extra: "x".repeat(50) },
      { status: "completed", conclusion: "failure", created_at: "2026-10-31T10:00:00Z", updated_at: "2026-10-31T10:05:00Z", run_started_at: null, html_url: "https://github.com/run/w2" },
    ],
    tables: {
      release_objects: [
        { release_name: "us-rulespec-a", created_at: "2026-10-13T17:32:23+00:00", scopes: [{ jurisdiction: "us", document_class: "statute", version: "v1", provision_rows: 4 }] },
        { release_name: "us-rulespec-b", created_at: "2026-10-25T15:37:34+00:00", scopes: [{ jurisdiction: "us", document_class: "statute", version: "v1" }, { jurisdiction: "us", document_class: "statute", version: "v2" }] },
        { release_name: "uk-rulespec-1", created_at: "2026-09-07T00:00:00+00:00", scopes: [{ jurisdiction: "uk", document_class: "statute", version: "v0", provision_rows: 7 }] },
        { release_name: "us-al-rulespec-1", created_at: "2026-07-30T00:00:00+00:00", scopes: [{ jurisdiction: "us-al", document_class: "regulation", version: "v1" }] },
      ],
      active_scope_pointer: [
        { jurisdiction: "us", document_class: "statute", release_name: "us-rulespec-a", activated_at: "2026-10-13T20:00:00+00:00" },
        { jurisdiction: "uk", document_class: "statute", release_name: "uk-rulespec-1", activated_at: "2026-09-13T00:00:00+00:00" },
      ],
      current_release_scopes: [
        { release_name: "us-rulespec-a", jurisdiction: "us", document_class: "statute", version: "v1" },
        { release_name: "uk-rulespec-1", jurisdiction: "uk", document_class: "statute", version: "v0" },
      ],
      scope_activation_history: [
        { release_name: "us-rulespec-a", activated_at: "2026-10-13T20:00:00+00:00" },
        { release_name: "uk-rulespec-1", activated_at: "2026-09-13T00:00:00+00:00" },
      ],
      ops_github_snapshots: [],
    },
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** A stable ETag of a body. */
function etagOf(body: unknown): string {
  const text = JSON.stringify(body);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return `W/"${(hash >>> 0).toString(16)}"`;
}

export interface FakeLog {
  /** Every GitHub request (api, raw, graphql), in order. */
  github: string[];
  graphqlQueries: string[];
}

const isGitHub = (url: string) => /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com|github\.com)\//.test(url);

function historyPage(repo: FakeRepo, first: number, after: string | null) {
  const start = after ? Number(after.replace("idx:", "")) : 0;
  const nodes = repo.history.slice(start, start + first).map((c) => ({
    oid: c.oid,
    committedDate: c.committedDate,
    file: { object: { text: toml(c.release) } },
  }));
  const end = start + nodes.length;
  return { pageInfo: { hasNextPage: end < repo.history.length, endCursor: nodes.length ? `idx:${end}` : null }, nodes };
}

function commitByOid(world: FakeWorld, repoName: string, id: string) {
  const commit = world.repos[repoName]?.history.find((c) => c.oid === id);
  return commit ? { oid: commit.oid, associatedPullRequests: { nodes: commit.prs } } : null;
}

/** A repository field's answer, from the text of its selection. */
function repositoryAnswer(world: FakeWorld, name: string, text: string, variables: Record<string, unknown>) {
  if (name === "axiom-corpus") {
    const out: Record<string, unknown> = {};
    if (/open: pullRequests/.test(text)) {
      out.open = { totalCount: world.openPrs.count, nodes: [{ createdAt: world.openPrs.oldestAt }] };
    }
    for (const [, alias, n] of text.matchAll(/(\w+): pullRequest\(number: (\d+)\)/g)) out[alias] = world.corpusPrs[Number(n)] ?? null;
    for (const [, alias, release] of text.matchAll(/(\w+): object\(expression: "main:manifests\/releases\/([^"]+)\.json"\)/g)) {
      out[alias] = world.manifests.includes(release) ? { __typename: "Blob" } : null;
    }
    return out;
  }
  const repo = world.repos[name];
  if (!repo) return null;
  const out: Record<string, unknown> = {};
  if (/pin: object\(expression: "main:\.axiom\/toolchain\.toml"\)/.test(text)) {
    out.pin = repo.pin === undefined ? null : { text: toml(repo.pin) };
  }
  const history = /history\(first: (\d+)(?:, path: "[^"]+")?(?:, after: (?:"([^"]*)"|(\$after)))?/.exec(text);
  if (history) {
    const after = history[2] ?? (history[3] ? ((variables.after as string | null) ?? null) : null);
    out.defaultBranchRef = { name: repo.branch, target: { history: historyPage(repo, Number(history[1]), after) } };
  }
  for (const [, alias, id] of text.matchAll(/(\w+): object\(oid: "([0-9a-f]+)"\)/g)) out[alias] = commitByOid(world, name, id);
  return out;
}

function graphqlAnswer(world: FakeWorld, query: string, variables: Record<string, unknown>) {
  const data: Record<string, unknown> = {};
  const errors: Array<{ message: string; path: string[]; type?: string }> = [];
  if (/rateLimit \{ cost \}/.test(query)) data.rateLimit = { cost: 1 };
  const repoSearch = /(\w+): search\(query: "org:TheAxiomFoundation rulespec- in:name archived:false"/.exec(query);
  if (repoSearch) {
    data[repoSearch[1]] = {
      nodes: Object.entries(world.repos).map(([name, repo]) => ({ name, isArchived: !!repo.archived })),
    };
  }
  const drafts = /(\w+): search\(query: "repo:TheAxiomFoundation\/axiom-corpus is:pr is:open draft:true"/.exec(query);
  if (drafts) data[drafts[1]] = { issueCount: world.openPrs.drafts };
  const starts = [...query.matchAll(/(?:(\w+): )?repository\(owner: "TheAxiomFoundation", name: (?:"([^"]+)"|\$name)\)/g)];
  starts.forEach((match, i) => {
    const text = query.slice(match.index!, starts[i + 1]?.index ?? query.length);
    const name = match[2] ?? String(variables.name);
    const alias = match[1] ?? "repository";
    if (world.failingAliases.includes(name)) {
      data[alias] = null;
      errors.push({ message: "Timeout on validation of query", path: [alias] });
    } else if (name.startsWith("rulespec-") && !world.repos[name]) {
      data[alias] = null;
      errors.push({ type: "NOT_FOUND", message: `Could not resolve to a Repository with the name '${ORG}/${name}'.`, path: [alias] });
    } else {
      data[alias] = repositoryAnswer(world, name, text, variables);
    }
  });
  return errors.length ? { data, errors } : { data };
}

function restAnswer(world: FakeWorld, url: URL): { body: unknown; status?: number } | string | null {
  const path = url.pathname;
  if (url.hostname === "raw.githubusercontent.com") {
    const pin = /^\/TheAxiomFoundation\/(rulespec-[^/]+)\/main\/\.axiom\/toolchain\.toml$/.exec(path);
    if (pin) {
      const repo = world.repos[pin[1]];
      return repo && repo.pin !== undefined ? toml(repo.pin) : null;
    }
    const manifest = /^\/TheAxiomFoundation\/axiom-corpus\/main\/manifests\/releases\/(.+)\.json$/.exec(path);
    if (manifest) return world.manifests.includes(decodeURIComponent(manifest[1])) ? JSON.stringify({ name: manifest[1] }) : null;
    return null;
  }
  if (path === "/search/repositories") {
    return {
      body: {
        items: Object.entries(world.repos).map(([name, repo]) => (repo.archived ? { name, archived: true } : { name })),
      },
    };
  }
  if (path === "/search/issues") {
    const q = url.searchParams.get("q") ?? "";
    return q.includes("draft:true")
      ? { body: { total_count: world.openPrs.drafts, items: [] } }
      : { body: { total_count: world.openPrs.count, items: [{ created_at: world.openPrs.oldestAt }] } };
  }
  if (path === "/repos/TheAxiomFoundation/axiom-corpus/actions/workflows/publish.yml/runs") {
    const perPage = Number(url.searchParams.get("per_page") ?? 30);
    const page = Number(url.searchParams.get("page") ?? 1);
    const runs = world.publishRuns.slice((page - 1) * perPage, page * perPage);
    return { body: { total_count: world.publishRuns.length, workflow_runs: runs } };
  }
  const workflow = /^\/repos\/TheAxiomFoundation\/([^/]+)\/actions\/workflows\/([^/]+)(\/runs)?$/.exec(path);
  if (workflow) {
    if (!workflow[3]) return { body: { id: 1, state: "active", name: workflow[2] } };
    const status = url.searchParams.get("status");
    const runs = status === "failure" || status === "cancelled" ? world.workflowRuns.filter((r) => r.conclusion === status) : world.workflowRuns;
    return { body: { total_count: runs.length, workflow_runs: runs } };
  }
  return null;
}

export interface FakeOptions {
  /** Refuse every GitHub request (the snapshot loaders must make none). */
  blockGitHub?: boolean;
}

/** A fetch that answers as GitHub and Supabase would, and logs the GitHub requests. */
export function fakeFetch(world: FakeWorld, options: FakeOptions = {}): { fetch: typeof fetch; log: FakeLog } {
  const log: FakeLog = { github: [], graphqlQueries: [] };
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = String(input instanceof Request ? input.url : input);
    if (isGitHub(href)) {
      log.github.push(href);
      if (options.blockGitHub) throw new Error(`GitHub request during a snapshot read: ${href}`);
      if (href === "https://api.github.com/graphql") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { query: string; variables?: Record<string, unknown> };
        log.graphqlQueries.push(body.query);
        return json(graphqlAnswer(world, body.query, body.variables ?? {}));
      }
      const answer = restAnswer(world, new URL(href));
      if (answer === null) return json({ message: "Not Found" }, 404);
      if (typeof answer === "string") return new Response(answer, { status: 200 });
      const etag = etagOf(answer.body);
      const sent = new Headers(init?.headers).get("If-None-Match");
      if (sent === etag) return new Response(null, { status: 304, headers: { etag } });
      return json(answer.body, answer.status ?? 200, { etag });
    }
    const url = new URL(href);
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    const rows = world.tables[table];
    if (!rows) return json({ message: `no table ${table}` }, 404);
    let selected = rows;
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq.")) selected = selected.filter((row) => String((row as Record<string, unknown>)[key]) === value.slice(3));
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 1000);
    return json(selected.slice(offset, offset + limit));
  };
  return { fetch: impl as typeof fetch, log };
}

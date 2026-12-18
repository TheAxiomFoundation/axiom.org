/**
 * The one way the server reads the GitHub API.
 *
 * Every call site used to copy its own token and header code and send
 * each read straight to api.github.com. The REST budget is per user
 * (5,000 an hour across every token of that user), so a crawl of the law
 * pages could empty it. This client spends that budget carefully:
 *
 * - **Memory cache with a freshness window.** A caller says how old an
 *   answer may be (`maxAgeMs`); within it the answer is served from memory
 *   with no request at all.
 * - **Conditional requests.** Every stored answer keeps its ETag; the next
 *   read sends `If-None-Match`, and GitHub's 304 does not count against
 *   the rate limit.
 * - **One request per URL at a time.** Concurrent reads of the same URL
 *   share one request.
 * - **A global concurrency limit** (MAX_CONCURRENT) for all GitHub calls.
 * - **Backoff on 403 and 429.** A rate-limit answer stops every REST call
 *   until the reset time GitHub names (else one minute); during that time
 *   each read serves its last good answer, or fails if it has none. The
 *   same holds for 5xx and network errors, without the stop.
 *
 * Requests go out with `cache: "no-store"`: inside `unstable_cache` Next
 * turns any fetch cache off anyway, so the memory cache here is the layer
 * that holds, on every path.
 *
 * Auth comes from ./auth (App installation token, or the personal token
 * when no App variable is set).
 */

import { githubAuthHeader, githubAuthMode } from "./auth";

const API_PREFIX = "https://api.github.com/";
const RAW_PREFIX = "https://raw.githubusercontent.com/";
const GRAPHQL_URL = "https://api.github.com/graphql";
/** The most GitHub requests in flight at once, per server instance. */
export const MAX_CONCURRENT = 4;
/** Stored answers kept per instance; the oldest-used goes first. */
const MAX_ENTRIES = 300;
/** A larger answer is used once but not stored. */
const MAX_STORED_BYTES = 3 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
/** A 403 without a reset time stops REST calls this long. */
const DEFAULT_BACKOFF_MS = 60_000;
/** Never stop for longer than this, whatever the headers say. */
const MAX_BACKOFF_MS = 60 * 60 * 1000;

export class GitHubHttpError extends Error {
  constructor(
    readonly status: number,
    url: string
  ) {
    super(`GitHub returned ${status} for ${url.replace(/\?.*/, "")}`);
    this.name = "GitHubHttpError";
  }
}

export class GitHubRateLimited extends Error {
  constructor(
    readonly until: number,
    url: string
  ) {
    super(`GitHub rate limit: no call until ${new Date(until).toISOString()} (${url.replace(/\?.*/, "")})`);
    this.name = "GitHubRateLimited";
  }
}

interface Entry {
  etag: string | null;
  value: unknown;
  storedAt: number;
}

const entries = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
let restBlockedUntil = 0;
let graphqlBlockedUntil = 0;
let active = 0;
const waiting: Array<() => void> = [];
const stats = { upstream: 0, notModified: 0, memoryHits: 0, staleServed: 0 };

/** Clears every cache, stop and counter (tests). */
export function resetGitHubClient(): void {
  entries.clear();
  inflight.clear();
  restBlockedUntil = 0;
  graphqlBlockedUntil = 0;
  active = 0;
  waiting.length = 0;
  stats.upstream = 0;
  stats.notModified = 0;
  stats.memoryHits = 0;
  stats.staleServed = 0;
}

/** Counters for this instance (tests, logs). */
export function githubClientStats(): Readonly<typeof stats> & { blockedUntil: number } {
  return { ...stats, blockedUntil: restBlockedUntil };
}

async function withSlot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active += 1;
  try {
    return await run();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

function header(response: Response, name: string): string | null {
  // Test doubles are often plain objects without a Headers instance.
  return typeof response.headers?.get === "function" ? response.headers.get(name) : null;
}

/** When a 403/429 lets REST calls start again, or null when it is no rate limit. */
function rateLimitUntil(response: Response, now: number): number {
  const retryAfter = Number(header(response, "retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return now + Math.min(retryAfter * 1000, MAX_BACKOFF_MS);
  const reset = Number(header(response, "x-ratelimit-reset"));
  if (header(response, "x-ratelimit-remaining") === "0" && Number.isFinite(reset) && reset > 0) {
    return Math.min(Math.max(reset * 1000, now + 1000), now + MAX_BACKOFF_MS);
  }
  return now + DEFAULT_BACKOFF_MS;
}

function remember(key: string, entry: Entry, bytes: number): void {
  if (bytes > MAX_STORED_BYTES) return;
  entries.delete(key);
  entries.set(key, entry);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export interface GitHubReadOptions {
  /** Serve a stored answer younger than this with no request. Default 0. */
  maxAgeMs?: number;
  timeoutMs?: number;
  /** Accept header; default the GitHub JSON media type. */
  accept?: string;
}

/**
 * The Authorization header (if any) plus GitHub's JSON Accept header.
 * For call sites that fetch raw.githubusercontent.com themselves; those
 * reads do not count against the REST budget.
 */
export async function githubRequestHeaders(): Promise<Record<string, string>> {
  return { Accept: "application/vnd.github+json", ...(await githubAuthHeader()) };
}

/**
 * GET a GitHub REST URL (or a raw.githubusercontent.com URL) and parse
 * the JSON body, through the cache, the concurrency limit and the
 * backoff described above. Throws GitHubHttpError for a non-OK answer
 * with nothing stored, GitHubRateLimited while REST calls are stopped
 * with nothing stored.
 */
export async function githubJson<T>(url: string, options: GitHubReadOptions = {}): Promise<T> {
  if (!url.startsWith(API_PREFIX) && !url.startsWith(RAW_PREFIX)) {
    throw new Error(`githubJson reads GitHub only, not ${url}`);
  }
  const isRest = url.startsWith(API_PREFIX);
  // Answers are kept per auth mode, so an App answer is never served as a
  // personal-token answer or the other way round.
  const key = `${githubAuthMode()} ${options.accept ?? ""} ${url}`;
  const now = Date.now();
  const stored = entries.get(key);
  if (stored && options.maxAgeMs && now - stored.storedAt < options.maxAgeMs) {
    stats.memoryHits += 1;
    return stored.value as T;
  }
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  if (isRest && now < restBlockedUntil) {
    if (stored) {
      stats.staleServed += 1;
      return stored.value as T;
    }
    throw new GitHubRateLimited(restBlockedUntil, url);
  }

  const request = withSlot(async () => {
    const headers: Record<string, string> = {
      Accept: options.accept ?? "application/vnd.github+json",
      // Server only: the browser path (a client component's listing) keeps
      // the plain request it always sent, with no extra CORS header.
      ...(isRest && typeof window === "undefined" ? { "X-GitHub-Api-Version": "2022-11-28" } : {}),
      ...(await githubAuthHeader()),
      ...(stored?.etag ? { "If-None-Match": stored.etag } : {}),
    };
    let response: Response;
    try {
      stats.upstream += 1;
      response = await fetch(url, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      } as RequestInit);
    } catch (error) {
      if (stored) {
        stats.staleServed += 1;
        return stored.value as T;
      }
      throw error;
    }
    if (response.status === 304 && stored) {
      stats.notModified += 1;
      stored.storedAt = Date.now();
      return stored.value as T;
    }
    if (response.ok) {
      const value = (await response.json()) as T;
      const bytes = Number(header(response, "content-length")) || 0;
      remember(key, { etag: header(response, "etag"), value, storedAt: Date.now() }, bytes);
      return value;
    }
    if (isRest && (response.status === 403 || response.status === 429)) {
      restBlockedUntil = Math.max(restBlockedUntil, rateLimitUntil(response, Date.now()));
      console.warn(
        `[github] ${response.status} from GitHub; REST calls stop until ${new Date(restBlockedUntil).toISOString()}`
      );
    }
    if (stored && (response.status === 403 || response.status === 429 || response.status >= 500)) {
      stats.staleServed += 1;
      return stored.value as T;
    }
    throw new GitHubHttpError(response.status, url);
  }).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, request);
  return request;
}

/**
 * One GitHub GraphQL query. GraphQL has its own budget (points, not
 * calls), but the same concurrency limit and 403/429 stop apply. Throws
 * when there is no credential: GitHub's GraphQL API refuses anonymous
 * calls.
 */
export async function githubGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  options: { timeoutMs?: number } = {}
): Promise<T> {
  const auth = await githubAuthHeader();
  if (!auth.Authorization) throw new Error("GitHub GraphQL needs a credential");
  if (Date.now() < graphqlBlockedUntil) {
    throw new GitHubRateLimited(graphqlBlockedUntil, GRAPHQL_URL);
  }
  return withSlot(async () => {
    stats.upstream += 1;
    const response = await fetch(GRAPHQL_URL, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    } as RequestInit);
    if (response.status === 403 || response.status === 429) {
      graphqlBlockedUntil = rateLimitUntil(response, Date.now());
    }
    if (!response.ok) throw new Error(`GitHub GraphQL returned ${response.status}`);
    const body = (await response.json()) as { data?: T; errors?: Array<{ message: string; type?: string }> };
    if (body.errors?.some((error) => error.type === "RATE_LIMITED")) {
      graphqlBlockedUntil = Date.now() + DEFAULT_BACKOFF_MS;
    }
    if (!body.data) throw new Error(`GitHub GraphQL: ${body.errors?.[0]?.message ?? "no data"}`);
    return body.data;
  });
}

/** Whether any credential is configured (App or personal token). */
export function hasGitHubCredential(): boolean {
  return githubAuthMode() !== "none";
}

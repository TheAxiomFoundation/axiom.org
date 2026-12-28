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

import { githubAuthHeader, githubAuthMode, invalidateAppToken } from "./auth";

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
/** A stored answer older than this is not served in place of a failed read. */
const MAX_STALE_MS = 24 * 60 * 60 * 1000;

export class GitHubHttpError extends Error {
  constructor(
    readonly status: number,
    url: string
  ) {
    super(`GitHub returned ${status} for ${url.replace(/\?.*/, "")}`);
    this.name = "GitHubHttpError";
  }
}

/** GitHub answered that there is no such repository or directory (404), or
 *  that the repository is still empty (409). */
export function isNothingThere(error: unknown): boolean {
  return (
    error instanceof GitHubHttpError &&
    (error.status === 404 || error.status === 409)
  );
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
let generation = 0;
const waiting: Array<() => void> = [];
const stats = { upstream: 0, notModified: 0, memoryHits: 0, staleServed: 0 };

/** Clears every cache, stop and counter (tests). */
export function resetGitHubClient(): void {
  entries.clear();
  inflight.clear();
  restBlockedUntil = 0;
  graphqlBlockedUntil = 0;
  active = 0;
  generation += 1;
  for (const wake of waiting.splice(0)) wake();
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
  const mine = generation;
  if (active >= MAX_CONCURRENT) {
    // The releasing request hands its slot over: `active` stays counted.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    active += 1;
  }
  try {
    return await run();
  } finally {
    // A slot taken before resetGitHubClient() is not released into the new count.
    if (mine === generation) {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }
}

function header(response: Response, name: string): string | null {
  // Test doubles are often plain objects without a Headers instance.
  return typeof response.headers?.get === "function" ? response.headers.get(name) : null;
}

/**
 * When a 403/429 lets calls start again, or null when it is no rate limit
 * (a 403 for a missing permission, SAML, or "not accessible by
 * integration" stops nothing). `body` is the response text, when read.
 */
function rateLimitUntil(response: Response, now: number, body = ""): number | null {
  const retryAfter = Number(header(response, "retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return now + Math.min(retryAfter * 1000, MAX_BACKOFF_MS);
  const reset = Number(header(response, "x-ratelimit-reset"));
  if (header(response, "x-ratelimit-remaining") === "0") {
    return Number.isFinite(reset) && reset > 0
      ? Math.min(Math.max(reset * 1000, now + 1000), now + MAX_BACKOFF_MS)
      : now + DEFAULT_BACKOFF_MS;
  }
  if (response.status === 429 || /rate limit/i.test(body)) return now + DEFAULT_BACKOFF_MS;
  return null;
}

async function bodyText(response: Response): Promise<string> {
  try {
    return typeof response.text === "function" ? await response.text() : "";
  } catch {
    return "";
  }
}

/** A stored answer young enough to stand in for a failed read. */
function usable(entry: Entry | undefined, now: number): entry is Entry {
  return !!entry && now - entry.storedAt < MAX_STALE_MS;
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
    // Re-insert: eviction drops the least recently used answer.
    entries.delete(key);
    entries.set(key, stored);
    return stored.value as T;
  }
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  if (isRest && now < restBlockedUntil) {
    if (usable(stored, now)) {
      stats.staleServed += 1;
      return stored.value as T;
    }
    throw new GitHubRateLimited(restBlockedUntil, url);
  }

  const request = withSlot(async () => {
    // Check the stop again: another request may have hit the limit while
    // this one waited for a slot.
    if (isRest && Date.now() < restBlockedUntil) {
      if (usable(stored, Date.now())) {
        stats.staleServed += 1;
        return stored.value as T;
      }
      throw new GitHubRateLimited(restBlockedUntil, url);
    }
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
      if (usable(stored, Date.now())) {
        stats.staleServed += 1;
        return stored.value as T;
      }
      throw error;
    }
    if (response.status === 304 && stored) {
      stats.notModified += 1;
      stored.storedAt = Date.now();
      remember(key, stored, 0);
      return stored.value as T;
    }
    if (response.ok) {
      // A real Response: measure the body for the storage cap. Test doubles
      // without Headers only offer json().
      if (typeof response.headers?.get === "function") {
        const text = await response.text();
        const value = JSON.parse(text) as T;
        remember(key, { etag: header(response, "etag"), value, storedAt: Date.now() }, text.length);
        return value;
      }
      const value = (await response.json()) as T;
      remember(key, { etag: null, value, storedAt: Date.now() }, 0);
      return value;
    }
    const sent = headers.Authorization?.replace(/^Bearer /, "");
    if (response.status === 401 && sent !== undefined) invalidateAppToken(sent);
    let limited = false;
    if (response.status === 403 || response.status === 429) {
      const until = rateLimitUntil(response, Date.now(), await bodyText(response));
      // A search-API limit (30 a minute) stops search only, not core reads.
      const resource = header(response, "x-ratelimit-resource");
      // An anonymous answer (App mode with no token yet) says nothing about
      // the credential's budget: it must not stop the authenticated reads.
      const credentialed = sent !== undefined || githubAuthMode() === "none";
      if (until !== null && isRest && credentialed && (resource === null || resource === "core")) {
        limited = true;
        restBlockedUntil = Math.max(restBlockedUntil, until);
        console.warn(
          `[github] ${response.status} from GitHub; REST calls stop until ${new Date(restBlockedUntil).toISOString()}`
        );
      } else if (until !== null) {
        limited = true;
      }
    }
    if ((limited || response.status >= 500) && usable(stored, Date.now())) {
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
    if (Date.now() < graphqlBlockedUntil) throw new GitHubRateLimited(graphqlBlockedUntil, GRAPHQL_URL);
    stats.upstream += 1;
    const response = await fetch(GRAPHQL_URL, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    } as RequestInit);
    if (response.status === 401) invalidateAppToken(auth.Authorization.replace(/^Bearer /, ""));
    if (response.status === 403 || response.status === 429) {
      const until = rateLimitUntil(response, Date.now(), await bodyText(response));
      if (until !== null) graphqlBlockedUntil = until;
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

/**
 * A GraphQL answer kept in memory for `maxAgeMs` under `key`, one query
 * at a time per key. For a read many requests repeat (repo discovery).
 */
export async function githubGraphqlCached<T>(
  key: string,
  query: string,
  variables: Record<string, unknown>,
  maxAgeMs: number
): Promise<T> {
  const cacheKey = `${githubAuthMode()} graphql ${key}`;
  const stored = entries.get(cacheKey);
  if (stored && Date.now() - stored.storedAt < maxAgeMs) {
    stats.memoryHits += 1;
    entries.delete(cacheKey);
    entries.set(cacheKey, stored);
    return stored.value as T;
  }
  const pending = inflight.get(cacheKey);
  if (pending) return pending as Promise<T>;
  const request = githubGraphql<T>(query, variables)
    .then((value) => {
      remember(cacheKey, { etag: null, value, storedAt: Date.now() }, 0);
      return value;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, request);
  return request;
}

/** Whether any credential is configured (App or personal token). */
export function hasGitHubCredential(): boolean {
  return githubAuthMode() !== "none";
}

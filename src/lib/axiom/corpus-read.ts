/**
 * The corpus pages (the v2 reader and its browse levels) read the database
 * at request time, several reads per page. A crawler that walks deep
 * citation paths turns each request into those reads, and while the
 * database is slow each render used to wait for every read in turn
 * (incident 2026-12-07: renders ran into Vercel's 300 s limit). Two guards:
 *
 * - Every database read made inside a corpus read (`corpusRead`) stops
 *   after OPS_DB_TIMEOUT_MS and shares the skip window of ops-live.ts:
 *   after a network error, a gateway status or two timeouts in a row,
 *   reads fail at once for OPS_DB_RETRY_MS. Every fetch timeout counts,
 *   also of a read whose caller already used its fallback. A read that
 *   gets no answer is not retried by the client either.
 * - `corpusRead` keeps its result in the Data Cache per citation path, so
 *   a repeated view of a page reads nothing. A result built while a read
 *   failed, timed out or was skipped is returned to that request only and
 *   never cached, so an outage never becomes a cached page.
 *
 * Reads outside a corpus read (the /ops pages, the sitemap, the browser)
 * keep their own behavior.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { unstable_cache } from "next/cache";
import { setServerReadFetch } from "@/lib/supabase";
import {
  DB_UNREACHABLE,
  OPS_DB_TIMEOUT_MS,
  dbSkipped,
  isUnreachableStatus,
  markDbUnreachable,
  noteDbAnswered,
  noteDbTimeout,
} from "./ops-live";

/** Tag on every cached corpus read: `revalidateTag(CORPUS_PAGE_TAG)` drops them all. */
export const CORPUS_PAGE_TAG = "corpus-pages";

/** Tag on the cached corpus reads of one jurisdiction ("us", "us-ca"). */
export function corpusJurisdictionTag(jurisdiction: string): string {
  return `${CORPUS_PAGE_TAG}:${jurisdiction}`;
}

/**
 * How long a corpus read (provision text, the navigation index, citation
 * references) stays cached. The corpus changes only when a person
 * activates a signed release, and nothing tells the site when that happens,
 * so this is a long period rather than a tag revalidation.
 */
export const CORPUS_REVALIDATE_SECONDS = 86_400;

/**
 * How long a read of the encodings mirror stays cached. Encodings land
 * several times a day, so a shorter period.
 */
export const ENCODING_REVALIDATE_SECONDS = 3_600;

/**
 * Cached reads are kept per deployment: a deploy can change what a read
 * returns, and a preview never shares an entry with production.
 */
const CACHE_VERSION = `corpus-read-v1:${
  process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local"
}`;

interface ReadScope {
  /** A read failed, timed out or was skipped. */
  failed: boolean;
  /** Reads started and not yet answered. */
  pending: number;
}

const scopes = new AsyncLocalStorage<ReadScope>();

function abortError(message: string): Error {
  // postgrest-js retries a GET after a network error, and not after an
  // AbortError: a read that got no answer must not wait three more times.
  return new DOMException(message, "AbortError");
}

/** Whether the client asked for one row as an object (`.single()`). */
function asksOneRow(init?: RequestInit): boolean {
  return Boolean(new Headers(init?.headers).get("accept")?.includes("pgrst.object"));
}

/** Whether a GET's answer is whole: a list, or an object where the client
 *  asked for one row. A part of a list (206), or an empty list beside a total
 *  of rows, is an answer only to a read that asked for the count, which says
 *  how much is missing. */
function isWhole(response: Response, body: ArrayBuffer, init?: RequestInit): boolean {
  if ((init?.method ?? "GET") !== "GET") return true;
  const counted = new Headers(init?.headers).get("prefer")?.includes("count=");
  if (response.status === 206 && !counted) return false;
  try {
    const rows: unknown = JSON.parse(new TextDecoder().decode(body));
    if (!Array.isArray(rows)) return asksOneRow(init) && typeof rows === "object" && rows !== null;
    // The total is `*` where nobody counted.
    const total = Number(response.headers.get("content-range")?.split("/")[1]);
    return Boolean(counted) || rows.length > 0 || !(total > 0);
  } catch {
    return false;
  }
}

/**
 * The fetch of the Supabase clients while a corpus read runs: one timeout
 * per read, the shared skip window, and a record of any read that got no
 * good answer. The body is read here, so a body that stops half way counts
 * as a failed read too.
 */
export async function corpusReadFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const scope = scopes.getStore();
  if (!scope) return fetch(input, init);
  if (dbSkipped()) {
    scope.failed = true;
    throw abortError(`${DB_UNREACHABLE}: read skipped`);
  }
  scope.pending += 1;
  const timeout = AbortSignal.timeout(OPS_DB_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    const response = await fetch(input, { ...init, signal });
    const body = await response.arrayBuffer();
    if (isUnreachableStatus(response.status)) {
      scope.failed = true;
      markDbUnreachable();
    } else {
      noteDbAnswered();
      // Any error status but the 406 of a .single() without exactly one row
      // may have left the page without data: never cache it (a 401 or 403
      // would otherwise cache empty lists).
      if (response.status >= 400 && !(response.status === 406 && asksOneRow(init))) {
        scope.failed = true;
      }
    }
    // PostgREST answers 404 for a table or function it doesn't know, never
    // for "no row". postgrest-js hands an empty 404, an empty answer or a
    // `null` on as a success without rows, so each goes on as a 500, which the
    // client reports as an error. It takes the error from the body, so a
    // malformed one is replaced.
    const malformed = response.ok && !isWhole(response, body, init);
    if (malformed) scope.failed = true;
    const status = response.status === 404 || malformed ? 500 : response.status;
    const empty = response.status === 204 || response.status === 205 || response.status === 304;
    return new Response(malformed ? "The answer holds no rows." : empty ? null : body, {
      status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } catch (error) {
    scope.failed = true;
    // A DOMException is not always an Error instance (another realm).
    const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
    // The caller's own abort is not an outage. A network error is; a
    // timeout counts toward two in a row, also when the caller already gave
    // up on the read (in a hang every caller does, before the fetch abort).
    if (!init?.signal?.aborted) {
      if (name !== "TimeoutError") markDbUnreachable();
      else noteDbTimeout();
    }
    throw abortError(
      `${DB_UNREACHABLE}: ${name === "TimeoutError" ? `no answer within ${OPS_DB_TIMEOUT_MS / 1000} s` : String(error)}`
    );
  } finally {
    scope.pending -= 1;
  }
}

setServerReadFetch(corpusReadFetch);

export interface CorpusReadResult<T> {
  value: T;
  /** A read failed, timed out, was skipped or was given up on: the value may lack data. */
  degraded: boolean;
}

export interface CorpusReadRun<T> extends CorpusReadResult<T> {
  /** The run took CORPUS_READ_SLOW_MS or more: it may hold a fallback. */
  slow: boolean;
}

/**
 * The corpus data functions stop waiting for a slow read on their own and
 * use a fallback (no references, no encodings) after 1.5 s at the earliest
 * (DOC_TYPE_SCAN_TIMEOUT_MS; the others wait 3 to 5 s). A corpus read that
 * ran this long may hold such a fallback, so it is not cached.
 */
export const CORPUS_READ_SLOW_MS = 1_500;

/**
 * Run `read` with the corpus-read guards and report whether every database
 * read in it got a good answer. A read still pending when `read` returns (a
 * caller that stopped waiting for it) counts as failed.
 */
export async function withCorpusReads<T>(
  read: () => PromiseLike<T>,
  now: () => number = performance.now.bind(performance)
): Promise<CorpusReadRun<T>> {
  const scope: ReadScope = { failed: false, pending: 0 };
  const started = now();
  // Awaited inside the scope: a query builder starts its request when it
  // is awaited, and that must happen where the scope is visible.
  const value = await scopes.run(scope, async () => await read());
  return {
    value,
    degraded: scope.failed || scope.pending > 0,
    slow: now() - started >= CORPUS_READ_SLOW_MS,
  };
}

class NotCached<T> extends Error {
  declare readonly result: CorpusReadRun<T>;
  constructor(result: CorpusReadRun<T>) {
    super("corpus read not cached");
    // Not enumerable: Next logs this error when a stale entry fails to
    // refresh, and the log line must not carry the whole page's data.
    Object.defineProperty(this, "result", { value: result, enumerable: false });
  }
}

export interface CorpusReadOptions<T> {
  revalidate: number;
  /** The jurisdiction the read belongs to, for its tag. */
  jurisdiction?: string;
  /** A value that must not be cached even when every read answered. */
  cacheable?: (value: T) => boolean;
}

/**
 * One cached corpus read. `key` names the read and its arguments (a
 * citation path, a page number); `read` must depend on nothing else.
 * A degraded or slow result is returned but not cached; an error is thrown
 * as before and not cached.
 */
export async function corpusRead<T>(
  key: string[],
  read: () => Promise<T>,
  options: CorpusReadOptions<T>
): Promise<CorpusReadResult<T>> {
  const cached = unstable_cache(
    async (): Promise<T> => {
      const result = await withCorpusReads(read);
      if (
        result.degraded ||
        result.slow ||
        (options.cacheable && !options.cacheable(result.value))
      ) {
        throw new NotCached(result);
      }
      return result.value;
    },
    [CACHE_VERSION, ...key],
    {
      revalidate: options.revalidate,
      tags: options.jurisdiction
        ? [CORPUS_PAGE_TAG, corpusJurisdictionTag(options.jurisdiction)]
        : [CORPUS_PAGE_TAG],
    }
  );
  try {
    return { value: await cached(), degraded: false };
  } catch (error) {
    if (error instanceof NotCached) {
      const { value, degraded } = error.result as CorpusReadRun<T>;
      return { value, degraded };
    }
    throw error;
  }
}

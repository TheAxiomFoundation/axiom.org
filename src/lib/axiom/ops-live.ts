/**
 * /ops reads the database at request time. When the database does not
 * answer, the page must not wait for it: every read stops after
 * OPS_DB_TIMEOUT_MS, and after one such failure the reads of the next
 * OPS_DB_RETRY_MS fail at once (so a page of serial reads, or the next tab,
 * does not wait again). The page then shows the last good copy this server
 * holds, with its time, or one line that says the database is not reachable.
 */

/** How long one database read may take before /ops stops waiting for it. */
export const OPS_DB_TIMEOUT_MS = 4_000;

/** After the database did not answer, how long reads skip it and fail at once. */
export const OPS_DB_RETRY_MS = 30_000;

/** The start of every error that means the database did not answer. */
export const DB_UNREACHABLE = "live database not reachable";

let unreachableUntil = 0;

/** True while reads skip the database after it did not answer. */
export function dbSkipped(now = Date.now()): boolean {
  return now < unreachableUntil;
}

/** The database did not answer (timeout, network error, 5xx): skip it for a while. */
export function markDbUnreachable(now = Date.now()): void {
  unreachableUntil = now + OPS_DB_RETRY_MS;
}

/**
 * An HTTP status that means the database (or the proxy in front of it) did
 * not answer: a gateway error (502, 503, 504), Cloudflare's 520-527 (522: the
 * origin did not answer) or a request timeout. A plain 500 is PostgREST
 * answering about one query, not an outage.
 */
export function isUnreachableStatus(status: number): boolean {
  return status === 408 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 527);
}

/** True for an error text that says the database did not answer, not that a table is empty or missing. */
export function isUnreachable(error: string | null | undefined): boolean {
  return !!error && error.includes(DB_UNREACHABLE);
}

interface Saved {
  value: unknown;
  at: number;
}

/** Last good copies, newest last; a few keys only (one per tab and scope). */
const lastGood = new Map<string, Saved>();
const MAX_SAVED = 24;

/** Tests: forget the saved copies and the skip window. */
export function resetOpsLive(): void {
  lastGood.clear();
  unreachableUntil = 0;
}

export interface OpsRead<T> {
  /** The live value, else the last good copy, else the failed read's own value. */
  value: T;
  /** When the last good copy was read; null for a live value. */
  savedAt: number | null;
  /** The database did not answer (with or without a saved copy). */
  down: boolean;
}

/**
 * Run one /ops read. `failed` names the error the read's result carries
 * (the data functions return their errors rather than throw). A read that
 * succeeds is kept as the key's last good copy; a read that fails because
 * the database did not answer returns that copy instead, when there is one.
 * Other errors (a missing table, a bad answer) pass through unchanged.
 */
export async function opsRead<T>(
  key: string,
  read: () => Promise<T>,
  failed: (value: T) => string | null | undefined,
  now: () => number = Date.now
): Promise<OpsRead<T>> {
  let value: T;
  let error: string | null | undefined;
  try {
    value = await read();
    error = failed(value);
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
    if (!isUnreachable(error)) throw thrown;
    const saved = lastGood.get(key);
    if (saved) return { value: saved.value as T, savedAt: saved.at, down: true };
    throw thrown;
  }
  if (!error) {
    lastGood.delete(key);
    lastGood.set(key, { value, at: now() });
    while (lastGood.size > MAX_SAVED) lastGood.delete(lastGood.keys().next().value as string);
    return { value, savedAt: null, down: false };
  }
  if (!isUnreachable(error)) return { value, savedAt: null, down: false };
  const saved = lastGood.get(key);
  return saved ? { value: saved.value as T, savedAt: saved.at, down: true } : { value, savedAt: null, down: true };
}

/** The one meta line for a tab that shows a saved copy, or null for live data. */
export function savedNote(reads: Array<Pick<OpsRead<unknown>, "savedAt" | "down">>): string | null {
  const times = reads.filter((r) => r.down && r.savedAt != null).map((r) => r.savedAt as number);
  if (!times.length) return null;
  return `Data from ${formatUtc(Math.min(...times))}; ${DB_UNREACHABLE}`;
}

/** The one line for a tab whose read failed and has no saved copy. */
export const NO_SAVED_COPY = "Live database not reachable, and this server has no saved copy yet. Reload in a minute.";

function formatUtc(ms: number): string {
  const d = new Date(ms);
  const month = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${month} ${d.getUTCDate()}, ${hh}:${mm} UTC`;
}

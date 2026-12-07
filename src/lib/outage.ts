/**
 * Shared vocabulary for "a backend we depend on did not answer".
 *
 * Every surface a visitor can reach during a database or API outage (law
 * pages, the app, /ops, API URLs opened in a browser) says it the same way:
 * one headline ("We’re doing some maintenance"), one short sentence, a
 * retry, and one small reference line for support. The reference carries an HTTP
 * status, an error code and a request id, each checked against a narrow
 * pattern, so a response body, a URL with a key in it or a stack trace can
 * never reach the screen through it.
 */

/** Seconds a crawler or client is asked to wait before it asks again. */
export const RETRY_AFTER_SECONDS = 120;

export interface OutageReference {
  status?: number | null;
  code?: string | null;
  requestId?: string | null;
  /** Next.js error digest (a hash of a server error, never its text). */
  digest?: string | null;
}

const CODE_RE = /^[a-z][a-z0-9_.-]{0,63}$/i;
const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const DIGEST_RE = /^[A-Za-z0-9_-]{1,40}$/;

function safe(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

function safeStatus(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : null;
}

/**
 * "HTTP 503 · mirror_unavailable · request req_123", or null when nothing
 * safe is known. Anything that does not match its pattern is dropped.
 */
export function formatOutageReference(reference: OutageReference | null | undefined): string | null {
  if (!reference) return null;
  const status = safeStatus(reference.status);
  const code = safe(reference.code, CODE_RE);
  const requestId = safe(reference.requestId, REQUEST_ID_RE);
  const digest = safe(reference.digest, DIGEST_RE);
  const parts = [
    status != null ? `HTTP ${status}` : null,
    code,
    requestId ? `request ${requestId}` : null,
    digest ? `ref ${digest}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * The HTTP status inside a server-side error sentence such as
 * "Supabase returned 522 for encodings.encoding_runs". Only the number is
 * kept; the rest of the sentence (table names, URLs) is not shown.
 */
export function statusFromMessage(message: string | null | undefined): number | null {
  if (!message) return null;
  const match = /\b(?:returned|status|HTTP)\s*\(?(\d{3})\b/i.exec(message);
  return match ? safeStatus(Number(match[1])) : null;
}

/**
 * The reference that a JSON error body can safely give: the error code
 * (`{error: {code}}` from the API, or a bare code string such as
 * `{error: "encoding_unavailable"}`) and a request id. Messages are ignored.
 */
export function referenceFromErrorBody(status: number, body: unknown, requestIdHeader?: string | null): OutageReference {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const error = record.error;
  const code =
    error && typeof error === "object"
      ? (error as Record<string, unknown>).code
      : error;
  const meta = record.meta && typeof record.meta === "object" ? (record.meta as Record<string, unknown>) : {};
  return {
    status,
    code: safe(code, CODE_RE),
    requestId: safe(meta.request_id, REQUEST_ID_RE) ?? safe(requestIdHeader ?? null, REQUEST_ID_RE),
  };
}

/**
 * Seconds before a visitor's repeated "Try again" is allowed (0 = the first
 * retry): 0, then 2, 4, 8, 16 and at most 30 s, so pressing the button again
 * and again does not add load to a service that is already down.
 */
export function retryDelaySeconds(attempt: number): number {
  if (attempt <= 0) return 0;
  return Math.min(30, 2 ** attempt);
}

/**
 * Seconds before the next quiet automatic retry after `failures` failed
 * attempts: 15, 30, 60, 120, then every 5 minutes.
 */
export function autoRetryDelaySeconds(failures: number): number {
  return Math.min(300, 15 * 2 ** Math.max(0, failures));
}

/** True when the request comes from a browser that asks for a page. */
export function acceptsHtml(accept: string | null | undefined): boolean {
  return typeof accept === "string" && /\btext\/html\b/i.test(accept);
}

/**
 * Best-effort abuse protection for the public run endpoint: every
 * request triggers a hosted calculation. Per-instance state
 * (Fluid Compute reuses instances), not a distributed limiter — the
 * goal is blunting accidental loops and casual abuse, not surviving
 * a determined attack. Lives outside route.ts because Next route
 * modules only permit handler/config exports.
 */

const RATE_LIMIT_WINDOW_MS = 60_000;
// One run can take more than ten requests: when a rule can't be traced, the
// page asks again in parts.
const RATE_LIMIT_MAX_REQUESTS = 40;
const rateBuckets = new Map<string, number[]>();

/** Test hook: module-level state must reset between tests. */
export function _resetRunRouteState() {
  rateBuckets.clear();
}

export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}

export function isRateLimited(key: string): boolean {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) ?? []).filter(
    (at) => now - at < RATE_LIMIT_WINDOW_MS
  );
  if (rateBuckets.size > 1024) rateBuckets.clear();
  if (bucket.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateBuckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  rateBuckets.set(key, bucket);
  return false;
}

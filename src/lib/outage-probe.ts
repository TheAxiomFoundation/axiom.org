import { NAVIGATION_NODES_VIEW } from "@/lib/axiom/navigation-index/table";
import { supabaseHeaders } from "@/lib/supabase-headers";

/**
 * Is the corpus database answering? Used only by the proxy, to give a
 * crawler a real 503 with Retry-After for a law page during an outage: a
 * Next.js page cannot set that status itself (the law route streams its
 * loading skeleton first, which commits 200).
 *
 * The answer never waits on the network. The proxy reads the last probe
 * result and, when that is stale, starts a new probe in the background
 * (waitUntil). A probe is one HEAD read of one navigation row with a short
 * timeout. Only a 5xx answer, a timeout or a network failure counts as
 * down; any other answer counts as up, so a misconfiguration can never
 * take law pages offline for crawlers.
 */

const PROBE_TIMEOUT_MS = 2500;
/** How long a result stands before the next request starts a new probe. */
const UP_FRESH_MS = 30_000;
const DOWN_FRESH_MS = 10_000;

interface ProbeState {
  down: boolean;
  at: number;
}

let state: ProbeState | null = null;
let inflight: Promise<void> | null = null;

/** Test hook. */
export function _resetOutageProbe() {
  state = null;
  inflight = null;
}

export async function probeCorpusDown(
  fetchImpl: typeof fetch = fetch,
  env: { url?: string; key?: string } = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  },
): Promise<boolean> {
  const base = (env.url ?? "").replace(/\/$/, "");
  if (!/^https?:\/\//.test(base) || !env.key) return false;
  try {
    const response = await fetchImpl(
      `${base}/rest/v1/${NAVIGATION_NODES_VIEW}?select=path&limit=1`,
      {
        method: "HEAD",
        headers: {
          ...supabaseHeaders(env.key, "authorization"),
          "accept-profile": "corpus",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      },
    );
    return response.status >= 500;
  } catch {
    return true;
  }
}

/**
 * The last known answer, without waiting. `schedule` keeps a background
 * probe alive past the response (NextFetchEvent.waitUntil).
 */
export function corpusLooksDown(
  now: number,
  schedule: (work: Promise<unknown>) => void,
  probe: () => Promise<boolean> = () => probeCorpusDown(),
): boolean {
  const fresh = state && now - state.at < (state.down ? DOWN_FRESH_MS : UP_FRESH_MS);
  if (!fresh && !inflight) {
    inflight = probe()
      .then((down) => {
        state = { down, at: Date.now() };
      })
      .catch(() => {
        state = { down: false, at: Date.now() };
      })
      .finally(() => {
        inflight = null;
      });
    schedule(inflight);
  }
  // A down result stands until a newer probe says up: a stale one has
  // already started that probe, and on a quiet instance expiring it would
  // hand the next crawler a 200 error page instead.
  return Boolean(state?.down);
}

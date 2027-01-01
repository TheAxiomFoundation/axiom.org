import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A Data Cache stand-in with the semantics the guards rely on: a value is
// kept per key, and a callback that throws keeps nothing.
const cacheStore = vi.hoisted(() => new Map<string, unknown>());
const cacheCalls = vi.hoisted(() => [] as Array<{ key: string[]; tags?: string[]; revalidate?: number | false }>);
const cacheErrors = vi.hoisted(() => [] as unknown[]);
vi.mock("next/cache", () => ({
  unstable_cache:
    <T,>(fn: () => Promise<T>, key: string[], options: { tags?: string[]; revalidate?: number | false }) =>
    async () => {
      cacheCalls.push({ key, ...options });
      const id = JSON.stringify(key);
      if (cacheStore.has(id)) return cacheStore.get(id) as T;
      let value: T;
      try {
        value = await fn();
      } catch (error) {
        cacheErrors.push(error);
        throw error;
      }
      cacheStore.set(id, value);
      return value;
    },
}));

import { inspect } from "node:util";
import { clientFetch } from "@/lib/supabase";
import {
  CORPUS_PAGE_TAG,
  CORPUS_READ_SLOW_MS,
  corpusRead,
  corpusReadFetch,
  withCorpusReads,
} from "./corpus-read";
import { DB_UNREACHABLE, OPS_DB_RETRY_MS, OPS_DB_TIMEOUT_MS, dbSkipped, resetOpsLive } from "./ops-live";
import { indexHoldsNothing } from "./section-encoding";

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fetch that never answers until its signal aborts, like a database behind a 522. */
function hangingFetch() {
  return vi.fn(
    (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })
  );
}

/** A client like the site's, on the fetch the site gives its clients. */
const client = createClient("https://db.example.test", "anon-key", {
  auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  global: { fetch: clientFetch },
  db: { schema: "corpus" },
});

beforeEach(() => {
  cacheStore.clear();
  cacheCalls.length = 0;
  cacheErrors.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("corpus read fetch", () => {
  it("installs itself as the Supabase clients' server fetch", async () => {
    const fetchMock = vi.fn(async () => json([{ citation_path: "us/statute/26/21" }]));
    vi.stubGlobal("fetch", fetchMock);
    const { value, degraded } = await withCorpusReads(() =>
      client.from("current_provisions").select("*").eq("citation_path", "us/statute/26/21")
    );
    expect(value.data).toEqual([{ citation_path: "us/statute/26/21" }]);
    expect(degraded).toBe(false);
    // Inside a corpus read every request carries the timeout signal.
    expect(fetchMock.mock.calls[0]).toHaveLength(2);
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toHaveProperty("signal");
  });

  it("leaves reads outside a corpus read unchanged", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const init = { headers: { a: "b" } };
    await corpusReadFetch("https://db.example.test/rest/v1/x", init);
    expect(fetchMock).toHaveBeenCalledWith("https://db.example.test/rest/v1/x", init);
  });

  it("stops a read after OPS_DB_TIMEOUT_MS and does not retry it; one slow read does not skip the database", async () => {
    vi.useFakeTimers();
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);

    const pending = withCorpusReads(() =>
      client.from("current_provisions").select("*").eq("citation_path", "us/statute/26/21")
    );
    // The client resolves its auth token before the request starts.
    await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS + 100);
    const { value, degraded } = await pending;
    expect(value.error?.message).toContain(DB_UNREACHABLE);
    expect(degraded).toBe(true);
    // postgrest-js retries a GET after a network error; a read that got
    // no answer is not asked three more times.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dbSkipped()).toBe(false);
  });

  it("skips the database after two timeouts in a row, then asks again after the window", async () => {
    vi.useFakeTimers();
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);

    const pending = withCorpusReads(() =>
      Promise.all([client.from("current_provisions").select("*"), client.from("current_navigation_nodes").select("*")])
    );
    await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS + 100);
    expect((await pending).degraded).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // The next read of any render fails at once, without a request.
    expect(dbSkipped()).toBe(true);
    const next = await withCorpusReads(() => client.from("current_navigation_nodes").select("*"));
    expect(next.degraded).toBe(true);
    expect(next.value.error?.message).toContain(DB_UNREACHABLE);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(OPS_DB_RETRY_MS);
    expect(dbSkipped()).toBe(false);
  });

  it("in a hang where every caller gives up first, the second fetch abort starts the window", async () => {
    // Read timeouts that fire when the test says so.
    const timeouts: AbortController[] = [];
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      const controller = new AbortController();
      timeouts.push(controller);
      return controller.signal;
    });
    const fire = async () => {
      timeouts.shift()?.abort(new DOMException("timed out", "TimeoutError"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    // A page view: its caller stops waiting (its own 1.2-4 s limit) and
    // uses a fallback before the fetch abort, so the unit returns first.
    const pageView = () =>
      withCorpusReads(async () => {
        void client.from("current_provisions").select("*").then(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return "fallback";
      });
    try {
      expect((await pageView()).degraded).toBe(true);
      expect((await pageView()).degraded).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await fire();
      expect(dbSkipped()).toBe(false);
      await fire();
      expect(dbSkipped()).toBe(true);

      // The next page view makes no database request.
      const next = await withCorpusReads(() => client.from("current_navigation_nodes").select("*"));
      expect(next.degraded).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("ends both reads of the question to the rule index with the wait for them, and counts neither as a timeout", async () => {
    vi.useFakeTimers();
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const asked = withCorpusReads(() => indexHoldsNothing(["us/statute/26/21"]));
    await vi.advanceTimersByTimeAsync(1_100);
    expect((await asked).value).toBe(false);
    expect(fetchMock.mock.calls.map(([, init]) => init?.signal?.aborted)).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
    expect(dbSkipped()).toBe(false);
  });

  it("does not retry a network error either", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { value, degraded } = await withCorpusReads(() => client.from("current_provisions").select("*"));
    expect(value.error).not.toBeNull();
    expect(degraded).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dbSkipped()).toBe(true);
  });

  it("calls a gateway error degraded and unreachable, another error status degraded only, and the 406 of a single row an answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "origin" }, 522)));
    expect((await withCorpusReads(() => client.from("current_provisions").select("*"))).degraded).toBe(true);
    expect(dbSkipped()).toBe(true);

    resetOpsLive();
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "statement timeout" }, 500)));
    expect((await withCorpusReads(() => client.from("current_provisions").select("*"))).degraded).toBe(true);
    expect(dbSkipped()).toBe(false);

    // A 401 or 403 (a key or grant problem) would otherwise cache empty lists.
    for (const status of [400, 401, 403, 406, 429]) {
      vi.stubGlobal("fetch", vi.fn(async () => json({ message: "bad" }, status)));
      expect((await withCorpusReads(() => client.from("current_provisions").select("*"))).degraded).toBe(true);
      expect(dbSkipped()).toBe(false);
    }

    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "no rows" }, 406)));
    expect((await withCorpusReads(() => client.from("current_provisions").select("*").single())).degraded).toBe(false);
  });

  // PostgREST answers "no row" with 200 or 406. A 404 is a table it doesn't
  // know, or a gateway; the client reads an empty one as a success.
  it.each([
    ["a 404 with an error body", () => json({ code: "PGRST205", message: "schema cache" }, 404)],
    ["a 404 with an empty body", () => new Response("", { status: 404 })],
    ["a 404 with an empty list", () => json([], 404)],
    ["a success with an empty body", () => new Response("", { status: 200 })],
    ["a success without content", () => new Response(null, { status: 204 })],
    ["a success with a null", () => json(null)],
    ["an object in place of a list", () => json({ message: "ok" })],
    ["a list that is cut off", () => new Response('[{"id":', { status: 200 })],
    ["a part of a list", () => json([], 206)],
    ["an empty list beside a total of rows", () => Response.json([], { headers: { "content-range": "*/2" } })],
  ])("reports %s as a failed read", async (_, answer) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer()));
    const { value, degraded } = await withCorpusReads(() =>
      client.from("current_provisions").select("*").eq("id", "x").maybeSingle()
    );
    expect(value.error).not.toBeNull();
    expect(degraded).toBe(true);
    expect(dbSkipped()).toBe(false);
  });

  it("takes one object for the answer where the client asked for one row", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "x" })));
    const { value, degraded } = await withCorpusReads(() =>
      client.from("current_provisions").select("*").eq("id", "x").single()
    );
    expect(value.data).toEqual({ id: "x" });
    expect(degraded).toBe(false);
  });

  it("takes a part of a list for the answer where the client asked for the count", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json([{ id: "x" }], { status: 206, headers: { "content-range": "0-0/7" } })
      )
    );
    const { value, degraded } = await withCorpusReads(() =>
      client.from("current_provisions").select("id", { count: "exact" }).range(0, 0)
    );
    expect(value).toMatchObject({ data: [{ id: "x" }], count: 7 });
    expect(degraded).toBe(false);
  });

  it.each([
    ["rows without a count", [{ id: "x" }], "0-0/*"],
    ["an empty list without a count", [], "*/*"],
    ["an empty list of none", [], "*/0"],
  ])("takes %s for the answer", async (_, rows, range) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(rows, { headers: { "content-range": range } })));
    const { value, degraded } = await withCorpusReads(() => client.from("current_provisions").select("id"));
    expect(value).toMatchObject({ data: rows, error: null });
    expect(degraded).toBe(false);
  });

  it("takes a count, which has no body, for an answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200, headers: { "content-range": "*/7" } }))
    );
    const { value, degraded } = await withCorpusReads(() =>
      client.from("current_provisions").select("id", { count: "exact", head: true })
    );
    expect(value).toMatchObject({ count: 7, error: null });
    expect(degraded).toBe(false);
  });

  it("counts a read that the caller stopped waiting for as failed", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const { degraded } = await withCorpusReads(async () => {
      void client.from("current_provisions").select("*").then(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return null;
    });
    expect(degraded).toBe(true);
  });
});

describe("withCorpusReads", () => {
  it("calls a run as long as the shortest fallback wait slow, not degraded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const read = () => client.from("current_provisions").select("*");
    const clock = (elapsed: number) => {
      const times = [0, elapsed];
      return () => times.shift() ?? elapsed;
    };
    expect(await withCorpusReads(read, clock(CORPUS_READ_SLOW_MS - 1))).toMatchObject({ degraded: false, slow: false });
    expect(await withCorpusReads(read, clock(CORPUS_READ_SLOW_MS))).toMatchObject({ degraded: false, slow: true });
  });
});

describe("corpusRead", () => {
  it("caches a result whose reads all answered, per key, with the corpus tags", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([{ citation_path: "us/statute/26/21" }])));
    const read = vi.fn(async () => (await client.from("current_provisions").select("*")).data);
    const options = { revalidate: 86_400, jurisdiction: "us" };

    const first = await corpusRead(["resolve", "us/statute/26/21"], read, options);
    const second = await corpusRead(["resolve", "us/statute/26/21"], read, options);
    expect(first).toEqual({ value: [{ citation_path: "us/statute/26/21" }], degraded: false });
    expect(second).toEqual(first);
    expect(read).toHaveBeenCalledTimes(1);
    expect(cacheCalls[0].tags).toEqual([CORPUS_PAGE_TAG, `${CORPUS_PAGE_TAG}:us`]);
    expect(cacheCalls[0].revalidate).toBe(86_400);
    expect(cacheCalls[0].key.slice(1)).toEqual(["resolve", "us/statute/26/21"]);

    await corpusRead(["resolve", "us/statute/26/32"], read, options);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("returns a result built while the database did not answer, and does not cache it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 522)));
    // The page's own fallback turns the failed read into "no provision".
    const read = vi.fn(async () => (await client.from("current_provisions").select("*")).data ?? null);

    const outage = await corpusRead(["resolve", "us/statute/26/21"], read, { revalidate: 60 });
    expect(outage).toEqual({ value: null, degraded: true });
    expect(cacheStore.size).toBe(0);

    // Once the database answers again, the page reads and caches the answer.
    resetOpsLive();
    vi.stubGlobal("fetch", vi.fn(async () => json([{ citation_path: "us/statute/26/21" }])));
    const healed = await corpusRead(["resolve", "us/statute/26/21"], read, { revalidate: 60 });
    expect(healed).toEqual({ value: [{ citation_path: "us/statute/26/21" }], degraded: false });
    expect(cacheStore.size).toBe(1);
  });

  it("returns a slow result as good but does not cache it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(0).mockReturnValueOnce(CORPUS_READ_SLOW_MS);
    const read = vi.fn(async () => (await client.from("current_provisions").select("*")).data);
    expect(await corpusRead(["resolve", "us"], read, { revalidate: 60 })).toEqual({ value: [], degraded: false });
    expect(cacheStore.size).toBe(0);
    now.mockRestore();
  });

  it("keeps the page data out of the error Next logs for an uncached result", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 522)));
    const big = "x".repeat(10_000);
    const read = vi.fn(async () => ({ big, rows: (await client.from("current_provisions").select("*")).data }));
    expect((await corpusRead(["resolve", "us"], read, { revalidate: 60 })).value.big).toBe(big);
    expect(cacheErrors).toHaveLength(1);
    const error = cacheErrors[0] as object;
    expect(Object.keys(error)).not.toContain("result");
    expect(inspect(error)).not.toContain(big);
  });

  it("does not cache a value the caller marks uncacheable", async () => {
    const read = vi.fn(async () => "unavailable" as const);
    const options = { revalidate: 60, cacheable: (value: string) => value !== "unavailable" };
    expect(await corpusRead(["browse", "us"], read, options)).toEqual({ value: "unavailable", degraded: false });
    await corpusRead(["browse", "us"], read, options);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("throws a read's own error as before and caches nothing", async () => {
    const read = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(corpusRead(["browse", "us"], read, { revalidate: 60 })).rejects.toThrow("boom");
    expect(cacheStore.size).toBe(0);
  });
});

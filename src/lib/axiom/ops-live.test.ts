import { afterEach, describe, expect, it, vi } from "vitest";
import { readSupabaseRows, type SupabaseRestConfig } from "@/lib/corpus-status";
import { readBundleSummaries } from "./program-bundles-data";
import {
  DB_UNREACHABLE,
  dbSkipped,
  isUnreachable,
  NO_SAVED_COPY,
  OPS_DB_RETRY_MS,
  OPS_DB_TIMEOUT_MS,
  opsRead,
  savedNote,
} from "./ops-live";

const config: SupabaseRestConfig = { url: "https://example.supabase.co", anonKey: "anon-key" };

function jsonResponse(value: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => value } as Response;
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("readSupabaseRows timeout", () => {
  it("stops waiting after OPS_DB_TIMEOUT_MS; one slow read does not skip the database", async () => {
    vi.useFakeTimers();
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);

    const first = readSupabaseRows(config, "encodings", "pipeline_attempts", {}).catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
    const error = await first;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(`${DB_UNREACHABLE}: no answer within 4 s for encodings.pipeline_attempts`);
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);

    // One slow read: the next read still asks the database.
    expect(dbSkipped()).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([{ id: 1 }])));
    await expect(readSupabaseRows(config, "encodings", "program_bundles", {}, { fresh: true })).resolves.toEqual([{ id: 1 }]);

    // A fresh answer between two timeouts: they are not in a row.
    vi.stubGlobal("fetch", hangingFetch());
    const again = readSupabaseRows(config, "encodings", "pipeline_attempts", {}).catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
    await again;
    expect(dbSkipped()).toBe(false);
  });

  it("skips the database after two timeouts in a row, then asks again after the window", async () => {
    vi.useFakeTimers();
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < 2; i++) {
      const read = readSupabaseRows(config, "encodings", "pipeline_attempts", {}).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
      await read;
    }
    expect(dbSkipped()).toBe(true);
    // The next read does not wait again: it fails before any fetch.
    await expect(readSupabaseRows(config, "encodings", "program_bundles", {})).rejects.toThrow(DB_UNREACHABLE);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After the retry window it asks the database again.
    await vi.advanceTimersByTimeAsync(OPS_DB_RETRY_MS);
    expect(dbSkipped()).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([{ id: 1 }])));
    await expect(readSupabaseRows(config, "encodings", "program_bundles", {})).resolves.toEqual([{ id: 1 }]);
  });

  it("does not let a cached read reset the count: timeout, cache hit, timeout starts the window", async () => {
    vi.useFakeTimers();
    const timeout = async () => {
      vi.stubGlobal("fetch", hangingFetch());
      const read = readSupabaseRows(config, "encodings", "pipeline_attempts", {}).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
      await read;
    };
    await timeout();
    // A read that may come from the Data Cache (not fresh) answers.
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([{ id: 1 }])));
    await expect(readSupabaseRows(config, "encodings", "program_bundles", {})).resolves.toEqual([{ id: 1 }]);
    await timeout();
    expect(dbSkipped()).toBe(true);
  });

  it("lets a fresh answer reset the count", async () => {
    vi.useFakeTimers();
    const timeout = async () => {
      vi.stubGlobal("fetch", hangingFetch());
      const read = readSupabaseRows(config, "encodings", "pipeline_attempts", {}).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
      await read;
    };
    await timeout();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    await readSupabaseRows(config, "encodings", "program_bundles", {}, { fresh: true });
    await timeout();
    expect(dbSkipped()).toBe(false);
  });

  it("lets a caller wait longer than the default", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hangingFetch());
    const read = readSupabaseRows(config, "corpus", "releases", {}, { fresh: true, timeoutMs: 15_000 }).catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(OPS_DB_TIMEOUT_MS);
    let settled = false;
    void read.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000 - OPS_DB_TIMEOUT_MS);
    expect(((await read) as Error).message).toBe(`${DB_UNREACHABLE}: no answer within 15 s for corpus.releases`);
  });

  it("skips the database at once after a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));
    await expect(readSupabaseRows(config, "encodings", "program_bundles", {})).rejects.toThrow(DB_UNREACHABLE);
    expect(dbSkipped()).toBe(true);
  });

  it("calls a gateway error (a Cloudflare 522) unreachable, but not a 404, 400 or 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 404)));
    const missing = await readSupabaseRows(config, "encodings", "program_bundles", {}).catch((e: Error) => e.message);
    expect(missing).toBe("Supabase returned 404 for encodings.program_bundles");
    expect(isUnreachable(missing as string)).toBe(false);
    expect(dbSkipped()).toBe(false);

    // PostgREST's own 500 is an answer about one query, not an outage.
    for (const status of [400, 500]) {
      vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, status)));
      await expect(readSupabaseRows(config, "encodings", "program_bundles", {})).rejects.toThrow(`Supabase returned ${status} for`);
      expect(dbSkipped()).toBe(false);
    }

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 522)));
    const down = await readSupabaseRows(config, "encodings", "program_bundles", {}).catch((e: Error) => e.message);
    expect(down).toBe(`${DB_UNREACHABLE}: Supabase returned 522 for encodings.program_bundles`);
    expect(dbSkipped()).toBe(true);
  });

  it("does not call an answer that is not JSON an outage", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") }) as Response));
    await expect(readSupabaseRows(config, "encodings", "program_bundles", {})).rejects.toThrow(/JSON|Unexpected/);
    expect(dbSkipped()).toBe(false);
  });
});

describe("opsRead", () => {
  const ok = { rows: [1, 2], error: null as string | null };
  const down = { rows: [] as number[], error: `${DB_UNREACHABLE}: Supabase returned 522 for encodings.x` };

  it("keeps a live read and returns it when the database stops answering", async () => {
    const live = await opsRead("k", async () => ok, (r) => r.error, () => Date.UTC(2026, 11, 7, 14, 5));
    expect(live).toEqual({ value: ok, savedAt: null, down: false });

    const saved = await opsRead("k", async () => down, (r) => r.error);
    expect(saved).toEqual({ value: ok, savedAt: Date.UTC(2026, 11, 7, 14, 5), down: true });
    expect(savedNote([live, saved])).toBe("We’re doing some maintenance. Showing the last saved data, from Dec 7, 14:05 UTC.");
  });

  it("says unreachable, not empty, when there is no saved copy", async () => {
    const read = await opsRead("none", async () => down, (r) => r.error);
    expect(read).toEqual({ value: down, savedAt: null, down: true });
    expect(savedNote([read])).toBeNull();
    expect(NO_SAVED_COPY).toBe("We’re doing some maintenance. Please try again in a few minutes.");
  });

  it("passes other errors through without the saved copy", async () => {
    await opsRead("k2", async () => ok, (r) => r.error);
    const missing = { rows: [], error: "Supabase returned 400 for encodings.x" };
    expect(await opsRead("k2", async () => missing, (r) => r.error)).toEqual({ value: missing, savedAt: null, down: false });
  });

  it("falls back on a thrown unreachable error and rethrows others", async () => {
    await opsRead("k3", async () => ok, (r) => r.error, () => 1);
    const failing = (message: string) => async (): Promise<typeof ok> => {
      throw new Error(message);
    };
    const thrown = await opsRead("k3", failing(down.error), (r) => r.error);
    expect(thrown).toEqual({ value: ok, savedAt: 1, down: true });
    await expect(opsRead("k3", failing("bug"), (r) => r.error)).rejects.toThrow("bug");
    await expect(opsRead("k4", failing(down.error), (r) => r.error)).rejects.toThrow(DB_UNREACHABLE);
  });
});

describe("readBundleSummaries: empty is not unreachable", () => {
  it("tells an empty or missing table from a database that does not answer", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", config.url);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", config.anonKey);

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    expect(await readBundleSummaries()).toEqual({ bundles: [], error: null });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "not found" }, 404)));
    expect(await readBundleSummaries()).toEqual({ bundles: [], error: null });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 522)));
    const down = await readBundleSummaries();
    expect(down.bundles).toEqual([]);
    expect(isUnreachable(down.error)).toBe(true);
  });
});

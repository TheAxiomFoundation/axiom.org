// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GitHubHttpError,
  GitHubRateLimited,
  MAX_CONCURRENT,
  githubClientStats,
  githubGraphql,
  githubJson,
} from "./client";

const TREE_URL = "https://api.github.com/repos/TheAxiomFoundation/rulespec-us/git/trees/main:us?recursive=1";

function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 304 ? null : JSON.stringify(body), { status, headers });
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.[name];
}

beforeEach(() => {
  vi.stubEnv("AXIOM_GITHUB_APP_ID", "");
  vi.stubEnv("AXIOM_GITHUB_APP_PRIVATE_KEY", "");
  vi.stubEnv("AXIOM_GITHUB_TOKEN", "personal-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("githubJson", () => {
  it("makes one upstream call for a storm of reads of the same URL", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetchMock = vi.fn(async () => {
      await gate;
      return reply({ tree: [] }, 200, { etag: '"t1"' });
    });
    vi.stubGlobal("fetch", fetchMock);

    const storm = Array.from({ length: 200 }, () => githubJson(TREE_URL, { maxAgeMs: 60_000 }));
    // Let the first read reach fetch before it answers.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    await Promise.all(storm);
    // And a second storm inside the freshness window: no call at all.
    await Promise.all(Array.from({ length: 200 }, () => githubJson(TREE_URL, { maxAgeMs: 60_000 })));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(githubClientStats().memoryHits).toBe(200);
  });

  it("never has more than MAX_CONCURRENT requests in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight -= 1;
        return reply({ ok: true });
      })
    );
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => githubJson(`https://api.github.com/repos/o/r/actions/runs?page=${i}`))
    );
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT);
    expect(peak).toBeGreaterThan(0);
  });

  it("lets no queued request out after a rate-limit answer", async () => {
    const reset = Math.floor(Date.now() / 1000) + 600;
    const fetchMock = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return reply({ message: "API rate limit exceeded" }, 403, {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(reset),
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const reads = Array.from({ length: 40 }, (_, i) =>
      githubJson(`https://api.github.com/repos/o/r/git/trees/t${i}`).catch((error: unknown) => error)
    );
    const results = await Promise.all(reads);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(MAX_CONCURRENT);
    expect(results.filter((r) => r instanceof GitHubRateLimited).length).toBeGreaterThanOrEqual(40 - MAX_CONCURRENT);
  });

  it("keeps the concurrency limit when a finished request wakes a waiter", async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return reply({ url: String(input) });
    });
    vi.stubGlobal("fetch", fetchMock);
    // Each finished read starts a follow-up read at once (a paginated caller).
    await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        await githubJson(`https://api.github.com/repos/o/r/pulls?page=${i}`);
        await githubJson(`https://api.github.com/repos/o/r/pulls?page=${i}&next=1`);
      })
    );
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT);
  });

  it("does not stop core reads for a search-API limit", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        reply({ message: "API rate limit exceeded" }, 403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-resource": "search",
        })
      )
      .mockResolvedValueOnce(reply({ ok: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(githubJson("https://api.github.com/search/issues?q=x")).rejects.toBeInstanceOf(GitHubHttpError);
    expect(githubClientStats().blockedUntil).toBe(0);
    expect(await githubJson("https://api.github.com/repos/o/r")).toEqual({ ok: 1 });
  });

  it("revalidates with the ETag and serves the stored answer on 304", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ state: "active" }, 200, { etag: '"w1"' }))
      .mockResolvedValueOnce(reply(null, 304, { etag: '"w1"' }));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://api.github.com/repos/o/r/actions/workflows/a.yml";

    expect(await githubJson(url)).toEqual({ state: "active" });
    expect(await githubJson(url)).toEqual({ state: "active" });

    expect(headerOf(fetchMock.mock.calls[0][1], "If-None-Match")).toBeUndefined();
    expect(headerOf(fetchMock.mock.calls[1][1], "If-None-Match")).toBe('"w1"');
    expect(githubClientStats().notModified).toBe(1);
  });

  it("serves the last good answer on a rate-limit 403 and stops calling until the reset", async () => {
    const reset = Math.floor(Date.now() / 1000) + 600;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ tree: ["good"] }, 200, { etag: '"t1"' }))
      .mockResolvedValue(
        reply({ message: "API rate limit exceeded" }, 403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(reset),
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await githubJson(TREE_URL)).toEqual({ tree: ["good"] });
    expect(await githubJson(TREE_URL)).toEqual({ tree: ["good"] }); // the 403: stale served
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Stopped until the reset: stale for a stored URL, an error for a new one, and no request.
    expect(await githubJson(TREE_URL)).toEqual({ tree: ["good"] });
    await expect(githubJson("https://api.github.com/repos/o/r/contents/x")).rejects.toBeInstanceOf(GitHubRateLimited);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(githubClientStats().blockedUntil).toBe(reset * 1000);
    expect(warn).toHaveBeenCalled();
  });

  it("treats a 403 without rate-limit signs as a plain error: no stop, no stale answer", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ n: 1 }))
      .mockResolvedValueOnce(reply({ message: "Resource not accessible by integration" }, 403))
      .mockResolvedValueOnce(reply({ n: 2 }));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://api.github.com/repos/o/r/actions/workflows/a.yml";
    expect(await githubJson(url)).toEqual({ n: 1 });
    await expect(githubJson(url)).rejects.toBeInstanceOf(GitHubHttpError);
    expect(githubClientStats().blockedUntil).toBe(0);
    expect(await githubJson("https://api.github.com/repos/o/r")).toEqual({ n: 2 });
  });

  it("stops on a secondary-rate-limit 403 named only in the body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ message: "You have exceeded a secondary rate limit" }, 403)));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(githubJson("https://api.github.com/repos/o/r")).rejects.toBeInstanceOf(GitHubHttpError);
    expect(githubClientStats().blockedUntil).toBeGreaterThan(Date.now());
  });

  it("does not serve an answer older than a day in place of a failed read", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-18T00:00:00Z") });
    const fetchMock = vi.fn().mockResolvedValueOnce(reply({ n: 1 })).mockResolvedValue(reply({}, 502));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://api.github.com/repos/o/r";
    expect(await githubJson(url)).toEqual({ n: 1 });
    vi.setSystemTime(new Date("2026-12-18T23:00:00Z"));
    expect(await githubJson(url)).toEqual({ n: 1 });
    vi.setSystemTime(new Date("2026-12-19T01:00:00Z"));
    await expect(githubJson(url)).rejects.toBeInstanceOf(GitHubHttpError);
  });

  it("serves the last good answer on a 5xx and a network error, and throws with nothing stored", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ n: 1 }))
      .mockResolvedValueOnce(reply({}, 502))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(reply({}, 404));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://api.github.com/repos/o/r";
    expect(await githubJson(url)).toEqual({ n: 1 });
    expect(await githubJson(url)).toEqual({ n: 1 });
    expect(await githubJson(url)).toEqual({ n: 1 });
    await expect(githubJson("https://api.github.com/repos/o/missing")).rejects.toBeInstanceOf(GitHubHttpError);
  });

  it("refuses a URL that is not GitHub", async () => {
    await expect(githubJson("https://example.com/x")).rejects.toThrow(/GitHub only/);
  });
});

describe("githubGraphql", () => {
  it("needs a credential", async () => {
    vi.stubEnv("AXIOM_GITHUB_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GH_TOKEN", "");
    await expect(githubGraphql("query { viewer { login } }")).rejects.toThrow(/credential/);
  });

  it("stops after a 403 until the reset", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({}, 403, { "retry-after": "120" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(githubGraphql("query { a }")).rejects.toThrow(/403/);
    await expect(githubGraphql("query { a }")).rejects.toBeInstanceOf(GitHubRateLimited);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

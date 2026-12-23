import { afterEach, describe, expect, it, vi } from "vitest";
import { _resetOutageProbe, corpusLooksDown, probeCorpusDown } from "./outage-probe";

afterEach(() => _resetOutageProbe());

const env = { url: "https://db.example", key: "anon" };
const answering = (status: number) => vi.fn(async () => new Response(null, { status }));

describe("probeCorpusDown", () => {
  it("sends project key headers on the navigation probe", async () => {
    for (const key of ["header.payload.sig", "sb_publishable_test"]) {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null));
      await probeCorpusDown(fetchImpl, { ...env, key });
      expect(fetchImpl.mock.calls[0][1]?.headers).toEqual({
        apikey: key,
        ...(key === "header.payload.sig" && { authorization: `Bearer ${key}` }),
        "accept-profile": "corpus",
      });
    }
  });

  it("counts only 5xx, timeouts and network failures as down", async () => {
    expect(await probeCorpusDown(answering(200) as never, env)).toBe(false);
    expect(await probeCorpusDown(answering(401) as never, env)).toBe(false);
    expect(await probeCorpusDown(answering(522) as never, env)).toBe(true);
    expect(await probeCorpusDown(answering(503) as never, env)).toBe(true);
    expect(await probeCorpusDown(vi.fn(async () => { throw new TypeError("fetch failed"); }) as never, env)).toBe(true);
  });

  it("asks for one navigation row with a HEAD request", async () => {
    const fetchImpl = answering(200);
    await probeCorpusDown(fetchImpl as never, env);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://db.example/rest/v1/current_navigation_nodes?select=path&limit=1");
    expect(init.method).toBe("HEAD");
  });

  it("never reports down without a configured database", async () => {
    const fetchImpl = answering(522);
    expect(await probeCorpusDown(fetchImpl as never, { url: "", key: "" })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("corpusLooksDown", () => {
  it("answers from the last probe without waiting, and probes in the background", async () => {
    const scheduled: Array<Promise<unknown>> = [];
    const probe = vi.fn(async () => true);
    // No result yet: up, and a probe starts.
    expect(corpusLooksDown(0, (work) => scheduled.push(work), probe)).toBe(false);
    expect(probe).toHaveBeenCalledOnce();
    await Promise.all(scheduled);
    // The probe found it down.
    expect(corpusLooksDown(Date.now(), (work) => scheduled.push(work), probe)).toBe(true);
    expect(probe).toHaveBeenCalledOnce();
  });

  it("starts at most one probe at a time", () => {
    const probe = vi.fn(() => new Promise<boolean>(() => {}));
    corpusLooksDown(0, () => {}, probe);
    corpusLooksDown(1, () => {}, probe);
    expect(probe).toHaveBeenCalledOnce();
  });

  it("keeps a down result until a newer probe says up", async () => {
    const scheduled: Array<Promise<unknown>> = [];
    corpusLooksDown(0, (work) => scheduled.push(work), async () => true);
    await Promise.all(scheduled);
    const recovered = vi.fn(async () => false);
    // Ten minutes later: still down while the new probe runs...
    expect(corpusLooksDown(Date.now() + 600_000, (work) => scheduled.push(work), recovered)).toBe(true);
    expect(recovered).toHaveBeenCalledOnce();
    await Promise.all(scheduled);
    // ...and up once it answers.
    expect(corpusLooksDown(Date.now() + 600_000, () => {}, recovered)).toBe(false);
  });

});

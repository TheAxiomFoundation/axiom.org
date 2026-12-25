import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fc from "fast-check";
import { POST } from "./route";
import { _resetIngestRouteState } from "./limiter";

const SUPABASE_URL = "https://example.supabase.co";
/** A database without 20261224120000_live_run_capacity.sql: the route then
 *  keeps its own check, which the tests below hold it to. */
const isRpc = (url: string | URL) => String(url).includes("/rest/v1/rpc/");
const noFunction = (code = "PGRST202") =>
  new Response(JSON.stringify({ code, message: "Could not find the function" }), { status: 404 });

function post(body: unknown, forwardedFor = "203.0.113.5"): Request {
  return new Request("http://localhost/api/ops/encoding/ingest", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": forwardedFor,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function startBody(overrides: Record<string, unknown> = {}) {
  return {
    op: "start",
    id: "live-abc123def456",
    citation: "us/statute/26/32",
    backend: "codex",
    model: "gpt-5.5",
    encoder_version: "0.2.1640",
    runner: { hostname: "third-party-box", username: "encoder", pid: 42 },
    ...overrides,
  };
}

/** Supabase REST stub: HEAD count + write calls, capturing requests. */
function stubSupabase({
  runningCount = 0,
  writeStatus = 201,
  matchedRows = 1,
  missingCode = "PGRST202",
}: {
  runningCount?: number;
  writeStatus?: number;
  matchedRows?: number;
  missingCode?: string;
} = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    if (isRpc(url)) return noFunction(missingCode);
    calls.push({ url: String(url), init: init ?? {} });
    if (init?.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: { "content-range": `0-0/${runningCount}` },
      });
    }
    if (init?.method === "PATCH") {
      return new Response(JSON.stringify(Array(matchedRows).fill({})), {
        status: 200,
      });
    }
    return new Response(writeStatus === 201 ? null : "{}", {
      status: writeStatus,
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

describe("POST /api/ops/encoding/ingest", () => {
  beforeEach(() => {
    _resetIngestRouteState();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("AXIOM_OPS_SUPABASE_SERVICE_KEY", "service-key");
    // The route warns on every call that finds no function.
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns 503 when the service key is not configured", async () => {
    vi.stubEnv("AXIOM_OPS_SUPABASE_SERVICE_KEY", "");
    const response = await POST(post(startBody()));
    expect(response.status).toBe(503);
  });

  it.each(["HEAD", "POST", "PATCH"])("sends project key headers on %s", async (method) => {
    for (const key of ["header.payload.sig", "sb_secret_test"]) {
      vi.stubEnv("AXIOM_OPS_SUPABASE_SERVICE_KEY", key);
      const { calls } = stubSupabase();
      await POST(post(startBody({ op: method === "PATCH" ? "heartbeat" : "start" })));
      const call = calls.find(({ init }) => init.method === method);
      expect(call?.init.headers).toEqual({
        apikey: key,
        ...(key === "header.payload.sig" && { Authorization: `Bearer ${key}` }),
        ...(method === "HEAD"
          ? { "Accept-Profile": "encodings", Prefer: "count=exact" }
          : { "Content-Type": "application/json", "Content-Profile": "encodings" }),
        ...(method === "PATCH" && { Prefer: "return=representation" }),
      });
    }
  });

  it("inserts a start row with server timestamps and provenance stamp", async () => {
    const { calls } = stubSupabase();
    const response = await POST(post(startBody()));
    expect(response.status).toBe(204);

    const insert = calls.find((c) => c.init.method === "POST");
    expect(insert).toBeDefined();
    const row = JSON.parse(String(insert!.init.body));
    expect(row.id).toBe("live-abc123def456");
    expect(row.citation).toBe("us/statute/26/32");
    expect(row.status).toBe("running");
    expect(row.started_at).toBeTruthy();
    expect(row.runner.reported_via).toBe("public_ingest");
    expect(row.runner.hostname).toBe("third-party-box");
    expect(row.phase).toBeNull();
    const headers = insert!.init.headers as Record<string, string>;
    expect(headers.apikey).toBe("service-key");
    expect(headers["Content-Profile"]).toBe("encodings");
  });

  it("ignores client-supplied timestamps and unknown runner fields", async () => {
    const { calls } = stubSupabase();
    await POST(
      post(
        startBody({
          started_at: "1999-01-01T00:00:00Z",
          phase: "resolve",
          runner: {
            hostname: "box",
            reported_via: "trusted_direct",
            sneaky: "field",
            github_run_id: "123",
          },
        })
      )
    );
    const row = JSON.parse(
      String(calls.find((c) => c.init.method === "POST")!.init.body)
    );
    expect(row.started_at).not.toBe("1999-01-01T00:00:00Z");
    expect(row.runner.reported_via).toBe("public_ingest");
    expect(row.runner.sneaky).toBeUndefined();
    expect(row.runner.github_run_id).toBeUndefined();
    expect(row.phase).toBe("resolve");
  });

  it("rejects malformed ids, citations, and ops", async () => {
    stubSupabase();
    expect(
      (await POST(post(startBody({ id: "not-a-live-id!" })))).status
    ).toBe(400);
    expect((await POST(post(startBody({ citation: "" })))).status).toBe(400);
    expect(
      (
        await POST(
          post(startBody({ citation: "x".repeat(301) }))
        )
      ).status
    ).toBe(400);
    expect(
      (await POST(post({ op: "nuke", id: "live-abc123def456" }))).status
    ).toBe(400);
    expect((await POST(post("{not json"))).status).toBe(400);
  });

  it("refuses new rows when the public board is full", async () => {
    stubSupabase({ runningCount: 200 });
    const response = await POST(post(startBody()));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "board_full" });
  });

  it("returns 409 for duplicate run ids", async () => {
    stubSupabase({ writeStatus: 409 });
    const response = await POST(post(startBody()));
    expect(response.status).toBe(409);
  });

  it("heartbeats only ingest-stamped rows", async () => {
    const { calls } = stubSupabase();
    const response = await POST(
      post({ op: "heartbeat", id: "live-abc123def456", phase: "validating" })
    );
    expect(response.status).toBe(204);
    const patch = calls.find((c) => c.init.method === "PATCH");
    expect(patch!.url).toContain("reported_via=eq.public_ingest");
    expect(new URL(patch!.url).searchParams.get("status")).toBe("eq.running");
    const data = JSON.parse(String(patch!.init.body));
    expect(data.last_heartbeat_at).toBeTruthy();
    expect(data.phase).toBe("validating");
  });

  it("404s heartbeats for unknown or non-ingest rows", async () => {
    stubSupabase({ matchedRows: 0 });
    const response = await POST(
      post({ op: "heartbeat", id: "live-abc123def456" })
    );
    expect(response.status).toBe(404);
  });

  it("finishes a run with status and run link", async () => {
    const { calls } = stubSupabase();
    const response = await POST(
      post({
        op: "finish",
        id: "live-abc123def456",
        status: "completed",
        run_id: "run-777",
      })
    );
    expect(response.status).toBe(204);
    const data = JSON.parse(
      String(calls.find((c) => c.init.method === "PATCH")!.init.body)
    );
    expect(data.status).toBe("completed");
    expect(data.run_id).toBe("run-777");
    expect(data.finished_at).toBeTruthy();
    // Older clients omit these fields and keep the last reported state.
    expect(data).not.toHaveProperty("phase");
    expect(data).not.toHaveProperty("attempt");
    expect(data).not.toHaveProperty("model");
  });

  it("finishes with the final phase, attempt, and model", async () => {
    const { calls } = stubSupabase();
    const response = await POST(
      post({
        op: "finish",
        id: "live-abc123def456",
        status: "completed",
        phase: " apply ",
        attempt: 3,
        model: " final-model ",
      })
    );
    expect(response.status).toBe(204);
    const data = JSON.parse(
      String(calls.find((c) => c.init.method === "PATCH")!.init.body)
    );
    expect(data).toMatchObject({ phase: "apply", attempt: 3, model: "final-model" });
  });

  it("finishes with how the run ended: outcome status and typed rule", async () => {
    const { calls } = stubSupabase();
    const response = await POST(
      post({
        op: "finish",
        id: "live-abc123def456",
        status: "failed",
        phase: "resolve",
        outcome_status: " exited ",
        error_rule: "exit:1",
      })
    );
    expect(response.status).toBe(204);
    const patches = calls.filter((c) => c.init.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0].init.body))).toMatchObject({
      status: "failed",
      phase: "resolve",
      outcome_status: "exited",
      error_rule: "exit:1",
    });
  });

  it("accepts outcome fields at their bounds and every allowed character", async () => {
    const { calls } = stubSupabase();
    const outcome = "apply_blocked_validation".padEnd(64, "x");
    const rule = `exception:Some.Error/a-b_c:${"x".repeat(160)}`.slice(0, 160);
    await POST(
      post({ op: "finish", id: "live-abc123def456", status: "failed", outcome_status: outcome, error_rule: rule })
    );
    const data = JSON.parse(String(calls.find((c) => c.init.method === "PATCH")!.init.body));
    expect(data.outcome_status).toBe(outcome);
    expect(data.error_rule).toBe(rule);
  });

  it.each([
    ["too long", "x".repeat(65), "x".repeat(161)],
    ["free text", "it broke", "Traceback (most recent call last)"],
    ["other characters", "exited;drop", "exit:1\nmore"],
    ["empty", "", "  "],
    ["not strings", 1, { rule: "exit:1" }],
  ])("drops invalid outcome fields and still finishes (%s)", async (_name, outcome_status, error_rule) => {
    const { calls } = stubSupabase();
    const response = await POST(
      post({ op: "finish", id: "live-abc123def456", status: "failed", outcome_status, error_rule })
    );
    expect(response.status).toBe(204);
    const data = JSON.parse(String(calls.find((c) => c.init.method === "PATCH")!.init.body));
    expect(data.status).toBe("failed");
    expect(data).not.toHaveProperty("outcome_status");
    expect(data).not.toHaveProperty("error_rule");
  });

  it("keeps a valid outcome field when the other is invalid", async () => {
    const { calls } = stubSupabase();
    await POST(
      post({ op: "finish", id: "live-abc123def456", status: "failed", outcome_status: "aborted", error_rule: "free text" })
    );
    const data = JSON.parse(String(calls.find((c) => c.init.method === "PATCH")!.init.body));
    expect(data.outcome_status).toBe("aborted");
    expect(data).not.toHaveProperty("error_rule");
  });

  it("takes outcome fields on finish only, never on start or heartbeat", async () => {
    const { calls } = stubSupabase();
    const outcome = { outcome_status: "aborted", error_rule: "exception:ValueError" };
    expect((await POST(post(startBody(outcome)))).status).toBe(204);
    expect((await POST(post({ op: "heartbeat", id: "live-abc123def456", ...outcome }))).status).toBe(204);
    for (const call of calls.filter((c) => c.init.body)) {
      const data = JSON.parse(String(call.init.body));
      expect(data).not.toHaveProperty("outcome_status");
      expect(data).not.toHaveProperty("error_rule");
    }
  });

  describe("before the outcome columns exist", () => {
    /** PostgREST refuses a write that names a column the table lacks. */
    function stubMissingColumns(
      status = 400,
      error: unknown = { code: "PGRST204", message: "Could not find the 'outcome_status' column of 'live_encoding_runs' in the schema cache" }
    ) {
      const bodies: Array<Record<string, unknown>> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string | URL, init?: RequestInit) => {
          const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
          bodies.push(data);
          if ("outcome_status" in data || "error_rule" in data) {
            return new Response(typeof error === "string" ? error : JSON.stringify(error), { status });
          }
          return new Response(JSON.stringify([{}]), { status: 200 });
        })
      );
      return bodies;
    }
    const finish = { op: "finish", id: "live-abc123def456", status: "failed", phase: "resolve", run_id: "run-777" };

    it("writes the finish again without them, so it is not lost", async () => {
      const bodies = stubMissingColumns();
      const response = await POST(post({ ...finish, outcome_status: "exited", error_rule: "exit:1" }));
      expect(response.status).toBe(204);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).toMatchObject({ outcome_status: "exited", error_rule: "exit:1" });
      expect(bodies[1]).toMatchObject({ status: "failed", phase: "resolve", run_id: "run-777" });
      expect(bodies[1].finished_at).toBe(bodies[0].finished_at);
      expect(bodies[1]).not.toHaveProperty("outcome_status");
      expect(bodies[1]).not.toHaveProperty("error_rule");
    });

    it("writes once when the client sends neither field", async () => {
      const bodies = stubMissingColumns();
      expect((await POST(post(finish))).status).toBe(204);
      expect(bodies).toHaveLength(1);
    });

    it("writes again on Postgres's own undefined-column error", async () => {
      const bodies = stubMissingColumns(400, { code: "42703", message: 'column "error_rule" of relation "live_encoding_runs" does not exist' });
      expect((await POST(post({ ...finish, error_rule: "exit:1" }))).status).toBe(204);
      expect(bodies).toHaveLength(2);
    });

    it.each([
      ["an unrelated 400", 400, { code: "22P02", message: "invalid input syntax" }],
      ["a 400 that names the column in its message only", 400, { code: "PGRST100", message: "outcome_status" }],
      ["a 400 with no code", 400, {}],
      ["a 400 that is not JSON", 400, "Bad Request"],
      ["a server error", 500, { code: "XX000", message: "internal error" }],
    ])("does not write again after %s", async (_name, status, error) => {
      const bodies = stubMissingColumns(status, error);
      const response = await POST(post({ ...finish, outcome_status: "exited" }));
      expect(response.status).toBe(502);
      expect(bodies).toHaveLength(1);
    });

    it("does not write again when a finish without the fields is refused", async () => {
      const fetchMock = vi.fn(async () => new Response("{}", { status: 400 }));
      vi.stubGlobal("fetch", fetchMock);
      expect((await POST(post(finish))).status).toBe(502);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it.each([0, 1001, 1.5, "2"])(
    "omits invalid finish state with attempt %s",
    async (attempt) => {
      const { calls } = stubSupabase();
      const response = await POST(
        post({
          op: "finish",
          id: "live-abc123def456",
          status: "completed",
          phase: "x".repeat(121),
          attempt,
          model: { name: "not-a-string" },
        })
      );
      expect(response.status).toBe(204);
      const data = JSON.parse(
        String(calls.find((c) => c.init.method === "PATCH")!.init.body)
      );
      expect(data).not.toHaveProperty("phase");
      expect(data).not.toHaveProperty("attempt");
      expect(data).not.toHaveProperty("model");
    }
  );

  it("rejects finish with an unknown status", async () => {
    stubSupabase();
    const response = await POST(
      post({ op: "finish", id: "live-abc123def456", status: "definitely-fine" })
    );
    expect(response.status).toBe(400);
  });

  it("rate limits per client", async () => {
    stubSupabase();
    let limited = false;
    for (let i = 0; i < 61; i += 1) {
      const response = await POST(
        post({ op: "heartbeat", id: "live-abc123def456" }, "198.51.100.7")
      );
      if (response.status === 429) {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });

  it("maps Supabase failures to 502", async () => {
    stubSupabase({ writeStatus: 500 });
    const response = await POST(post(startBody()));
    expect(response.status).toBe(502);
  });

  // PostgREST's code, and Postgres's for a function dropped since PostgREST last looked.
  it.each(["PGRST202", "42883"])("keeps its own check, and logs it, when a function is missing (%s)", async (missingCode) => {
    const { calls } = stubSupabase({ missingCode });
    expect((await POST(post(startBody()))).status).toBe(204);
    expect((await POST(post({ op: "heartbeat", id: "live-abc123def456" }))).status).toBe(204);
    expect(calls.map(({ init }) => init.method)).toEqual(["HEAD", "POST", "PATCH"]);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      [expect.stringContaining(`encodings.start_public_live_run (${missingCode})`)],
      [expect.stringContaining(`encodings.renew_public_live_run (${missingCode})`)],
    ]);
  });

  describe("with the database's own check", () => {
    /** Answers the functions. Any other request is one the route shouldn't make. The
     *  route answers this throw with 502, like a refusal, so record the request first. */
    function stubFunctions(answer: unknown, status = 200) {
      const calls: Array<{ name: string; args: Record<string, never>; init: RequestInit }> = [];
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        calls.push({ name: url.split("/").pop()!, args: JSON.parse(String(init.body ?? "{}")), init });
        if (!isRpc(url)) throw new Error(`unexpected request ${url}`);
        return new Response(JSON.stringify(answer), { status });
      });
      return calls;
    }
    const heartbeat = { op: "heartbeat", id: "live-abc123def456", phase: "validate", attempt: 2 };

    it.each([
      ["started", 204],
      ["board_full", 429],
      ["client_full", 429],
      ["duplicate_id", 409],
    ])("answers a start the database calls %s", async (outcome, status) => {
      const calls = stubFunctions(outcome);
      const response = await POST(post(startBody({ phase: "resolve" })));
      expect(response.status).toBe(status);
      if (status !== 204) expect(await response.json()).toEqual({ error: outcome });
      expect(calls).toHaveLength(1);
      expect(calls[0].name).toBe("start_public_live_run");
      expect(calls[0].args.p_run).toMatchObject({
        id: "live-abc123def456", citation: "us/statute/26/32", phase: "resolve", attempt: 1,
        runner: { hostname: "third-party-box", reported_via: "public_ingest" },
      });
      expect(calls[0].init.headers).toMatchObject({ apikey: "service-key", "Content-Profile": "encodings" });
    });

    it("names each client by a keyed hash, never its address", async () => {
      const calls = stubFunctions("started");
      for (const address of ["203.0.113.5", "203.0.113.5, 10.0.0.1", "203.0.113.6"]) {
        await POST(post(startBody(), address));
      }
      vi.stubEnv("AXIOM_OPS_SUPABASE_SERVICE_KEY", "another-key");
      await POST(post(startBody(), "203.0.113.5"));
      const [first, again, other, rekeyed] = calls.map(({ args }) => args.p_client as string);
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(again).toBe(first);
      expect(new Set([first, other, rekeyed]).size).toBe(3);
      expect(calls.map(({ init }) => String(init.body)).join()).not.toContain("203.0.113");
    });

    it.each([[true, 204], [false, 404]])("answers a heartbeat the database calls renewed=%s", async (renewed, status) => {
      const calls = stubFunctions(renewed);
      expect((await POST(post(heartbeat))).status).toBe(status);
      expect(calls.map(({ name, args }) => [name, args])).toEqual([
        ["renew_public_live_run", { p_id: "live-abc123def456", p_state: { phase: "validate", attempt: 2 } }],
      ]);
    });

    it.each([
      ["a refusal", { code: "55P03", message: "lock timeout" }, 500],
      ["no permission", { code: "42501" }, 403],
      ["a 404 that isn't a missing function", {}, 404],
      ["an answer it doesn't know", "maybe", 200],
      ["an empty answer", null, 200],
    ])("never falls back to its own check after %s", async (_name, answer, status) => {
      const calls = stubFunctions(answer, status);
      expect((await POST(post(startBody()))).status).toBe(502);
      expect((await POST(post(heartbeat))).status).toBe(502);
      expect(calls.map(({ name }) => name)).toEqual(["start_public_live_run", "renew_public_live_run"]);
      expect(console.warn).not.toHaveBeenCalled();
    });
  });

  describe("capacity window", () => {
    const NOW = new Date("2026-12-16T12:00:00.000Z");
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000).toISOString();
    const advance = (minutes: number) =>
      vi.setSystemTime(new Date(Date.now() + minutes * 60_000));

    type Row = {
      id: string;
      status: string;
      last_heartbeat_at: string;
      runner: Record<string, unknown>;
    };

    const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
    /** The subset of PostgREST filters and timestamp formats the route sends. */
    const FILTERS: Record<string, (value: string) => (row: Row) => boolean> = {
      id: eqOf(/^live-[a-z0-9]{8,32}$/, (row) => row.id),
      status: eqOf(/^(running|completed|failed)$/, (row) => row.status),
      "runner->>reported_via": eqOf(/^public_ingest$/, (row) => row.runner.reported_via),
      last_heartbeat_at: (value) => {
        const match = /^(gte|lte)\.(.*)$/.exec(value);
        if (!match || !ISO.test(match[2])) throw new Error(`invalid timestamp filter ${value}`);
        const instant = Date.parse(match[2]);
        if (!Number.isFinite(instant) || new Date(instant).toISOString() !== match[2]) {
          throw new Error(`invalid instant ${value}`);
        }
        return match[1] === "gte"
          ? (row) => row.last_heartbeat_at >= match[2]
          : (row) => row.last_heartbeat_at <= match[2];
      },
    };
    function eqOf(grammar: RegExp, field: (row: Row) => unknown) {
      return (value: string) => {
        const match = /^eq\.(.*)$/.exec(value);
        if (!match || !grammar.test(match[1])) throw new Error(`invalid eq ${value}`);
        return (row: Row) => field(row) === match[1];
      };
    }

    /**
     * live_encoding_runs behind PostgREST, as far as the ingest uses it.
     * Every filter is parsed against its grammar before any row is read,
     * so a malformed query throws even on an empty table. POST inserts;
     * PATCH updates the rows the filters select and returns them.
     */
    function stubTable(rows: Row[]) {
      const select = (query: URLSearchParams) => {
        const tests = [...query.entries()]
          .filter(([name]) => name !== "select")
          .map(([name, value]) => {
            const parse = FILTERS[name];
            if (!parse) throw new Error(`unexpected filter ${name}`);
            return parse(value);
          });
        return rows.filter((row) => tests.every((test) => test(row)));
      };
      async function apply(url: string | URL, init?: RequestInit) {
        const query = new URL(String(url)).searchParams;
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (init?.method === "HEAD") {
          if (headers.Prefer !== "count=exact" || headers["Accept-Profile"] !== "encodings") {
            throw new Error("count without exact-count or schema headers");
          }
          return new Response(null, {
            status: 200,
            headers: { "content-range": `*/${select(query).length}` },
          });
        }
        if (init?.method === "POST") {
          rows.push(JSON.parse(String(init.body)) as Row);
          return new Response(null, { status: 201 });
        }
        if (init?.method === "PATCH") {
          const hit = select(query);
          for (const row of hit) Object.assign(row, JSON.parse(String(init.body)));
          return new Response(JSON.stringify(hit), { status: 200 });
        }
        throw new Error(`unexpected ${init?.method} ${url}`);
      }
      const fetchMock = vi.fn(apply);
      const passRpc = vi.fn(async (url: string | URL, init?: RequestInit) =>
        isRpc(url) ? noFunction() : fetchMock(url, init)
      );
      // Resolve with a release function once the request reaches fetch.
      // Evaluate its predicates only after the intervening write.
      const holdNextPatch = () =>
        new Promise<() => void>((arrived) => {
          fetchMock.mockImplementationOnce(async (url, init) => {
            await new Promise<void>((release) => arrived(release));
            return apply(url, init);
          });
        });
      vi.stubGlobal("fetch", passRpc);
      return { rows, fetchMock, holdNextPatch };
    }

    const seeded = (n: number, overrides: Partial<Row> = {}): Row[] =>
      Array.from({ length: n }, (_, i) => ({
        id: `live-seeded${String(i).padStart(4, "0")}`,
        status: "running",
        last_heartbeat_at: minutesAgo(1),
        runner: { reported_via: "public_ingest" },
        ...overrides,
      }));
    // Spread starts over clients so the per-client rate limit never applies.
    const ipFor = (n: number) => `198.51.100.${n % 250}`;
    const runId = (n: number) => `live-fresh${String(n).padStart(6, "0")}`;
    const start = (n: number) => POST(post(startBody({ id: runId(n) }), ipFor(n)));
    const beat = (id: string, n: number) => POST(post({ op: "heartbeat", id }, ipFor(n)));

    beforeEach(() => {
      vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("the table stub rejects malformed queries, even on an empty table", async () => {
      const { fetchMock } = stubTable([]);
      const head = (query: string) =>
        fetchMock(`${SUPABASE_URL}/rest/v1/live_encoding_runs?select=id&${query}`, {
          method: "HEAD",
          headers: { Prefer: "count=exact", "Accept-Profile": "encodings" },
        });
      const ok = "status=eq.running&runner->>reported_via=eq.public_ingest";
      await expect(head(`${ok}&last_heartbeat_at=gte.2026-12-16T11:50:00.000Z`)).resolves.toBeInstanceOf(Response);
      await expect(head(`${ok}&last_heartbeat_at=2026-12-16T11:50:00.000Z`)).rejects.toThrow();
      await expect(head(`${ok}&last_heartbeat_at=gte.2026-12-16T11:50:00.000Zjunk`)).rejects.toThrow();
      await expect(head(`${ok}&last_heartbeat_at=gte.2026-13-45T11:50:00.000Z`)).rejects.toThrow();
      await expect(head(`${ok}&started_at=gte.2026-12-16T11:50:00.000Z`)).rejects.toThrow();
    });

    it("rejects dates that Date.parse would roll into March", () => {
      fc.assert(
        fc.property(
          fc.constantFrom("gte", "lte"),
          fc.integer({ min: 2000, max: 2099 }),
          fc.constantFrom(30, 31),
          (operator, year, day) => {
            const value = `${operator}.${year}-02-${day}T11:50:00.000Z`;
            expect(() => FILTERS.last_heartbeat_at(value)).toThrow();
          }
        )
      );
    });

    it("frees the slots of runs that stopped heartbeating (the board_full lockout)", async () => {
      // 200 registrations nobody finished, last heard from eight days ago.
      stubTable(seeded(200, { last_heartbeat_at: minutesAgo(8 * 24 * 60) }));
      expect((await start(1)).status).toBe(204);
    });

    it("counts a run heard from exactly ten minutes ago, and frees it a millisecond later", async () => {
      stubTable(seeded(200, { last_heartbeat_at: minutesAgo(10) }));
      const response = await start(1);
      expect(response.status).toBe(429);
      expect(await response.json()).toEqual({ error: "board_full" });
      vi.setSystemTime(new Date(Date.now() + 1));
      expect((await start(2)).status).toBe(204);
    });

    it("admits a start exactly when fewer than 200 running public rows were heard from in ten minutes", async () => {
      // Counts straddle the ceiling, so the window decides most cases.
      const age = (min: number, max: number) =>
        fc.oneof(fc.integer({ min, max }), fc.constantFrom(min, max));
      const spec = fc.record({
        fresh: fc.array(age(0, 600), { minLength: 190, maxLength: 210 }),
        stale: fc.array(age(601, 20 * 60), { minLength: 1, maxLength: 40 }),
        finished: fc.array(fc.tuple(fc.constantFrom("completed", "failed"), age(0, 600)), {
          minLength: 1, maxLength: 20,
        }),
        trusted: fc.array(age(0, 600), { minLength: 1, maxLength: 20 }),
      });
      await fc.assert(
        fc.asyncProperty(spec, async ({ fresh, stale, finished, trusted }) => {
          expect(Math.min(fresh.length, stale.length, finished.length, trusted.length)).toBeGreaterThan(0);
          _resetIngestRouteState();
          vi.setSystemTime(NOW);
          const at = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();
          const rows: Row[] = [
            ...[...fresh, ...stale].map((seconds) => ({ status: "running", seconds, via: "public_ingest" })),
            ...finished.map(([status, seconds]) => ({ status, seconds, via: "public_ingest" })),
            ...trusted.map((seconds) => ({ status: "running", seconds, via: "trusted" })),
          ].map((row, i) => ({
            id: `live-gen${String(i).padStart(6, "0")}`,
            status: row.status,
            last_heartbeat_at: at(row.seconds),
            runner: { reported_via: row.via },
          }));
          stubTable(rows);
          const response = await start(0);
          expect(response.status).toBe(fresh.length < 200 ? 204 : 429);
        }),
        { numRuns: 200 }
      );
    });

    it("bounds the heartbeat PATCH wait below the grace and reports a timeout as a failed write", async () => {
      const expired = AbortSignal.abort(new DOMException("Timed out", "TimeoutError"));
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(expired);
      try {
        await fc.assert(
          fc.asyncProperty(fc.integer({ min: 0, max: 86_400_000 }), async (offset) => {
            _resetIngestRouteState();
            vi.setSystemTime(NOW.getTime() + offset);
            const { fetchMock } = stubTable(seeded(1));
            fetchMock.mockImplementationOnce(async (_url, init) => {
              init?.signal?.throwIfAborted();
              return new Response("[{}]");
            });
            const response = await beat("live-seeded0000", 0);
            const [url, init] = fetchMock.mock.calls[0];
            expect(init?.method).toBe("PATCH");
            expect(init?.signal).toBe(expired);
            const bounds = new URL(url).searchParams.getAll("last_heartbeat_at");
            const since = bounds.find((filter) => filter.startsWith("gte."))!.slice(4);
            const grace = Date.parse(since) + 10 * 60_000 - Date.now();
            const [wait] = timeout.mock.calls.at(-1)!;
            expect(wait).toBe(20_000);
            expect(wait).toBeLessThan(grace);
            expect(response.status).toBe(502);
            expect(await response.json()).toEqual({ error: "ingest_failed" });
          })
        );
      } finally {
        timeout.mockRestore();
      }
    });

    it("keeps the newest heartbeat after reordering and accepts equal timestamps", async () => {
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: 1, max: 7 * 60_000 }), async (gap) => {
          _resetIngestRouteState();
          vi.setSystemTime(NOW);
          const [row] = seeded(1, { last_heartbeat_at: NOW.toISOString() });
          const { holdNextPatch } = stubTable([row]);
          const held = holdNextPatch();
          const older = beat(row.id, 0);
          const release = await held;
          const newer = new Date(NOW.getTime() + gap);
          vi.setSystemTime(newer);
          expect((await beat(row.id, 0)).status).toBe(204);
          expect((await beat(row.id, 0)).status).toBe(204);
          release();
          const late = await older;
          const stored = row.last_heartbeat_at;
          // For the 40s example this is 12:08:10, too late if 12:00:00 won.
          advance(7.5);
          const renewal = await beat(row.id, 0);
          expect([late.status, stored, renewal.status]).toEqual([404, newer.toISOString(), 204]);
        }),
        { examples: [[40_000]], endOnFailure: true }
      );
    });

    it.each(["completed", "failed"])(
      "preserves %s state when a delayed heartbeat writes after finish",
      async (status) => {
        const row = {
          ...seeded(1)[0],
          phase: "generate",
          attempt: 1,
          model: "initial-model",
        };
        const { holdNextPatch, fetchMock } = stubTable([row]);
        // With the clock fixed, only the status changes eligibility.
        expect((await beat(row.id, 0)).status).toBe(204);
        const held = holdNextPatch();
        const heartbeat = POST(
          post({
            op: "heartbeat",
            id: row.id,
            phase: "validate",
            attempt: 2,
            model: "older-model",
          })
        );
        const releaseHeartbeat = await held;
        const finish = await POST(
          post({
            op: "finish",
            id: row.id,
            status,
            phase: "apply",
            attempt: 3,
            model: "final-model",
          })
        );
        expect(finish.status).toBe(204);
        const finishedRow = structuredClone(row);
        expect(row).toMatchObject({
          status,
          phase: "apply",
          attempt: 3,
          model: "final-model",
        });
        expect(row).toHaveProperty("finished_at", NOW.toISOString());
        releaseHeartbeat();
        expect((await heartbeat).status).toBe(404);
        expect(row).toEqual(finishedRow);
        expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["PATCH", "PATCH", "PATCH"]);
      }
    );

    it("renews through exactly eight minutes and rejects one millisecond later", async () => {
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: 0, max: 600_000 }), async (age) => {
          _resetIngestRouteState();
          const [row] = seeded(1, {
            last_heartbeat_at: new Date(NOW.getTime() - age).toISOString(),
          });
          stubTable([row]);
          expect((await beat(row.id, 0)).status).toBe(age <= 480_000 ? 204 : 404);
        }),
        { examples: [[480_000], [480_001]] }
      );
    });

    it("renews a slot only with time to spare", async () => {
      const { rows } = stubTable([]);
      await start(0);
      advance(7.9);
      expect((await beat(runId(0), 0)).status).toBe(204);
      expect(rows[0].last_heartbeat_at).toBe(new Date(Date.now()).toISOString());
      // Still counted for capacity until ten minutes, but a renewal after
      // eight could land once the slot had gone to a new start.
      advance(8.1);
      expect((await beat(runId(0), 0)).status).toBe(404);
    });

    it("won't heartbeat lapsed runs back past the ceiling", async () => {
      const { rows } = stubTable(seeded(200, { last_heartbeat_at: minutesAgo(11) }));
      // The old rows have lapsed, so 200 new starts are admitted…
      for (let n = 0; n < 200; n += 1) {
        expect((await start(n)).status).toBe(204);
      }
      // …and the old ones can't be beaten back to life on top of them.
      for (let n = 0; n < 200; n += 1) {
        expect((await beat(`live-seeded${String(n).padStart(4, "0")}`, n)).status).toBe(404);
      }
      expect(rows.filter((row) => row.last_heartbeat_at >= minutesAgo(10))).toHaveLength(200);
      expect((await start(200)).status).toBe(429);
    });

    it("still records the finish of a run whose slot lapsed", async () => {
      const { rows } = stubTable(seeded(1, { last_heartbeat_at: minutesAgo(30) }));
      const response = await POST(
        post({ op: "finish", id: "live-seeded0000", status: "completed" })
      );
      expect(response.status).toBe(204);
      expect(rows[0].status).toBe("completed");
    });
  });
});

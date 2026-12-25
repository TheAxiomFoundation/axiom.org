import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  removeStaleRows,
  replaceRuleCitations,
  WRITE_RETRY_DELAYS_MS,
  writeWithRetries,
} from "./rulespec-index-writes.mjs";

const quiet = { warn: () => {} };
const noSleep = () => Promise.resolve();

/** A PostgREST stand-in that records each finished call and answers it
 *  from a queue of responses per table and verb. */
function fakeSupabase(answers: Record<string, Array<{ error?: unknown; count?: number }>> = {}) {
  const calls: Array<{ table: string; verb: string; args: unknown[] }> = [];
  const answer = (key: string) => (answers[key]?.length ? answers[key].shift()! : { error: null });
  const client = {
    from(table: string) {
      return {
        delete(options?: unknown) {
          const filters: unknown[] = [];
          const finish = (verb: string, args: unknown[]) => {
            filters.push([verb, ...args]);
            calls.push({ table, verb: "delete", args: [options, ...filters] });
            return Promise.resolve(answer(`${table}.delete`));
          };
          return {
            in: (...args: unknown[]) => finish("in", args),
            lt: (...args: unknown[]) => finish("lt", args),
          };
        },
        upsert(rows: unknown[], options: unknown) {
          calls.push({ table, verb: "upsert", args: [rows, options] });
          return Promise.resolve(answer(`${table}.upsert`));
        },
      };
    },
  };
  return { client, calls };
}

describe("writeWithRetries", () => {
  it("resolves to the first successful response, after transient failures", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "502 Bad Gateway" } })
      .mockResolvedValueOnce({ error: { message: "ECONNRESET" } })
      .mockResolvedValueOnce({ error: null, count: 3 });
    const sleep = vi.fn(noSleep);
    await expect(writeWithRetries("w", run, { sleep, log: quiet })).resolves.toEqual({
      error: null,
      count: 3,
    });
    expect(run).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual(WRITE_RETRY_DELAYS_MS.slice(0, 2));
  });

  it("fails closed once every attempt has failed", async () => {
    const run = vi.fn().mockResolvedValue({ error: { message: "statement timeout" } });
    await expect(
      writeWithRetries("stale-row cleanup", run, { sleep: noSleep, log: quiet }),
    ).rejects.toThrow("stale-row cleanup failed after 5 attempts: statement timeout");
    expect(run).toHaveBeenCalledTimes(WRITE_RETRY_DELAYS_MS.length + 1);
  });

  it("makes exactly min(failures + 1, attempts) calls, and succeeds iff failures < attempts", async () => {
    const attempts = WRITE_RETRY_DELAYS_MS.length + 1;
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: attempts + 3 }), async (failures) => {
        let calls = 0;
        const run = async () => (++calls <= failures ? { error: { message: "x" } } : { error: null });
        const outcome = await writeWithRetries("w", run, { sleep: noSleep, log: quiet }).then(
          () => "ok",
          () => "failed",
        );
        expect(calls).toBe(Math.min(failures + 1, attempts));
        expect(outcome).toBe(failures < attempts ? "ok" : "failed");
      }),
      { seed: 215, numRuns: 50 },
    );
  });
});

describe("removeStaleRows", () => {
  it("retries each cleanup delete and reports both counts", async () => {
    const { client, calls } = fakeSupabase({
      "rulespec_files.delete": [{ error: { message: "502" } }, { count: 4 }],
      "rule_citations.delete": [{ error: { message: "reset" } }, { error: { message: "reset" } }, { count: 9 }],
    });
    const write = (label: string, run: () => Promise<unknown>) =>
      writeWithRetries(label, run as never, { sleep: noSleep, log: quiet });
    await expect(removeStaleRows(client, "2026-11-02T00:00:00Z", { write })).resolves.toEqual({
      files: 4,
      ruleCitations: 9,
    });
    expect(calls.filter((c) => c.table === "rulespec_files")).toHaveLength(2);
    expect(calls.filter((c) => c.table === "rule_citations")).toHaveLength(3);
    for (const call of calls) {
      expect(call.args).toEqual([{ count: "exact" }, ["lt", "synced_at", "2026-11-02T00:00:00Z"]]);
    }
  });

  it("rejects when a cleanup delete keeps failing", async () => {
    const { client } = fakeSupabase({
      "rule_citations.delete": Array(5).fill({ error: { message: "down" } }),
    });
    const write = (label: string, run: () => Promise<unknown>) =>
      writeWithRetries(label, run as never, { sleep: noSleep, log: quiet });
    await expect(removeStaleRows(client, "t", { write })).rejects.toThrow(
      "stale rule citation cleanup failed after 5 attempts: down",
    );
  });
});

/** rule_citations as the sync leaves it: rows by key, and an upsert or a
 *  delete that fails when `fails` says so. */
function citationTable(initial: Row[], fails: (write: number) => boolean = () => false) {
  const key = (row: Row) => [row.citation_path, row.module_citation_path, row.rule_name].join("|");
  const rows = new Map(initial.map((row) => [key(row), row]));
  let writes = 0;
  const finish = (apply: () => void) => {
    if (fails(writes++)) return Promise.resolve({ error: { message: "down" } });
    apply();
    after(rows);
    return Promise.resolve({ error: null });
  };
  let after: (now: Map<string, Row>) => void = () => {};
  const client = {
    from: () => ({
      upsert: (chunk: Row[]) => finish(() => chunk.forEach((row) => rows.set(key(row), row))),
      delete: () => ({
        in: (column: "module_citation_path", modules: string[]) => ({
          lt: (stamp: "synced_at", before: string) =>
            finish(() => rows.forEach((row, id) => {
              if (modules.includes(row[column]) && row[stamp] < before) rows.delete(id);
            })),
        }),
      }),
    }),
  };
  return {
    client,
    rows,
    names: () => [...rows.values()].map((row) => row.rule_name).sort(),
    ids: () => [...rows.values()].map((row) => `${row.module_citation_path}|${row.rule_name}`).sort(),
    /** Calls `fn` after each write. What it throws ends the run like a failed
     *  write, so a test that expects the run to stop must record, not throw. */
    watch: (fn: typeof after) => { after = fn; },
  };
}
type Row = { citation_path: string; module_citation_path: string; rule_name: string; synced_at: string };

describe("replaceRuleCitations", () => {
  const LAST_RUN = "2026-12-24T00:00:00.000Z";
  const STARTED = "2026-12-24T06:00:00.000Z";
  const NEXT_RUN = "2026-12-24T12:00:00.000Z";
  const row = (module: string, rule_name: string, synced_at: string): Row => ({
    citation_path: "us/statute/7/2017/a", module_citation_path: module, rule_name, synced_at,
  });
  // A row stamped in the run's first millisecond carries its start time.
  const file = (path: string, rules: string[], stamp = STARTED) => ({
    fileRow: { citation_path: path },
    ruleCitationRows: rules.map((name) => row(path, name, stamp)),
  });
  const once = async (_label: string, run: () => Promise<{ error: unknown }>) => {
    if ((await run()).error) throw new Error("write failed");
  };
  const options = { write: once, moduleChunkSize: 2, rowChunkSize: 1, chunkBudgetBytes: 700_000 };

  it("leaves each synced module its current rows only, and other modules theirs", async () => {
    const table = citationTable([
      row("us/m/a", "kept", LAST_RUN), row("us/m/a", "removed", LAST_RUN),
      row("us/m/b", "cites_nothing_now", LAST_RUN), row("us/m/unread", "not_read_this_run", LAST_RUN),
    ]);
    const files = [file("us/m/a", ["kept", "added"]), file("us/m/b", []), file("us/m/c", ["first"])];
    await expect(replaceRuleCitations(table.client, files, STARTED, options)).resolves.toBe(3);
    expect(table.names()).toEqual(["added", "first", "kept", "not_read_this_run"]);
    expect([...table.rows.values()].find((r) => r.rule_name === "kept")?.synced_at).toBe(STARTED);
  });

  it("retries a failed cleanup", async () => {
    const table = citationTable([row("us/m/a", "removed", LAST_RUN)], (write) => write === 1);
    await replaceRuleCitations(table.client, [file("us/m/a", ["r1"])], STARTED, {
      ...options,
      write: (label: string, run: () => Promise<unknown>) =>
        writeWithRetries(label, run as never, { sleep: noSleep, log: quiet }),
    });
    expect(table.names()).toEqual(["r1"]);
  });

  // "moved" goes from file a to file b, which is in a later batch. The run
  // writes a's rules, then b's, then removes a's old rows, then b's.
  it.each([
    { stop: 0, left: ["a|kept", "a|moved"] },
    { stop: 1, left: ["a|kept", "a|moved"] },
    { stop: 2, left: ["a|kept", "a|moved", "b|moved"] },
    { stop: 3, left: ["a|kept", "b|moved"] },
    { stop: 4, left: ["a|kept", "b|moved"] },
  ])("keeps a rule that moves between files when the run stops after $stop writes", async ({ stop, left }) => {
    let down = true;
    const table = citationTable(
      [row("a", "kept", LAST_RUN), row("a", "moved", LAST_RUN)],
      (write) => down && write >= stop,
    );
    const sync = (startedAt: string) =>
      replaceRuleCitations(
        table.client,
        [file("a", ["kept"], startedAt), file("b", ["moved"], startedAt)],
        startedAt,
        { ...options, moduleChunkSize: 1 },
      );
    if (stop < 4) await expect(sync(STARTED)).rejects.toThrow("write failed");
    else await sync(STARTED);
    expect(table.ids()).toEqual(left);
    down = false;
    await sync(NEXT_RUN);
    expect(table.ids()).toEqual(["a|kept", "b|moved"]);
  });

  it("never drops a rule a file still has, wherever a run stops, and the next run repairs the rest (property)", async () => {
    const rules = fc.uniqueArray(fc.constantFrom("a", "b", "c", "d", "e"), { maxLength: 5 });
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ before: rules, now: rules }), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 1, max: 4 }),
        async (modules, stop, moduleChunkSize) => {
          // All files draw on the same rule names, so rules often move between them.
          const ids = (when: "before" | "now") =>
            modules.flatMap((rulesOf, i) => rulesOf[when].map((name) => `us/m/${i}|${name}`));
          const names = (when: "before" | "now") => modules.flatMap((rulesOf) => rulesOf[when]);
          const stillInItsFile = ids("before").filter((id) => ids("now").includes(id));
          const stillInSomeFile = names("before").filter((name) => names("now").includes(name));
          let down = true;
          const table = citationTable(
            modules.flatMap(({ before }, i) => before.map((name) => row(`us/m/${i}`, name, LAST_RUN))),
            (write) => down && write >= stop,
          );
          const missing: string[] = [];
          table.watch(() => {
            const [rowsNow, namesNow] = [table.ids(), table.names()];
            missing.push(
              ...stillInItsFile.filter((id) => !rowsNow.includes(id)),
              ...stillInSomeFile.filter((name) => !namesNow.includes(name)),
            );
          });
          const sync = (startedAt: string) =>
            replaceRuleCitations(
              table.client,
              modules.map(({ now }, i) => file(`us/m/${i}`, now, startedAt)),
              startedAt,
              { ...options, moduleChunkSize },
            );
          const writes = names("now").length + Math.ceil(modules.length / moduleChunkSize);
          if (stop < writes) await expect(sync(STARTED)).rejects.toThrow("write failed");
          else await sync(STARTED);
          down = false;
          await sync(NEXT_RUN);
          expect(missing).toEqual([]);
          expect(table.ids()).toEqual(ids("now").sort());
        },
      ),
      { seed: 215, numRuns: 200 },
    );
  });
});

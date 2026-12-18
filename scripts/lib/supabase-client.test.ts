// @vitest-environment node
import { createClient as createSdkClient, type SupabaseClientOptions } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import type { createClient } from "../../src/lib/supabase-client";

const argv = process.argv;
afterEach(() => {
  process.argv = argv;
  vi.doUnmock("@supabase/supabase-js");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const secret = "sb_secret_test";
const publishable = "sb_publishable_test";
const legacy = "header.payload.sig";

it.each([
  { name: "sync-rulespec-index", load: () => import("../sync-rulespec-index.mjs"), keys: [secret] },
  { name: "collect-encoding-pipeline", load: () => import("../collect-encoding-pipeline.mjs"), keys: [secret] },
  { name: "collect-program-bundles", load: () => import("../collect-program-bundles.mjs"), keys: [secret, publishable] },
  { name: "backfill-pipeline-events", load: () => import("../backfill-pipeline-events.mjs"), keys: [secret, secret, secret] },
])("$name sends the correct project headers for every client", async ({ name, load, keys }) => {
  const backfill = name === "backfill-pipeline-events";
  process.argv = ["bun", name, ...(backfill ? ["--write"] : [])];
  vi.stubEnv("SUPABASE_URL", "https://db.example");
  vi.stubEnv("GITHUB_TOKEN", "test");
  vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("unexpected exit"); });

  async function requests(mode: "original" | "legacy" | "new") {
    vi.resetModules();
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", mode === "new" ? secret : legacy);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", mode === "new" ? publishable : legacy);
    const headers: Record<string, string>[] = [];
    vi.stubGlobal("fetch", async (_input: unknown, init: RequestInit) => {
      headers.push(Object.fromEntries(new Headers(init.headers)));
      return Response.json([]);
    });

    // Stop the collectors before discovery and query each configured client.
    // Empty tables let the backfill run both reads and its final DELETE.
    const ready = new Error("clients ready");
    const clients: ReturnType<typeof createClient>[] = [];
    vi.doMock("@supabase/supabase-js", () => ({
      createClient(url: string, key: string, options: SupabaseClientOptions<string>) {
        const db = createSdkClient(url, key, mode === "original" ? { db: options.db, auth: options.auth } : options);
        clients.push(db);
        if (!backfill && clients.length === keys.length) throw ready;
        return db;
      },
    }));
    if (backfill) await load();
    else {
      await expect(load()).rejects.toBe(ready);
      for (const client of clients) await client.from("test").select();
    }
    expect(headers).toHaveLength(keys.length);
    return headers;
  }

  const original = await requests("original");
  for (const headers of original) {
    expect(headers).toMatchObject({ apikey: legacy, authorization: `Bearer ${legacy}` });
  }
  expect(await requests("legacy")).toEqual(original);
  expect(await requests("new")).toEqual(
    original.map(({ authorization: _, ...rest }, index) => ({ ...rest, apikey: keys[index] })),
  );
});

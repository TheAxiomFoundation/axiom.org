// @vitest-environment node
import { createClient as createSdkClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "./supabase-client";

const url = "https://db.example";
const legacy = "header.payload.sig";
const publishable = "sb_publishable_test";
const auth = { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("Supabase project key headers", () => {
  it.each([
    ["supabase", "public"],
    ["supabaseCorpus", "corpus"],
    ["supabaseEncodings", "encodings"],
    ["supabaseTelemetry", "telemetry"],
  ] as const)("keeps the SDK headers for %s except the new key's bearer", async (name, schema) => {
    const requests: Headers[] = [];
    const send: typeof fetch = async (_, init) => {
      requests.push(new Headers(init?.headers));
      return new Response("[]");
    };
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Expected the server read fetch")));
    const original = createSdkClient(url, legacy, { auth, db: { schema }, global: { fetch: send } });
    await original.from("test_rows").select("*");
    const expected = requests.pop()!;
    expect(expected.get("apikey")).toBe(legacy);
    expect(expected.get("Authorization")).toBe(`Bearer ${legacy}`);

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
    for (const key of [legacy, publishable]) {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
      const app = await import("./supabase");
      app.setServerReadFetch(send);
      await app[name].from("test_rows").select("*");
      expect(requests).toHaveLength(1);
      if (key === publishable) {
        expected.set("apikey", key);
        expected.delete("Authorization");
      }
      expect(Object.fromEntries(requests.pop()!)).toEqual(Object.fromEntries(expected));
    }
  });

  it("retains a user's bearer token alongside the publishable key", async () => {
    const send = vi.fn<typeof fetch>(async () => new Response("[]"));
    const client = createClient(url, publishable, {
      auth,
      global: { fetch: send, headers: { Authorization: `Bearer ${legacy}` } },
    });
    await client.from("test_rows").select("*");
    const headers = new Headers(send.mock.calls[0][1]?.headers);
    expect(headers.get("apikey")).toBe(publishable);
    expect(headers.get("Authorization")).toBe(`Bearer ${legacy}`);
  });
});

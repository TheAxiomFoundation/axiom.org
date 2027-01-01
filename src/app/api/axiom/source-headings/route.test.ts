import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const fetchRows = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabaseCorpus: createClient("https://corpus.example", "test", {
      global: { fetch: fetchRows },
      auth: { persistSession: false },
    }).schema("corpus"),
  };
});

const section = "us-la/statute/47:297.4";
beforeEach(() => {
  fetchRows.mockReset().mockImplementation(async () =>
    Response.json([{ citation_path: section, heading: "Credit", body: null }])
  );
});

function request(paths: unknown) {
  return POST(new Request("https://example.org/api/axiom/source-headings", {
    method: "POST", body: JSON.stringify({ paths }),
  }));
}

it("returns headings for readable paths with colons, en dashes and spaces", async () => {
  const dash = "us/statute/1–2";
  const space = "us-ak/regulation/7 AAC 45.280";
  const limit = "us/statute/".padEnd(600, "1");
  const response = await request([section, dash, space, "us/statute/?", limit, limit + "1"]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    headings: { [section]: "Credit", [dash]: null, [space]: null, [limit]: null },
  });
  expect(new URL(fetchRows.mock.calls[0]![0]).searchParams.get("citation_path"))
    .toBe(`in.(${section},${dash},${space},${limit})`);
});

it.each([
  ["only unreadable addresses", [null, "us/statute/?", "us/statute/a\tb"]],
  ["41 entries", Array(41).fill(section)],
  ["an empty list", []],
  ["a non-list", section],
])("rejects %s before querying", async (_, paths) => {
  expect((await request(paths)).status).toBe(400);
  expect(fetchRows).not.toHaveBeenCalled();
});

it("queries an address containing a comma and parentheses as one value", async () => {
  const path = "us/statute/26/21(a,b)";
  const response = await request([path]);
  expect(await response.json()).toEqual({ headings: { [path]: null } });
  expect(new URL(fetchRows.mock.calls[0]![0]).searchParams.get("citation_path"))
    .toBe(`in.("${path}")`);
});

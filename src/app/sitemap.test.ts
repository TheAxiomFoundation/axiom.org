import { expect, it, vi } from "vitest";

/** 2,500 provisions, in the order of their paths. */
const { provisions, supabaseCorpus } = vi.hoisted(() => {
  const provisions = Array.from({ length: 2500 }, (_, i) => ({
    citation_path: `us/statute/1/${String(i).padStart(4, "0")}`,
    updated_at: "2026-01-01",
    has_rulespec: false,
  }));
  const query = {
    select: () => query,
    not: () => query,
    order: () => query,
    range: async (from: number, to: number) => ({
      data: provisions.slice(from, to + 1),
      error: null,
    }),
  };
  return { provisions, supabaseCorpus: { from: () => query } };
});
vi.mock("@/lib/supabase", () => ({ supabaseCorpus }));

import sitemap, { generateSitemaps } from "./sitemap";

/** The law addresses of one part, asked for as Next.js 16 does. */
async function lawIn(part: number): Promise<string[]> {
  const entries = await sitemap({ id: Promise.resolve(String(part)) });
  return entries
    .map((entry) => new URL(entry.url).pathname.slice(1))
    .filter((path) => path.startsWith("us/"));
}

it("lists every provision once over its parts, in order", async () => {
  const parts = await Promise.all(generateSitemaps().map(({ id }) => lawIn(id)));
  expect(parts.map((part) => part.length).slice(0, 4)).toEqual([1000, 1000, 500, 0]);
  expect(parts.flat()).toEqual(provisions.map((row) => row.citation_path));
});

it("lists the site's own pages in the first part only", async () => {
  const pages = async (part: string) =>
    (await sitemap({ id: Promise.resolve(part) })).filter(
      (entry) => !entry.url.includes("/us/")
    ).length;
  expect(await pages("0")).toBeGreaterThan(5);
  expect(await pages("1")).toBe(0);
  expect(await pages("5")).toBe(0);
});

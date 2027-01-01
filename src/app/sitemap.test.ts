import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => ({
  value: { data: [] as unknown[], error: null as unknown },
}));
const feeds = vi.hoisted(() => ({
  roles: [] as unknown[] | null,
  posts: [] as unknown[],
}));

vi.mock("@/lib/supabase", () => ({
  supabaseCorpus: {
    from: () => ({
      select: () => ({
        not: () => ({
          order: () => ({ range: async () => rows.value }),
        }),
      }),
    }),
  },
}));
vi.mock("@/lib/ashby", () => ({ getRoles: async () => feeds.roles }));
vi.mock("@/lib/ghost", () => ({ getBlogPosts: async () => feeds.posts }));

import sitemap from "./sitemap";

const urls = async (id: number | string) =>
  (await sitemap({ id })).map((entry) => entry.url);

const role = {
  slug: "director-of-benefits-policy",
  listed: true,
  publishedAt: "2026-12-30T01:52:41.632+00:00",
};
const post = { slug: "axiom-launch", publishedAt: "2026-07-28T12:00:00.000Z" };
const provision = {
  citation_path: "us/statute/7/2014",
  updated_at: "2026-11-02T00:00:00Z",
  has_rulespec: true,
};

beforeEach(() => {
  rows.value = { data: [provision], error: null };
  feeds.roles = [role];
  feeds.posts = [post];
});

describe("sitemap", () => {
  it("lists the marketing pages, the open roles and the blog posts in the first sitemap", async () => {
    const first = await urls(0);
    for (const path of ["/", "/careers", "/blog", "/coverage", "/roadmap", "/privacy"]) {
      expect(first).toContain(`https://axiom.org${path}`);
    }
    expect(first).toContain("https://axiom.org/careers/director-of-benefits-policy");
    expect(first).toContain("https://axiom.org/blog/axiom-launch");
    expect(first).toContain("https://axiom.org/us/statute/7/2014");
  });

  it("dates a role and a post by when each was published", async () => {
    const entries = await sitemap({ id: 0 });
    const dated = (url: string) =>
      (entries.find((entry) => entry.url === url)?.lastModified as Date).toISOString();
    expect(dated("https://axiom.org/careers/director-of-benefits-policy")).toBe(
      "2026-12-30T01:52:41.632Z",
    );
    expect(dated("https://axiom.org/blog/axiom-launch")).toBe("2026-07-28T12:00:00.000Z");
  });

  it("keeps a role shared by direct link only out of the sitemap", async () => {
    feeds.roles = [{ ...role, listed: false }];
    expect(await urls(0)).not.toContain(
      "https://axiom.org/careers/director-of-benefits-policy",
    );
  });

  it("still serves the pages and provisions when Ashby and Ghost do not answer", async () => {
    feeds.roles = null;
    feeds.posts = [];
    const first = await urls(0);
    expect(first).toContain("https://axiom.org/careers");
    expect(first).toContain("https://axiom.org/us/statute/7/2014");
    expect(first.filter((url) => url.includes("/careers/"))).toEqual([]);
  });

  it("puts them in the first sitemap only, also when it holds no provisions", async () => {
    expect(await urls("1")).toEqual(["https://axiom.org/us/statute/7/2014"]);
    rows.value = { data: [], error: null };
    expect(await urls(0)).toContain("https://axiom.org/blog/axiom-launch");
    expect(await urls(1)).toEqual([]);
  });

  it("fails instead of serving a short sitemap when the provisions do not load", async () => {
    rows.value = { data: [], error: { message: "timeout" } };
    await expect(sitemap({ id: 0 })).rejects.toThrow();
  });
});

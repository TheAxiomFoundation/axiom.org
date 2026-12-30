import { afterEach, describe, expect, it, vi } from "vitest";
import { expectCompleteShareCard } from "@/test/share-card";
import { generateMetadata } from "./page";

const job = {
  id: "eae5807f-8e53-45ca-a7af-2cbecab0569c",
  title: "Forward Deployed Engineer, Government",
  location: "New York City",
  employmentType: "FullTime",
  applyUrl: "https://jobs.ashbyhq.com/x/1/application",
};

const metadataFor = (role: string) =>
  generateMetadata({
    params: Promise.resolve({ role }),
    searchParams: Promise.resolve({}),
  });

afterEach(() => vi.unstubAllGlobals());

describe("/careers/[role] share card", () => {
  it("names the role and carries a complete card", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [job] })));
    const metadata = await metadataFor("forward-deployed-engineer-government");
    expect(metadata.title).toBe("Forward Deployed Engineer, Government — Axiom Foundation");
    expectCompleteShareCard(metadata.openGraph, {
      path: "/careers/forward-deployed-engineer-government",
    });
    expect(metadata.openGraph).toMatchObject({
      title: "Forward Deployed Engineer, Government at the Axiom Foundation",
    });
  });

  it("keeps a posting shared by direct link out of search results", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ jobs: [{ ...job, isListed: false }] })),
    );
    const metadata = await metadataFor("forward-deployed-engineer-government");
    expect(metadata.robots).toEqual({ index: false });
  });

  it("falls back to the careers title, and the layout's card, for a role it cannot find", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    const metadata = await metadataFor("no-such-role");
    expect(metadata.title).toBe("Careers — Axiom Foundation");
    expect(metadata).not.toHaveProperty("openGraph");
  });
});

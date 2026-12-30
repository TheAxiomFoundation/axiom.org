import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// The corpus reads go through the Data Cache in the app; here they run directly.
vi.mock("next/cache", () => ({ unstable_cache: <T,>(fn: T) => fn }));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect to ${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

vi.mock("@/lib/axiom/section-page", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/axiom/section-page")>()),
  resolveSection: vi.fn(),
}));

vi.mock("@/lib/axiom/browse-page", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/axiom/browse-page")>()),
  getBrowsePageData: vi.fn(async () => null),
}));

import { notFound } from "next/navigation";
import { getBrowsePageData } from "@/lib/axiom/browse-page";
import { corpusReadFetch } from "@/lib/axiom/corpus-read";
import { resolveSection } from "@/lib/axiom/section-page";
import SectionPage from "./page";

const visit = (path: string) =>
  SectionPage({
    params: Promise.resolve({ segments: path.split("/").filter(Boolean) }),
    searchParams: Promise.resolve({}),
  });

beforeEach(() => {
  vi.mocked(notFound).mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("v2 reader when the database does not answer", () => {
  it("shows the unavailable notice, not a 404, for a path it could not resolve", async () => {
    // The resolution's reads get a Cloudflare 522 and find no provision.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 522 })));
    vi.mocked(resolveSection).mockImplementation(async () => {
      await corpusReadFetch("https://db.example.test/rest/v1/current_provisions");
      return null;
    });

    render(await visit("/us/statute/42/609/a/8/A/i/I"));

    expect(screen.getByTestId("browse-unavailable")).toHaveTextContent(
      "us/statute/42/609/a/8/A/i/I"
    );
    expect(notFound).not.toHaveBeenCalled();
  });

  it.each([
    ["at browse depth", "/us/statute/99"],
    ["below it", "/us/statute/42/609"],
  ])("shows the notice when a list came back empty while a read failed, %s", async (_, path) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    vi.mocked(resolveSection).mockResolvedValue(null);
    vi.mocked(getBrowsePageData).mockImplementationOnce(async () => {
      await corpusReadFetch("https://db.example.test/rest/v1/current_navigation_nodes");
      return null;
    });

    render(await visit(path));

    expect(screen.getByTestId("browse-unavailable")).toBeInTheDocument();
    expect(notFound).not.toHaveBeenCalled();
  });

  it("still answers 404 for a path the database says does not exist", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { status: 200 })));
    vi.mocked(resolveSection).mockImplementation(async () => {
      await corpusReadFetch("https://db.example.test/rest/v1/current_provisions");
      return null;
    });

    await expect(visit("/us/statute/42/609/a/8/A/i/I")).rejects.toThrow("not found");
  });
});

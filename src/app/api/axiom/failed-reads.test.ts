import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sitemap from "@/app/sitemap";
import { resetOpsLive } from "@/lib/axiom/ops-live";
import { resetGitHubClient } from "@/lib/github/client";
import {
  corpusFetch,
  FAILURES,
  failGitHub,
  failWith,
  readCount,
} from "@/test/corpus-fake";
import { GET as documents } from "./documents/route";
import { GET as documentAt } from "./documents/[...path]/route";
import { GET as resolve } from "./resolve/[...path]/route";
import { GET as search } from "./search/route";
import { GET as source } from "./source/[...path]/route";
import { GET as tree } from "./tree/route";

const request = (query = "") => new NextRequest(`https://site.example/api${query}`);
const at = (path: string) => ({ params: Promise.resolve({ path: path.split("/") }) });

/** Status, body and what a cache may do with the answer. */
async function read(answer: Promise<Response>) {
  const response = await answer;
  return {
    status: response.status,
    kept: /max-age=[1-9]/.test(response.headers.get("cache-control") ?? ""),
    body: await response.text(),
  };
}

beforeEach(() => {
  resetOpsLive();
  resetGitHubClient();
  failWith(null);
  failGitHub(false);
  vi.stubGlobal("fetch", corpusFetch);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("an interface when one of its reads fails", () => {
  it.each<[string, number, () => Promise<Response>]>([
    ["resolve", 200, () => resolve(request(), at("us/statute/26/32"))],
    ["resolve, missing", 404, () => resolve(request(), at("xx/statute/26/32"))],
    ["source", 200, () => source(request(), at("us/statute/42/602"))],
    ["source, missing", 404, () => source(request(), at("us/statute/26/99999"))],
    ["document", 200, () => documentAt(request("?depth=1"), at("us/statute/26/32"))],
    ["document, missing", 404, () => documentAt(request(), at("us/statute/99"))],
    ["documents by parent", 200, () => documents(request("?parent_citation_path=us/statute/26"))],
    ["documents, parent missing", 404, () => documents(request("?parent_citation_path=us/statute/99"))],
    ["tree", 200, () => tree(request("?jurisdiction=us&segments=statute/26"))],
    ["tree, missing", 404, () => tree(request("?jurisdiction=us&segments=statute/99"))],
  ])("%s: gives the whole answer or 503, and never keeps the 503", async (_, status, call) => {
    const healthy = await read(call());
    expect(healthy.status).toBe(status);
    const reads = readCount();
    expect(reads).toBeGreaterThan(0);

    let failed = 0;
    for (const [failure, answer] of Object.entries(FAILURES)) {
      // The client asks again after a timeout, which takes seconds.
      if (failure === "no answer in time") continue;
      for (let failing = 0; failing < reads; failing++) {
        resetOpsLive();
        failWith((n) => (n === failing ? answer() : null));
        const result = await read(call());
        if (result.status === 503) {
          expect(result.kept, failure).toBe(false);
          failed += 1;
        } else expect(result, `${failure} at read ${failing}`).toEqual(healthy);
      }
    }
    expect(failed).toBeGreaterThan(0);
  });
});

it("says in the tree when the rule marks did not load", async () => {
  const level = async () =>
    (await tree(request("?jurisdiction=us&segments=statute/26"))).json();
  expect(await level()).not.toHaveProperty("encodingsUnavailable");
  resetGitHubClient();
  failGitHub(true);
  expect(await level()).toMatchObject({ encodingsUnavailable: true });
});

it("keeps no search that found headings only", async () => {
  const find = () => search(request("?q=Section 602"));
  const complete = await find();
  expect(complete.headers.get("cache-control")).toBe("public, max-age=60");
  failWith((_, name) => (name === "search_provisions" ? FAILURES["status 500"]!() : null));
  const partial = await find();
  expect(await partial.json()).toMatchObject({
    incomplete: true,
    corpus: [{ citation_path: "us/statute/42/602" }],
  });
  expect(partial.headers.get("cache-control")).toBe("no-store");
});

it("says that a document id is wrong, rather than ask to try again", async () => {
  failWith(async () =>
    Response.json({ code: "22P02", message: "invalid input syntax for type uuid" }, { status: 400 })
  );
  expect((await documents(request("?id=abc"))).status).toBe(400);
});

describe("the sitemap when its read fails", () => {
  it("throws instead of listing fewer addresses", async () => {
    expect((await sitemap({ id: 0 })).length).toBeGreaterThan(20);
    expect(await sitemap({ id: 1 })).toEqual([]);
    for (const failure of ["status 500", "status 522", "status 404 without a body"]) {
      for (const id of [0, 1]) {
        failWith(() => FAILURES[failure]!());
        await expect(sitemap({ id }), failure).rejects.toThrow("did not load");
      }
    }
  });
});

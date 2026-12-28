import { renderToReadableStream } from "react-dom/server.browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Data Cache: keeps what a read returned, and nothing when it threw.
const kept = vi.hoisted(() => new Map<string, string>());
vi.mock("next/cache", () => ({
  unstable_cache:
    (read: () => Promise<unknown>, key: string[]) => async () => {
      const name = JSON.stringify(key);
      if (!kept.has(name)) kept.set(name, JSON.stringify((await read()) ?? null));
      return JSON.parse(kept.get(name)!);
    },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (url: string) => {
    throw new Error(`redirect to ${url}`);
  },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
  usePathname: () => "/",
}));

import { resetOpsLive } from "@/lib/axiom/ops-live";
import { _resetRawFetchCache } from "@/lib/axiom/rulespec/raw-cache";
import { resetGitHubClient } from "@/lib/github/client";
import {
  corpusFetch,
  FAILURES,
  failGitHub,
  failWith,
  LAW_TEXTS,
  readCount,
  RULE_NAMES,
} from "@/test/corpus-fake";
import SectionPage from "./page";

const SCREEN = "the unavailable screen";
const NOT_FOUND = "not found";

/** What a visitor reads at a path. */
async function visit(path: string): Promise<string> {
  try {
    const page = await SectionPage({
      params: Promise.resolve({ segments: path.split("/") }),
      searchParams: Promise.resolve({}),
    });
    const errors: unknown[] = [];
    const stream = await renderToReadableStream(page, {
      onError: (error) => void errors.push(error),
    });
    await stream.allReady;
    const html = await new Response(stream).text();
    if (errors.length > 0) throw errors[0];
    if (html.includes('data-testid="browse-unavailable"')) return SCREEN;
    return html.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, " ").replace(/\s+/g, " ");
  } catch (error) {
    if ((error as Error).message === NOT_FOUND) return NOT_FOUND;
    throw error;
  }
}

/** A new server instance. */
function restart() {
  resetOpsLive();
  resetGitHubClient();
  _resetRawFetchCache();
}

const LINE = /We couldn(&#x27;|')t load the rules for this section/;

const found = (words: string[], text: string) =>
  words.filter((word) => text.includes(word) || text.includes(word.replace(/_/g, " ")));

beforeEach(() => {
  kept.clear();
  restart();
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

describe("a law page when one of its reads fails", () => {
  it.each([
    ["us/statute/26/32", "a section with rules"],
    ["us/statute/26/33", "a section without rules"],
    ["us/statute/42/602/a/1/A", "a deep paragraph"],
    ["us/statute/42/700", "a section stored in parts only"],
    ["us/regulation/7/273/10", "a regulation with subsections and rules"],
    ["us/regulation/7/273/10/e/2", "a citation deeper than the stored text"],
    ["us/statute/26/33/(a)", "a citation typed with a parenthesis"],
    ["us/guidance/irs/notice-1/page-1", "a page of a notice"],
    ["us/regulation/7/273", "a part, listed"],
    ["us/regulation/7/273/subpart-D", "a subpart that only the index has"],
    ["us/statute/26", "a title"],
    ["us", "a jurisdiction"],
    ["us/statute/26/99999", "a section that doesn't exist"],
    ["us/statute/99", "a title that doesn't exist"],
    ["us/statute/90/5", "a section that doesn't exist, in a title that stands twice"],
  ])("%s: shows all of the law or the unavailable screen (%s)", async (path, what) => {
    const healthy = await visit(path);
    expect(healthy === NOT_FOUND).toBe(what.includes("doesn't exist"));
    expect(healthy).not.toBe(SCREEN);
    expect(healthy).not.toMatch(LINE);
    const reads = readCount();
    expect(reads).toBeGreaterThan(3);
    const law = found(LAW_TEXTS, healthy);
    const rules = found(RULE_NAMES, healthy);

    for (const [failure, answer] of Object.entries(FAILURES)) {
      for (let failing = 0; failing < reads; failing++) {
        const at = `${failure} at read ${failing}`;
        kept.clear();
        restart();
        failWith((read) => (read === failing ? answer() : null));
        const page = await visit(path);

        if (page !== SCREEN && page !== healthy) {
          expect(page, at).not.toBe(NOT_FOUND);
          expect(page, at).not.toContain("Nothing has been ingested");
          expect(found(LAW_TEXTS, page), at).toEqual(law);
          expect(found(RULE_NAMES, page), at).toEqual(
            LINE.test(page) ? [] : rules
          );
        }

        // Nothing incomplete is kept: the next visitor gets the whole page.
        restart();
        failWith(null);
        expect(await visit(path), `after ${at}`).toBe(healthy);
      }
    }
  });
});

describe("a law page when GitHub fails", () => {
  it.each([
    ["us/statute/26", "Section 32"],
    ["us", "Statutes"],
    ["us/statute/26/33", "Second text of 33."],
  ])("%s: shows the law and says that its rules did not load", async (path, law) => {
    failGitHub(true);
    const page = await visit(path);
    expect(page).toContain(law);
    expect(page).toMatch(LINE);

    // Not kept either, although every database read answered.
    restart();
    failGitHub(false);
    expect(await visit(path)).not.toMatch(LINE);
  });

  it("us/statute/99: doesn't say that a title doesn't exist", async () => {
    failGitHub(true);
    expect(await visit("us/statute/99")).toBe(SCREEN);
  });
});

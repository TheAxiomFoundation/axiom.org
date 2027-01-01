import fc from "fast-check";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SectionReader } from "@/components/axiom/section/section-reader";
import { DataUnavailableError } from "@/lib/data-unavailable";
import type { Rule, RuleEncodingData } from "@/lib/supabase";

vi.mock("next/navigation", () => ({
  useSearchParams: () => null,
  useRouter: () => ({ push: vi.fn() }),
}));

/**
 * Integration-shaped tests for getSectionPageData: the Supabase
 * clients and navigation-index reads are mocked at the module
 * boundary; assembly logic (fallback walk, chunking, toc, neighbor
 * resolution, encoding mapping) runs for real.
 */

const { fromMock, encodingsFromMock, getRuleReferencesMock, getRuleEncodingMock } =
  vi.hoisted(() => ({
    fromMock: vi.fn(),
    encodingsFromMock: vi.fn(),
    getRuleReferencesMock: vi.fn(),
    getRuleEncodingMock: vi.fn(),
  }));
const { getProvisionByCitationPathMock } = vi.hoisted(() => ({
  getProvisionByCitationPathMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabaseCorpus: { from: fromMock },
  supabaseEncodings: { from: encodingsFromMock },
  getRuleReferences: getRuleReferencesMock,
  getRuleEncoding: getRuleEncodingMock,
}));

vi.mock("@/lib/axiom/navigation-index/read", () => ({
  getProvisionByCitationPath: getProvisionByCitationPathMock,
}));

// The descendant-file aggregation has its own tests
// (section-encoding.test.ts); here it stays inert so the primary
// getRuleEncoding path drives the assertions.
vi.mock("@/lib/axiom/rulespec/repo-listing", () => ({
  findEncodedDescendants: vi.fn(async () => []),
  fetchEncodedFile: vi.fn(async () => null),
}));

vi.mock("@/lib/tree-data", () => ({
  resolveAxiomPath: (segments: string[]) =>
    segments.length >= 2
      ? {
          phase: "rule",
          jurisdiction: { slug: segments[0], hasCitationPaths: true },
          ruleSegments: segments.slice(1),
        }
      : { phase: "jurisdiction-picker", jurisdiction: null, ruleSegments: [] },
  buildBreadcrumbs: (segments: string[]) =>
    segments.map((segment, index) => ({
      label: segment,
      href: "/" + segments.slice(0, index + 1).join("/"),
    })),
}));

import {
  getSectionCorpusReads,
  getSectionEncodingReads,
  getSectionPageData,
  getSectionPageDataFromResolution,
  resolveSection,
  rulespecSourceCitationPath,
  structuralFocus,
} from "./section-page";
import { _resetRuntimeApiCache } from "@/lib/axiom/runtime/api";
import {
  AXIOM_APP_URL,
  buildLegislationJsonLd,
  metadataForResolution,
} from "./metadata";
import { serializeJsonLd } from "@/lib/json-ld";
import { hostileString } from "@/test/hostile-strings";


// A synthetic gated ("xg") family: with every real family public, the
// gate has no live instance to test against.
vi.mock("@/lib/axiom/rulespec-families", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/axiom/rulespec-families")>();
  return {
    ...actual,
    RULESPEC_FAMILIES: Object.freeze([
      ...actual.RULESPEC_FAMILIES,
      { slug: "xg", repo: "rulespec-xg", appVisibility: "experimental" },
    ]),
  };
});
vi.mock("@/lib/axiom/jurisdictions-seed", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/axiom/jurisdictions-seed")>();
  return {
    ...actual,
    JURISDICTIONS_SEED: [
      ...actual.JURISDICTIONS_SEED,
      { slug: "xg", label: "Xgated", hasCitationPaths: true },
    ],
  };
});

/** Chainable query stub: every builder method returns the chain, the
 *  chain is thenable, and maybeSingle resolves the same result. */
function chain(result: { data: unknown; error: unknown }) {
  const self: Record<string, unknown> = {};
  for (const method of [
    "select",
    "gte",
    "lt",
    "gt",
    "eq",
    "is",
    "order",
    "limit",
    "abortSignal",
    "or",
    "in",
    "not",
    "contains",
  ]) {
    self[method] = () => self;
  }
  // An empty list is "no row" for a single one.
  self.maybeSingle = () =>
    Promise.resolve(Array.isArray(result.data) ? { ...result, data: null } : result);
  self.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(result).then(resolve);
  return self;
}

function rule(citationPath: string, overrides: Partial<Rule> = {}): Rule {
  return {
    id: `id-${citationPath}`,
    jurisdiction: "us",
    doc_type: "statute",
    parent_id: null,
    level: citationPath.split("/").length,
    ordinal: null,
    heading: "Heading",
    body: "(a) First subsection text.\n\n(b) Second subsection text.",
    effective_date: null,
    repeal_date: null,
    source_url: null,
    source_path: null,
    citation_path: citationPath,
    rulespec_path: null,
    has_rulespec: false,
    created_at: "",
    updated_at: "",
    ...overrides,
  };
}

const NAV_NODE = {
  id: "nav-1",
  jurisdiction: "us",
  doc_type: "statute",
  path: "us/statute/26/32",
  parent_path: "us/statute/26",
  segment: "32",
  label: "§ 32",
  sort_key: "0032",
  depth: 3,
  provision_id: null,
  citation_path: "us/statute/26/32",
  has_children: false,
  child_count: 0,
  has_rulespec: true,
  encoded_descendant_count: 0,
  status: null,
};

const YAML = [
  "format: rulespec/v1",
  "module:",
  "  name: eitc",
  "rules:",
  "  - name: rule_a",
  "    kind: derived",
  "    source: 26 USC 32(a)",
  "    versions:",
  "      - effective_from: '2026-01-01'",
  "        formula: 'x'",
].join("\n");

function queueTables(queues: Record<string, Array<{ data: unknown; error: unknown }>>) {
  fromMock.mockImplementation((table: string) => {
    const next = queues[table]?.shift();
    return chain(next ?? { data: [], error: null });
  });
}

beforeEach(() => {
  fromMock.mockReset();
  encodingsFromMock
    .mockReset()
    .mockImplementation(() => chain({ data: [], error: null }));
  getRuleReferencesMock.mockReset().mockResolvedValue([]);
  getRuleEncodingMock.mockReset().mockResolvedValue(null);
  getProvisionByCitationPathMock.mockReset();
});

describe("getSectionPageData", () => {
  it("assembles a section-granular page: chunks, toc, neighbors, encoding map", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(rule("us/statute/26/32"));
    getRuleEncodingMock.mockResolvedValue({ rulespec_content: YAML });
    queueTables({
      current_provisions: [{ data: [], error: null }], // empty subtree
      current_navigation_nodes: [
        { data: NAV_NODE, error: null }, // current node
        { data: [{ path: "us/statute/26/31", citation_path: "us/statute/26/31", label: "§ 31" }], error: null }, // prev
        { data: [{ path: "us/statute/26/33", citation_path: null, label: "§ 33" }], error: null }, // next
      ],
    });

    const data = await getSectionPageData(["us", "statute", "26", "32"]);
    expect(data).not.toBeNull();
    expect(data!.citationPath).toBe("us/statute/26/32");
    expect(data!.focusAnchor).toBeNull();
    expect(data!.bodyChunks.map((chunk) => chunk.anchor)).toEqual(["a", "b"]);
    expect(data!.toc.map((entry) => entry.anchor)).toEqual(["a", "b"]);
    expect(data!.prev).toEqual({
      citationPath: "us/statute/26/31",
      label: "§ 31",
    });
    // next falls back to path when citation_path is null
    expect(data!.next).toEqual({
      citationPath: "us/statute/26/33",
      label: "§ 33",
    });
    expect(data!.encodedRules).toEqual([
      { name: "rule_a", kind: "derived", anchors: ["a"] },
    ]);
    expect(data!.breadcrumbs.at(-1)?.label).toBe("32");
  });

  it("prefers descendant rows over body chunks when they exist", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(rule("us/statute/26/32"));
    queueTables({
      current_provisions: [
        {
          data: [
            rule("us/statute/26/32/a/1", { heading: null }),
            rule("us/statute/26/32/a", { heading: "In general" }),
          ],
          error: null,
        },
      ],
      current_navigation_nodes: [{ data: null, error: null }],
    });

    const data = await getSectionPageData(["us", "statute", "26", "32"]);
    expect(data!.provisions.map((p) => p.anchor)).toEqual(["a", "a-1"]);
    expect(data!.bodyChunks).toEqual([]);
    expect(data!.toc[0].label).toBe("(a) In general");
    expect(data!.prev).toBeNull();
    expect(data!.next).toBeNull();
  });

  it("walks up to the nearest ingested ancestor and sets the focus anchor", async () => {
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === "us/statute/26/32" ? rule(path) : null)
    );
    queueTables({
      current_provisions: [{ data: [], error: null }],
      current_navigation_nodes: [{ data: null, error: null }],
    });

    const data = await getSectionPageData(["us", "statute", "26", "32", "a", "1"]);
    expect(data!.citationPath).toBe("us/statute/26/32");
    expect(data!.focusAnchor).toBe("a");
  });

  it("renders the section unfocused when the cited anchor cannot be located", async () => {
    // Subsection markers vary by ingest ("(3)" vs "3.") and Source
    // links append them best-effort — a body-bearing section still
    // satisfies the citation, just without a focus highlight.
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === "us/statute/26/32" ? rule(path) : null)
    );
    queueTables({
      current_provisions: [{ data: [], error: null }],
      current_navigation_nodes: [{ data: null, error: null }],
    });

    // The fixture body only has subsections (a) and (b) — "z" is not
    // among them, so the section renders without a focus anchor.
    const data = await getSectionPageData(["us", "statute", "26", "32", "z"]);
    expect(data!.citationPath).toBe("us/statute/26/32");
    expect(data!.focusAnchor).toBeNull();
  });

  it("still 404s when only a bodyless container satisfies the walk-up", async () => {
    // /us/statute/26/2011 with §2011 missing must 404, not silently
    // render Title 26 as though it satisfied the URL.
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(
        path === "us/statute/26" ? rule(path, { body: null }) : null
      )
    );
    queueTables({
      current_provisions: [{ data: [], error: null }],
      current_navigation_nodes: [{ data: null, error: null }],
    });

    const data = await getSectionPageData(["us", "statute", "26", "2011"]);
    expect(data).toBeNull();
  });

  it("falls back to the en-dash spelling for hyphenated section ids", async () => {
    // Corpus stores us/statute/42/1396u–1 (en dash); the URL arrives
    // with the hyphen everyone types.
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(
        path === "us/statute/42/1396u–1" ? rule(path) : null
      )
    );
    queueTables({
      current_provisions: [
        { data: [], error: null }, // hyphen subtree probe: empty
        { data: [], error: null }, // post-resolve subtree fetch
      ],
      current_navigation_nodes: [{ data: null, error: null }],
    });

    const data = await getSectionPageData(["us", "statute", "42", "1396u-1"]);
    expect(data).not.toBeNull();
    expect(data!.citationPath).toBe("us/statute/42/1396u–1");
  });

  it.each([
    ["us-mt", "statute", "15-1-1"],
    // No served document type has a hyphen today; this pins that one keeps it.
    ["us-mt", "court-rules", "15-1-1"],
  ])(
    "retries with en dashes after the document type only: %s/%s/%s",
    async (slug, docType, section) => {
      const stored = `${slug}/${docType}/${section.replace(/-/g, "–")}`;
      getProvisionByCitationPathMock.mockImplementation((path: string) =>
        Promise.resolve(path === stored ? rule(path) : null)
      );
      queueTables({
        current_provisions: [
          { data: [], error: null }, // hyphen subtree probe: empty
          { data: [], error: null }, // post-resolve subtree fetch
        ],
        current_navigation_nodes: [{ data: null, error: null }],
      });

      const resolution = await resolveSection([slug, docType, section]);
      expect(resolution).not.toBeNull();
      expect(resolution!.citationPath).toBe(stored);
      const looked = getProvisionByCitationPathMock.mock.calls.map(
        ([path]) => path as string
      );
      expect(looked).toContain(stored);
      for (const path of looked) {
        const [lookedSlug, lookedDocType] = path.split("/");
        expect(lookedSlug).toBe(slug);
        expect(lookedDocType).toBe(docType);
      }
    }
  );

  it("returns null when nothing at, below, or above the path is ingested", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(null);
    // The subtree probe (new root-less-section path) finds nothing.
    queueTables({ current_provisions: [{ data: [], error: null }] });
    const data = await getSectionPageData(["us", "statute", "99", "9999"]);
    expect(data).toBeNull();
  });

  it("synthesizes a root over an ingested subtree when the section row is missing", async () => {
    // 42 USC 1396a shape: descendants exist, the section row does not.
    getProvisionByCitationPathMock.mockResolvedValue(null);
    queueTables({
      current_provisions: [
        {
          data: [
            rule("us/statute/42/1396a/a"),
            rule("us/statute/42/1396a/a/10"),
            rule("us/statute/42/1396a/e"),
          ],
          error: null,
        },
      ],
      current_navigation_nodes: [
        {
          data: {
            jurisdiction: "us",
            doc_type: "statute",
            path: "us/statute/42/1396a",
            parent_path: "us/statute/42",
            sort_key: "x",
            label: "§ 1396a - State plans for medical assistance",
          },
          error: null,
        },
        // Second navigation lookup (neighbors pass) finds nothing.
        { data: null, error: null },
      ],
    });

    const data = await getSectionPageData(["us", "statute", "42", "1396a"]);
    expect(data).not.toBeNull();
    expect(data!.citationPath).toBe("us/statute/42/1396a");
    expect(data!.root.id).toBe("synthetic:us/statute/42/1396a");
    expect(data!.root.heading).toBe(
      "§ 1396a - State plans for medical assistance"
    );
    expect(data!.provisions.map((p) => p.anchor)).toEqual([
      "a",
      "a-10",
      "e",
    ]);
    expect(data!.toc.map((entry) => entry.anchor)).toEqual(["a", "e"]);
  });

  it("returns null for unresolvable paths", async () => {
    expect(await getSectionPageData(["us"])).toBeNull();
  });

  it("shows the law without its neighbors and citations when those reads fail", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(rule("us/statute/26/32"));
    getRuleReferencesMock.mockRejectedValue(new Error("rpc down"));
    queueTables({
      current_navigation_nodes: [{ data: null, error: { message: "boom" } }],
    });

    const data = await getSectionPageData(["us", "statute", "26", "32"]);
    expect(data!.bodyChunks.map((chunk) => chunk.anchor)).toEqual(["a", "b"]);
    expect(data!.rootRefs).toEqual([]);
    expect(data!.prev).toBeNull();
    expect(data!.next).toBeNull();
    expect(data!.rulesUnavailable).toBeUndefined();
  });

  it("shows the law and says so when its rules did not load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    getProvisionByCitationPathMock.mockResolvedValue(rule("us/statute/26/32"));
    getRuleEncodingMock.mockRejectedValue(new DataUnavailableError());
    queueTables({});

    const data = await getSectionPageData(["us", "statute", "26", "32"]);
    expect(data!.rulesUnavailable).toBe(true);
    expect(data!.encoding).toBeNull();
    expect(data!.encodedRules).toEqual([]);
    const html = renderToStaticMarkup(createElement(SectionReader, { data: data! }));
    expect(html).toContain("rules-unavailable");
    expect(html).toContain("First subsection text.");
    expect(html).toContain("Second subsection text.");
  });

  it("throws when the subsections did not load", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(rule("us/statute/26/32"));
    queueTables({
      current_provisions: [{ data: null, error: { message: "boom" } }],
    });

    await expect(getSectionPageData(["us", "statute", "26", "32"])).rejects.toThrow(
      DataUnavailableError
    );
  });

  it.each([
    { status: "match", observedAt: "2026-10-03T12:00:00.000Z", showsChip: true },
    { status: "known_difference", observedAt: "2026-10-03T12:00:00.000Z", showsChip: false },
    { status: "diff", observedAt: "2026-10-03T12:00:00.000Z", showsChip: false },
    { status: "match", observedAt: "2026-09-26T12:00:00.000Z", showsChip: false },
    // Dated ahead of the clock (set below to 08:00:00.000Z): hidden,
    // except within the five-minute clock-skew tolerance.
    { status: "match", observedAt: "2099-10-08T12:00:00.000Z", showsChip: false },
    { status: "match", observedAt: "2026-10-04T08:05:00.000Z", showsChip: true },
    { status: "match", observedAt: "2026-10-04T08:05:00.001Z", showsChip: false },
    // No UTC offset: hidden whatever the server's timezone.
    { status: "match", observedAt: "2026-10-04T07:30:00", showsChip: false },
    { status: "match", observedAt: "2026-10-04T09:30:00+02:00", showsChip: true },
    { status: null, observedAt: null, showsChip: false },
  ])("reads latest $status results observed $observedAt without running parity; chip visibility is $showsChip", async ({ status, observedAt, showsChip }) => {
    // d1020: published fresh matches may show a chip; d875's hiding
    // behavior remains for missing, stale, future-dated, and nonmatching
    // results.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-04T08:00:00.000Z"));
    vi.stubEnv("AXIOM_RUNTIME_API_KEY", "test-key");
    _resetRuntimeApiCache();
    const envelope = (data: unknown) => ({
      ok: true,
      status: 200,
      json: async () => ({ status: "ok", data }),
    });
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.includes("/runtime/packages/us-co/co-snap/graph")) {
          return envelope({ graph: { rules: [{
            legalId: "us-co:regulations/10-ccr/4.410/a#rule_a",
            fileLegalId: "us-co:regulations/10-ccr/4.410/a",
            name: "rule_a",
          }] } });
        }
        if (url.includes("/runtime/packages")) {
          return envelope({ packages: [{
            program_id: "co-snap", jurisdiction: "us-co", mode: "compiled", status: "ready",
          }] });
        }
        if (url.includes("/parity/cases")) {
          return envelope({
            cases: [
              {
                id: "co-snap-us-co-family-1",
                program_id: "co-snap",
                jurisdiction: "us-co",
                external_comparisons: [
                  {
                    id: "co-snap-policyengine-current",
                    engine: "policyengine",
                    latest_result: status ? { status, observed_at: observedAt } : null,
                  },
                ],
              },
            ],
          });
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    try {
      getProvisionByCitationPathMock.mockResolvedValue(rule("us-co/regulation/10-ccr/4.410", {
        jurisdiction: "us-co", doc_type: "regulation",
      }));
      getRuleEncodingMock.mockResolvedValue({
        encoding_run_id: "test-run",
        citation: "10 CCR 4.410",
        session_id: null,
        file_path: "regulations/10-ccr/4.410.yaml",
        rulespec_content: YAML,
        final_scores: null,
        iterations: null,
        total_duration_ms: null,
        agent_type: null,
        agent_model: null,
        data_source: null,
        has_issues: null,
        note: null,
        timestamp: null,
        encoder_version: null,
      } satisfies RuleEncodingData);
      queueTables({
        current_provisions: [{ data: [], error: null }],
        current_navigation_nodes: [{ data: null, error: null }],
      });

      const data = await getSectionPageData(["us-co", "regulation", "10-ccr", "4.410"]);
      expect(data).not.toBeNull();
      // The runtime is live for this page: coverage asked it for packages.
      expect(requested.some((url) => url.includes("/runtime/packages"))).toBe(true);
      expect(requested.filter((url) => url.includes("/parity/cases"))).toHaveLength(1);
      expect(requested.filter((url) => url.includes("/parity/run"))).toEqual([]);
      expect(data).not.toHaveProperty("parity");
      expect(data!.externalComparisons?.engines[0].matchingCaseCount).toBe(showsChip ? 1 : 0);
      const html = renderToStaticMarkup(createElement(SectionReader, { data: data! }));
      expect(html.includes("Matches PolicyEngine")).toBe(showsChip);
      expect(html).not.toContain("PolicyEngine comparison");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      _resetRuntimeApiCache();
    }
  });
});

describe("resolveSection childless-leaf lift", () => {
  it("lifts an enumeration item to its bodied parent, focused", async () => {
    getProvisionByCitationPathMock.mockImplementation(async (path: string) => {
      if (path === "us/statute/26/21/c/1") {
        return rule("us/statute/26/21/c/1", {
          body: "$3,000 if there is 1 qualifying individual, or",
        });
      }
      if (path === "us/statute/26/21/c") {
        return rule("us/statute/26/21/c", {
          body:
            "The amount taken into account shall not exceed—\n\n" +
            "(1) $3,000 if there is 1 qualifying individual, or\n\n" +
            "(2) $6,000 if there are 2 or more.",
        });
      }
      return null;
    });
    queueTables({
      current_provisions: [
        { data: [], error: null }, // leaf subtree probe: childless
        { data: [], error: null }, // parent subtree
      ],
    });

    const resolution = await resolveSection([
      "us",
      "statute",
      "26",
      "21",
      "c",
      "1",
    ]);
    expect(resolution).not.toBeNull();
    expect(resolution!.citationPath).toBe("us/statute/26/21/c");
    expect(resolution!.focusAnchor).toBe("1");
  });

  it("keeps a leaf that has its own subtree", async () => {
    getProvisionByCitationPathMock.mockImplementation(async (path: string) =>
      path === "us-ny/regulation/18-nycrr/387/14/a/5"
        ? rule("us-ny/regulation/18-nycrr/387/14/a/5", {
            body: "(5) Categorical eligibility.",
          })
        : null
    );
    queueTables({
      current_provisions: [
        {
          data: [rule("us-ny/regulation/18-nycrr/387/14/a/5/i")],
          error: null,
        },
      ],
    });

    const resolution = await resolveSection([
      "us-ny",
      "regulation",
      "18-nycrr",
      "387",
      "14",
      "a",
      "5",
    ]);
    expect(resolution).not.toBeNull();
    expect(resolution!.citationPath).toBe(
      "us-ny/regulation/18-nycrr/387/14/a/5"
    );
    expect(resolution!.focusAnchor).toBeNull();
  });

  it("keeps a section-granular exact hit untouched", async () => {
    getProvisionByCitationPathMock.mockImplementation(async (path: string) =>
      path === "us/statute/26/32" ? rule("us/statute/26/32") : null
    );
    const resolution = await resolveSection(["us", "statute", "26", "32"]);
    expect(resolution).not.toBeNull();
    expect(resolution!.citationPath).toBe("us/statute/26/32");
    expect(resolution!.focusAnchor).toBeNull();
  });
});

describe("resolveSection climb through en-dash ancestors (#413)", () => {
  /** Serves these rows, and `under` as the rows below each path. */
  const serve = (rows: Rule[], under: Record<string, Rule[]> = {}) => {
    getProvisionByCitationPathMock.mockImplementation(
      async (path: string) => rows.find((row) => row.citation_path === path) ?? null
    );
    fromMock.mockImplementation(() => {
      const query = chain({ data: [], error: null });
      query.gte = vi.fn((_column: string, from: string) =>
        chain({ data: under[from.replace(/\/$/, "")] ?? [], error: null })
      );
      return query;
    });
  };
  const section = "us/statute/42/1395w–113";
  const requested = ["us", "statute", "42", "1395w-113", "z", "9"];

  it("stops at the en-dash section, not at the title above it", async () => {
    serve([rule("us/statute/42", { body: null }), rule(section, { body: "(z) Definitions." })]);
    expect(await resolveSection(requested)).toMatchObject({
      citationPath: section,
      requestedPath: requested.join("/"),
      focusAnchor: "z",
    });
  });

  it("prefers a deeper en-dash row to a shallower typed one, and the typed row at one depth", async () => {
    const typed = "us/statute/42/1395w-113";
    serve([rule(typed, { body: "Typed." }), rule(`${section}/z`, { body: "(9) Nine." })]);
    expect(await resolveSection(requested)).toMatchObject({ citationPath: `${section}/z`, focusAnchor: "9" });
    serve([rule(typed, { body: "Typed." }), rule(section, { body: "Stored." })]);
    expect(await resolveSection(requested)).toMatchObject({ citationPath: typed, focusAnchor: null });
  });

  it("focuses a subsection stored with an en dash", async () => {
    serve([rule(section, { body: "Text." })], { [section]: [rule(`${section}/a–1`)] });
    expect(await resolveSection(["us", "statute", "42", "1395w-113", "a-1", "9"])).toMatchObject({
      citationPath: section,
      focusAnchor: "a–1",
    });
  });

  it("still refuses a title that holds neither spelling", async () => {
    serve([rule("us/statute/42", { body: null })]);
    expect(await resolveSection(requested)).toBeNull();
  });

  it("still refuses a title whose section is stored only as subsections", async () => {
    serve([rule("us/statute/42", { body: null })], { "us/statute/42": [rule(`${section}/a`)] });
    expect(await resolveSection(requested)).toBeNull();
  });

  it("focuses (a–1), not (a)(1), under an en-dash section", async () => {
    serve([rule(section, { body: "Text." })], { [section]: [rule(`${section}/a/1`), rule(`${section}/a–1/2`)] });
    expect(await resolveSection(["us", "statute", "42", "1395w-113", "a-1", "9"])).toMatchObject({ focusAnchor: "a–1" });
  });

  it("reads each ancestor of a path without a hyphen once", async () => {
    serve([]);
    await resolveSection(["us", "statute", "26", "32", "z", "9"]);
    const reads = getProvisionByCitationPathMock.mock.calls.map(([path]) => path);
    expect(reads.filter((path) => path === "us/statute/26/32")).toHaveLength(1);
  });
});

describe("resolveSection policy-adjacent fallbacks (#191)", () => {
  it("crosswalks a policy path to its manual-classified corpus home", async () => {
    getProvisionByCitationPathMock.mockImplementation(async (path: string) =>
      path === "us-nc/manual/dhhs/glossary"
        ? rule("us-nc/manual/dhhs/glossary", { doc_type: "manual" })
        : null
    );
    queueTables({
      // Subtree probes along the miss ladder come back empty.
      current_provisions: [
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ],
    });

    const resolution = await resolveSection([
      "us-nc",
      "policy",
      "dhhs",
      "glossary",
    ]);
    expect(resolution).not.toBeNull();
    expect(resolution!.citationPath).toBe("us-nc/manual/dhhs/glossary");
    expect(resolution!.synthetic).toBe(false);
  });

  it("resolves through the rulespec mirror's corpus_citation_path", async () => {
    getProvisionByCitationPathMock.mockImplementation(async (path: string) =>
      path === "us-ak/guidance/dpa/standards/page-1"
        ? rule("us-ak/guidance/dpa/standards/page-1", { doc_type: "guidance" })
        : null
    );
    encodingsFromMock.mockImplementation(() =>
      chain({
        data: [
          {
            raw_yaml: [
              "module:",
              "  source_verification:",
              "    corpus_citation_path: us-ak/guidance/dpa/standards/page-1",
            ].join("\n"),
          },
        ],
        error: null,
      })
    );
    queueTables({
      current_provisions: [
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ],
    });

    const resolution = await resolveSection([
      "us-ak",
      "policy",
      "dpa",
      "standards",
    ]);
    expect(resolution).not.toBeNull();
    expect(resolution!.citationPath).toBe("us-ak/guidance/dpa/standards/page-1");
  });

  it("throws at whichever rung of the ladder a lookup fails", async () => {
    // A hyphen past the first segment exercises the en-dash retry too, and
    // the mirror names a corpus path of its own for the last rung.
    const segments = ["us-nc", "policy", "dhh-s", "glossary"];
    const mirror = () =>
      chain({
        data: [
          {
            raw_yaml:
              "module:\n  source_verification:\n    corpus_citation_path: us-nc/guidance/x/y",
          },
        ],
        error: null,
      });
    let lookups = 0;
    let failing = -1;
    const lookup = () => {
      if (lookups++ === failing) throw new DataUnavailableError();
    };
    getProvisionByCitationPathMock.mockImplementation(async () => {
      lookup();
      return null;
    });
    fromMock.mockImplementation(() => {
      const failed = lookups++ === failing;
      return chain(failed ? { data: null, error: { message: "boom" } } : { data: [], error: null });
    });
    encodingsFromMock.mockImplementation(() => {
      const failed = lookups++ === failing;
      return failed ? chain({ data: null, error: { message: "boom" } }) : mirror();
    });

    expect(await resolveSection(segments)).toBeNull();
    const all = lookups;
    expect(all).toBeGreaterThan(10);
    for (failing = 0; failing < all; failing++) {
      lookups = 0;
      await expect(resolveSection(segments), `lookup ${failing}`).rejects.toThrow(
        DataUnavailableError
      );
    }
  });

  it("takes two rows at one path for no single row, not for a failure", async () => {
    getProvisionByCitationPathMock.mockRejectedValue(
      new DataUnavailableError(undefined, { cause: { code: "PGRST116" } })
    );
    queueTables({});
    expect(await resolveSection(["us", "statute", "26", "32"])).toBeNull();
  });

  it("ignores an empty corpus_citation_path scalar instead of eating the next line", async () => {
    encodingsFromMock.mockImplementation(() =>
      chain({
        data: [
          {
            raw_yaml: [
              "module:",
              "  source_verification:",
              "    corpus_citation_path:",
              "    verified_by: someone/else",
            ].join("\n"),
          },
        ],
        error: null,
      })
    );
    getProvisionByCitationPathMock.mockResolvedValue(null);
    queueTables({
      current_provisions: Array.from({ length: 12 }, () => ({
        data: [],
        error: null,
      })),
    });

    const resolution = await resolveSection([
      "us",
      "policy",
      "irs",
      "rev-proc-2025-32",
      "earned-income-credit",
    ]);
    // No path extracted → the mirror rung yields nothing and the
    // ladder exhausts to a 404 rather than resolving "verified_by".
    expect(resolution).toBeNull();
  });

  it("reads the plural corpus_citation_paths list from the mirror", async () => {
    getProvisionByCitationPathMock.mockImplementation(async (path: string) =>
      path === "us/guidance/irs/rev-proc-2025-32/page-14"
        ? rule("us/guidance/irs/rev-proc-2025-32/page-14", {
            doc_type: "guidance",
          })
        : null
    );
    encodingsFromMock.mockImplementation(() =>
      chain({
        data: [
          {
            raw_yaml: [
              "module:",
              "  source_verification:",
              "    corpus_citation_paths:",
              "      - us/guidance/irs/rev-proc-2025-32/page-14",
              "      - us/guidance/irs/rev-proc-2025-32/page-15",
            ].join("\n"),
          },
        ],
        error: null,
      })
    );
    queueTables({
      current_provisions: Array.from({ length: 6 }, () => ({
        data: [],
        error: null,
      })),
    });

    const resolution = await resolveSection([
      "us",
      "policy",
      "irs",
      "rev-proc-2025-32",
      "earned-income-credit",
    ]);
    expect(resolution).not.toBeNull();
    expect(resolution!.citationPath).toBe(
      "us/guidance/irs/rev-proc-2025-32/page-14"
    );
  });

  it("still 404s a policy path with no crosswalk, mirror, or corpus home", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(null);
    queueTables({
      current_provisions: [
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ],
    });
    expect(
      await resolveSection(["us-zz", "policy", "nowhere", "at-all"])
    ).toBeNull();
  });
});

describe("rulespecSourceCitationPath", () => {
  it("reads a module's attested corpus home out of the mirror", async () => {
    encodingsFromMock.mockImplementation(() =>
      chain({
        data: [
          {
            raw_yaml:
              "module:\n  source_verification:\n    corpus_citation_path: us/statute/26/32\n",
          },
        ],
        error: null,
      })
    );

    expect(
      await rulespecSourceCitationPath("us", ["policy", "irs", "notice"])
    ).toBe("us/statute/26/32");
  });

  it.each([
    "us-la/statute/47:297.4",
    "us/statute/42/1396u\u20131",
    "us-nj/statute/54:4-8.40",
    "us-ak/regulation/aac/title-7/chapter-45/7 AAC 45.280",
  ])("reads %s whole, as a scalar, quoted, and as a list's first item", async (path) => {
    for (const yaml of [
      `corpus_citation_path: ${path}\n`,
      `corpus_citation_path: "${path}" # the section\n`,
      `corpus_citation_paths:\n      - ${path}\n      - us/statute/26/1\n`,
      `corpus_citation_paths:\n      - '${path}'\n`,
      `corpus_citation_path:\n    corpus_citation_paths:\n      - ${path}\n`,
      `corpus_citation_paths: [${path}]\n`,
      `corpus_citation_path: ${JSON.stringify(path).replace("\u2013", "\\u2013")}\n`,
      // Not YAML that parses: the text is read as it stands.
      `corpus_citation_path: ${path}\n   broken: [\n`,
      `corpus_citation_paths:\n      - ${path}\n   broken: [\n`,
    ]) {
      encodingsFromMock.mockImplementation(() =>
        chain({ data: [{ raw_yaml: `module:\n  source_verification:\n    ${yaml}` }], error: null })
      );
      expect(await rulespecSourceCitationPath("us-la", ["statute", "47:297", "4"])).toBe(path);
    }
  });

  it("takes the module's own list over a law its rules import from", async () => {
    const yaml = (sources: string) => `module:\n  source_verification:${sources}\nrules:\n  - name: made_up\n    kind: derived\n    metadata:\n      proof:\n        atoms:\n          - kind: import\n            source:\n              corpus_citation_path: us-la/statute/47:32\n`;
    const read = (raw_yaml: string) => {
      encodingsFromMock.mockImplementation(() => chain({ data: [{ raw_yaml }], error: null }));
      return rulespecSourceCitationPath("us-la", ["statute", "47:297", "4"]);
    };
    expect(await read(yaml("\n    corpus_citation_paths:\n      - us-la/statute/47:297.4"))).toBe("us-la/statute/47:297.4");
    // With no source of its own, the first law the file names still stands.
    expect(await read(yaml(" {}"))).toBe("us-la/statute/47:32");
  });

  it.each([
    "us-ks/statute/2026/79-32-109/block-1",
    "us-nj/statute/54a:3-1",
    "us-ak/regulation/aac/title-7/chapter-45/7 AAC 45.280",
  ])("keeps %s, which the file names first, over the first item of its list", async (path) => {
    const rules = [path, "us/statute/26/63"].map((cited, i) =>
      `  - name: made_up_${i}\n    kind: derived\n    metadata:\n      proof:\n        atoms:\n          - kind: amount\n            source:\n              corpus_citation_path: ${cited}\n`
    );
    const raw_yaml = `module:\n  source_verification:\n    corpus_citation_paths:\n      - us/statute/26/63\n      - ${path}\nrules:\n${rules.join("")}`;
    encodingsFromMock.mockImplementation(() => chain({ data: [{ raw_yaml }], error: null }));
    expect(await rulespecSourceCitationPath("us-ks", ["policy", "income_tax", "made-up"])).toBe(path);
  });

  it("opens a subsection of a file whose address has a colon on its section (#482)", async () => {
    const section = "us-la/statute/47:297.4";
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === section ? rule(section, { body: "A. (1) Text. (2) More text." }) : null)
    );
    fromMock.mockImplementation(() => chain({ data: [], error: null }));
    encodingsFromMock.mockImplementation(() => {
      let asked: unknown;
      const query = {
        select: () => query,
        eq: (_column: string, value: unknown) => { asked = value; return query; },
        limit: () => Promise.resolve({
          data: asked === "us-la/statute/47:297/4"
            ? [{ raw_yaml: `module:\n  source_verification:\n    corpus_citation_path: ${section}\n` }]
            : [],
          error: null,
        }),
      };
      return query;
    });
    const resolution = await resolveSection(["us-la", "statute", "47:297", "4", "A", "2"]);
    expect(resolution?.citationPath).toBe(section);
    expect(resolution?.root.body).toContain("(2) More text.");
  });

  it("refuses the mirror for a gated pilot family", async () => {
    // Same registered-visibility refusal getSectionEncoding makes: a
    // gated family's YAML is unreadable everywhere else, so it must not
    // attest a corpus home through the index either.
    encodingsFromMock.mockImplementation(() =>
      chain({
        data: [
          {
            raw_yaml:
              "module:\n  source_verification:\n    corpus_citation_path: xg/statute/income-tax-ordinance/section-121\n",
          },
        ],
        error: null,
      })
    );

    expect(
      await rulespecSourceCitationPath("xg", [
        "statute",
        "income-tax-ordinance",
        "section-121",
      ])
    ).toBeNull();
    expect(encodingsFromMock).not.toHaveBeenCalled();
  });
});

// The reader's own resolution drives its canonical, og:url and JSON-LD
// (metadataForResolution). These run the real resolveSection over the
// mocked data layer, for the path shapes where a plain prefix walk would
// land on an ancestor (security review 2026-10-22, PR #354 review).
describe("reader metadata follows the resolution", () => {
  const url = (path: string) => `${AXIOM_APP_URL}/${path}`;
  const urlsOf = (resolution: NonNullable<Awaited<ReturnType<typeof resolveSection>>>) => {
    // As the v2 page does: only a structural focus keeps its own URL.
    const meta = metadataForResolution({ ...resolution, focusAnchor: structuralFocus(resolution) });
    const json = buildLegislationJsonLd(meta) as Record<string, unknown>;
    return { canonical: meta.canonicalUrl, jsonLd: json.url, block: serializeJsonLd(json) };
  };

  it("names a synthesized section, not the bodyless title above it", async () => {
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === "us/statute/42" ? rule(path, { body: null }) : null)
    );
    queueTables({
      current_provisions: [
        { data: [rule("us/statute/42/1396a/a"), rule("us/statute/42/1396a/e/15")], error: null },
      ],
      current_navigation_nodes: [{ data: { ...NAV_NODE, path: "us/statute/42/1396a", label: "§ 1396a" }, error: null }],
    });
    const resolution = await resolveSection(["us", "statute", "42", "1396a"]);
    expect(resolution?.synthetic).toBe(true);
    expect(urlsOf(resolution!)).toMatchObject({
      canonical: url("us/statute/42/1396a"),
      jsonLd: url("us/statute/42/1396a"),
    });
  });

  it("names the en-dash section a hyphen-typed URL resolves to", async () => {
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(
        path === "us/statute/42/1396u\u20131"
          ? rule(path)
          : path === "us/statute/42"
            ? rule(path, { body: null })
            : null
      )
    );
    queueTables({ current_provisions: [{ data: [], error: null }] });
    const resolution = await resolveSection(["us", "statute", "42", "1396u-1"]);
    expect(resolution?.citationPath).toBe("us/statute/42/1396u\u20131");
    expect(urlsOf(resolution!).canonical).toBe(url("us/statute/42/1396u%E2%80%931"));
  });

  it("keeps a body-chunk subsection's own URL, but not a phrase matched in running text", async () => {
    // One row, no subtree: (a) and (b) are line-anchored chunks; "(see
    // section 32)" only matches the inline-marker fallback.
    const body = "(a) First subsection text (see section 32).\n\n(b) Second subsection text.";
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === "us/statute/26/32" ? rule(path, { body }) : null)
    );
    fromMock.mockImplementation(() => chain({ data: [], error: null }));

    const chunk = await resolveSection(["us", "statute", "26", "32", "a"]);
    expect(chunk?.focusAnchor).toBe("a");
    expect(urlsOf(chunk!).canonical).toBe(url("us/statute/26/32/a"));
    expect(urlsOf(chunk!).jsonLd).toBe(url("us/statute/26/32"));

    const phrase = await resolveSection(["us", "statute", "26", "32", "see section 32"]);
    expect(phrase?.focusAnchor).toBe("see section 32");
    expect(urlsOf(phrase!).canonical).toBe(url("us/statute/26/32"));
  });

  it("keeps the reader's spelling for a joined-segment section stored at browse depth", async () => {
    // Iowa stores 422.12C as one segment; /us-ia/statute/422.12C would
    // route to the browse view, so the split request is the reader URL.
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === "us-ia/statute/422.12C" ? rule(path, { jurisdiction: "us-ia" }) : null)
    );
    fromMock.mockImplementation(() => chain({ data: [], error: null }));
    const resolution = await resolveSection(["us-ia", "statute", "422", "12C"]);
    expect(resolution?.citationPath).toBe("us-ia/statute/422.12C");
    expect(urlsOf(resolution!)).toMatchObject({
      canonical: url("us-ia/statute/422/12C"),
      jsonLd: url("us-ia/statute/422.12C"),
    });
  });

  it("for any suffix below a body-bearing section, names only the section and never spells </script", async () => {
    getProvisionByCitationPathMock.mockImplementation((path: string) =>
      Promise.resolve(path === "us/statute/26/32" ? rule(path) : null)
    );
    // Every subtree probe and navigation lookup finds nothing.
    fromMock.mockImplementation(() => chain({ data: [], error: null }));
    await fc.assert(
      fc.asyncProperty(
        fc.array(hostileString, { minLength: 1, maxLength: 3 }),
        async (suffix) => {
          const resolution = await resolveSection(["us", "statute", "26", "32", ...suffix]);
          expect(resolution?.citationPath).toBe("us/statute/26/32");
          const { canonical, jsonLd, block } = urlsOf(resolution!);
          expect(canonical).toBe(url("us/statute/26/32"));
          expect(jsonLd).toBe(url("us/statute/26/32"));
          expect(block).not.toMatch(/<\/script/i);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe("getSectionPageDataFromResolution read sources", () => {
  const queueSection = () =>
    queueTables({
      current_provisions: [{ data: [], error: null }],
      current_navigation_nodes: [
        { data: NAV_NODE, error: null },
        { data: [{ path: "us/statute/26/31", citation_path: "us/statute/26/31", label: "§ 31" }], error: null },
        { data: [{ path: "us/statute/26/33", citation_path: null, label: "§ 33" }], error: null },
      ],
    });

  it("builds the same page from reads kept in the Data Cache, without querying", async () => {
    getProvisionByCitationPathMock.mockResolvedValue(rule("us/statute/26/32"));
    getRuleEncodingMock.mockResolvedValue({ rulespec_content: YAML });
    getRuleReferencesMock.mockResolvedValue([
      {
        direction: "outgoing",
        citation_text: "section 21",
        pattern_kind: "usc_section",
        confidence: 1,
        start_offset: 0,
        end_offset: 10,
        other_citation_path: "us/statute/26/21",
        other_provision_id: null,
        other_heading: null,
        target_resolved: true,
      },
    ]);
    const resolution = (await resolveSection(["us", "statute", "26", "32"]))!;

    queueSection();
    const direct = await getSectionPageDataFromResolution(resolution);

    queueSection();
    // The Data Cache stores JSON: the page must not need anything JSON drops.
    const stored = JSON.parse(
      JSON.stringify({
        corpus: await getSectionCorpusReads(resolution),
        encoding: await getSectionEncodingReads(resolution),
      })
    );
    fromMock.mockReset();
    encodingsFromMock.mockReset();
    getRuleReferencesMock.mockReset();
    getRuleEncodingMock.mockReset();

    const cached = await getSectionPageDataFromResolution(resolution, {
      corpus: async () => stored.corpus,
      encoding: async () => stored.encoding,
    });
    expect(cached).toEqual(direct);
    expect(cached!.prev?.citationPath).toBe("us/statute/26/31");
    expect(fromMock).not.toHaveBeenCalled();
    expect(encodingsFromMock).not.toHaveBeenCalled();
    expect(getRuleReferencesMock).not.toHaveBeenCalled();
    expect(getRuleEncodingMock).not.toHaveBeenCalled();
  });
});

describe("Louisiana section spellings", () => {
  const parent = "us-la/statute/47:297";
  const section = parent + ".4";
  const segments = ["us-la", "statute", "47:297", "4", "A", "2"];

  function serve(rows: Rule[]) {
    const batches: string[][] = [];
    fromMock.mockImplementation(() => {
      const query = chain({ data: [], error: null });
      query.in = (_column: string, paths: string[]) => {
        batches.push(paths);
        return Promise.resolve({
          data: rows.filter(row => paths.includes(row.citation_path!)), error: null,
        });
      };
      return query;
    });
    encodingsFromMock.mockImplementation(() => chain({ data: [], error: null }));
    return batches;
  }

  it.each([
    { state: "has text", body: "Parent text" },
    { state: "has no text", body: null },
    { state: "is absent", body: undefined },
  ])("opens 47:297.4 when 47:297 $state", async ({ body }) => {
    const batches = serve([
      rule(section, { body: "A. (1) Text. (2) More text." }),
      ...(body === undefined ? [] : [rule(parent, { body })]),
    ]);
    expect((await resolveSection(segments))?.citationPath).toBe(section);
    expect(batches).toHaveLength(3);
    expect(batches[2]).toEqual([parent + "/4", section, parent + "-4"]);
  });

  it.each([
    { data: null, error: { code: "57014", message: "timeout" } },
    { data: null, error: null },
  ])("doesn't take a failed read for a missing section: %o", async (answer) => {
    fromMock.mockImplementation(() => {
      const query = chain({ data: [], error: null });
      query.in = () => Promise.resolve(answer);
      return query;
    });
    await expect(resolveSection(segments)).rejects.toThrow(DataUnavailableError);
  });

  it("prefers the typed address when a joined spelling also exists", async () => {
    serve([rule(section), rule(parent + "/4")]);
    expect((await resolveSection(segments))?.citationPath).toBe(parent + "/4");
  });
});

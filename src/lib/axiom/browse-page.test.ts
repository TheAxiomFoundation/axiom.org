import { describe, it, expect, vi, beforeEach } from "vitest";

const { loadTreeNodesMock, encodingsFromMock, corpusFromMock } = vi.hoisted(
  () => ({
    loadTreeNodesMock: vi.fn(),
    encodingsFromMock: vi.fn(),
    corpusFromMock: vi.fn(),
  })
);

vi.mock("@/lib/axiom/tree-node-loader", () => ({
  loadTreeNodes: loadTreeNodesMock,
}));

vi.mock("@/lib/supabase", () => ({
  supabaseEncodings: { from: encodingsFromMock },
  supabaseCorpus: { from: corpusFromMock },
}));

/** Thenable stand-in for the corpus heading lookup; records the
 *  citation paths it was asked for. */
function corpusHeadingRows(result: { data: unknown; error: unknown }) {
  const asked: string[][] = [];
  corpusFromMock.mockImplementation(() => {
    const self: Record<string, unknown> = {};
    self.select = () => self;
    self.in = (_column: string, paths: string[]) => {
      asked.push(paths);
      return self;
    };
    self.then = (
      resolve: (value: unknown) => unknown,
      reject?: (reason: unknown) => unknown
    ) => Promise.resolve(result).then(resolve, reject);
    return self;
  });
  return asked;
}

/** Thenable PostgREST stand-in resolving one canned mirror result. */
function encodedCountRows(result: { data: unknown; error: unknown }) {
  encodingsFromMock.mockImplementation(() => {
    const self: Record<string, unknown> = {};
    for (const method of ["select", "like", "limit", "not", "order"]) {
      self[method] = () => self;
    }
    self.then = (
      resolve: (value: unknown) => unknown,
      reject?: (reason: unknown) => unknown
    ) => Promise.resolve(result).then(resolve, reject);
    return self;
  });
}

import { NavigationIndexMissingError } from "@/lib/axiom/navigation-index/read";
import {
  browsePageHref,
  browseTitle,
  ENCODED_LIST_MAX,
  getBrowsePageData,
  type BrowsePageData,
} from "./browse-page";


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

describe("getBrowsePageData", () => {
  beforeEach(() => {
    loadTreeNodesMock.mockReset();
    encodingsFromMock.mockReset();
    corpusFromMock.mockReset();
    corpusHeadingRows({ data: [], error: null });
    // Default: the mirror answers nothing, as it did before this file
    // mocked it at all (a real client against the placeholder URL).
    encodedCountRows({ data: [], error: null });
    loadTreeNodesMock.mockResolvedValue({
      nodes: [
        {
          segment: "statute",
          label: "Statute",
          hasChildren: true,
          nodeType: "doc_type",
        },
      ],
      hasMore: false,
    });
  });

  it("assembles jurisdiction-level browse data", async () => {
    const data = await getBrowsePageData(["us"]);
    expect(data?.jurisdictionLabel).toBe("US Federal");
    expect(data?.nodes.map((node) => node.segment)).toEqual(["statute"]);
    expect(loadTreeNodesMock).toHaveBeenCalledWith(
      expect.objectContaining({ dbJurisdictionId: "us", ruleSegments: [] })
    );
  });

  it("passes doc-type and title segments through to the loader", async () => {
    await getBrowsePageData(["us", "statute", "26"]);
    expect(loadTreeNodesMock).toHaveBeenCalledWith(
      expect.objectContaining({ ruleSegments: ["statute", "26"] })
    );
  });

  it("rejects section depth and empty paths", async () => {
    expect(await getBrowsePageData([])).toBeNull();
    expect(
      await getBrowsePageData(["us", "statute", "26", "32"])
    ).toBeNull();
    expect(loadTreeNodesMock).not.toHaveBeenCalled();
  });

  it("reports backend failures as unavailable, not nonexistence", async () => {
    loadTreeNodesMock.mockRejectedValue(new Error("db down"));
    expect(await getBrowsePageData(["us"])).toBe("unavailable");
  });

  it("reports a level that the index doesn't have as nonexistent", async () => {
    loadTreeNodesMock.mockRejectedValue(new NavigationIndexMissingError("none"));
    expect(await getBrowsePageData(["us", "statute", "99"])).toBeNull();
  });

  it("says when rule marks may be missing", async () => {
    expect(await getBrowsePageData(["us"])).not.toHaveProperty("rulesUnavailable");

    encodedCountRows({ data: null, error: { message: "down" } });
    expect(await getBrowsePageData(["us"])).toMatchObject({
      rulesUnavailable: true,
      nodes: [{ segment: "statute" }],
    });

    encodedCountRows({ data: [], error: null });
    loadTreeNodesMock.mockResolvedValue({
      nodes: [{ segment: "statute", label: "Statute", hasChildren: true }],
      hasMore: false,
      encodingsUnavailable: true,
    });
    expect(await getBrowsePageData(["us"])).toMatchObject({ rulesUnavailable: true });
  });

  describe("past the last page", () => {
    const section = (segment: string, prefix = "us/statute/26") => ({
      segment,
      label: `Section ${segment}`,
      hasChildren: false,
      nodeType: "section",
      rule: { citation_path: `${prefix}/${segment}` },
    });
    // Ingestion plumbing the browse page never lists.
    const plumbing = {
      segment: "release-scope-us-statute-2026-05-10",
      label: "release scope us statute 2026 05 10",
      hasChildren: false,
      nodeType: "section",
      rule: { citation_path: "us/statute/26/release-scope-us-statute-2026-05-10" },
    };
    const listing = (nodes: object[]) => ({ nodes, hasMore: false });
    const pastEnd = (lastPage: number) => ({ nodes: [], hasMore: false, lastPage });
    /** The loader's answer for each page; any other page fails. */
    const pages = (answers: Record<number, object>) =>
      loadTreeNodesMock.mockImplementation(async ({ page }: { page: number }) => {
        if (!(page in answers)) throw new Error(`page ${page} read`);
        return answers[page];
      });
    const pagesRead = () =>
      loadTreeNodesMock.mock.calls.map(([params]) => params.page);

    it("hands a page past the end its last page, not an empty level", async () => {
      pages({ 7: pastEnd(2), 2: listing([section("201")]) });

      expect(await getBrowsePageData(["us", "statute", "26"], 7)).toEqual({
        lastPage: 2,
      });
      expect(pagesRead()).toEqual([7, 2]);
      // Nothing else is read for a page the route sends elsewhere.
      expect(encodingsFromMock).not.toHaveBeenCalled();
    });

    it("steps back past a last page the browse filters empty", async () => {
      // 101 children: page 1 holds only the 101st, and it is plumbing.
      pages({ 2: pastEnd(1), 1: listing([plumbing]) });

      expect(await getBrowsePageData(["us", "statute", "26"], 2)).toEqual({
        lastPage: 0,
      });
      // Page 0 of a browse level always renders, so it needs no check.
      expect(pagesRead()).toEqual([2, 1]);
    });

    it("stops at the nearest earlier page that lists a child", async () => {
      pages({
        5: pastEnd(3),
        3: listing([plumbing]),
        2: listing([]),
        1: listing([section("101")]),
      });

      expect(await getBrowsePageData(["us", "statute", "26"], 5)).toEqual({
        lastPage: 1,
      });
      expect(pagesRead()).toEqual([5, 3, 2, 1]);
    });

    it("checks three pages at most, then sends the reader to page 0", async () => {
      // Page 5 is unread, so the redirect never names it.
      pages({ 9: pastEnd(8), 8: listing([]), 7: listing([]), 6: listing([]) });

      expect(await getBrowsePageData(["us", "statute", "26"], 9)).toEqual({
        lastPage: 0,
      });
      expect(pagesRead()).toEqual([9, 8, 7, 6]);
    });

    it("leaves a page it cannot check to answer for itself", async () => {
      pages({ 4: pastEnd(2) });

      expect(await getBrowsePageData(["us", "statute", "26"], 4)).toEqual({
        lastPage: 2,
      });
      expect(pagesRead()).toEqual([4, 2]);
    });

    it("follows a level that shrank again between reads", async () => {
      pages({ 6: pastEnd(4), 4: pastEnd(1), 1: listing([section("101")]) });

      expect(await getBrowsePageData(["us", "statute", "26"], 6)).toEqual({
        lastPage: 1,
      });
      expect(pagesRead()).toEqual([6, 4, 1]);
    });

    describe("below title level", () => {
      const part = ["us", "regulation", "7", "273"];

      it("sends a container to a page 0 that lists a child", async () => {
        pages({
          3: pastEnd(0),
          0: listing([section("1", "us/regulation/7/273")]),
        });

        expect(await getBrowsePageData(part, 3, { allowDeep: true })).toEqual({
          lastPage: 0,
        });
        expect(pagesRead()).toEqual([3, 0]);
      });

      it("answers as page 0 does when page 0 lists nothing", async () => {
        // The route then falls through to the reader, as it does at page 0.
        pages({ 3: pastEnd(0), 0: listing([plumbing]) });

        const data = await getBrowsePageData(part, 3, { allowDeep: true });
        expect(data).toMatchObject({ nodes: [], page: 0 });
        expect(data).not.toHaveProperty("lastPage");
      });

      it("sends a container to the last page that lists a child", async () => {
        const child = section("201", "us/regulation/7/273");
        pages({ 4: pastEnd(2), 2: listing([child]) });

        expect(await getBrowsePageData(part, 4, { allowDeep: true })).toEqual({
          lastPage: 2,
        });
        expect(pagesRead()).toEqual([4, 2]);
      });

      it("checks page 0 once more when three later pages list nothing", async () => {
        // 501 children whose pages 1 to 5 hold only rows the browse drops.
        pages({
          6: pastEnd(5),
          5: listing([]),
          4: listing([plumbing]),
          3: listing([]),
          0: listing([section("1", "us/regulation/7/273")]),
        });

        expect(await getBrowsePageData(part, 6, { allowDeep: true })).toEqual({
          lastPage: 0,
        });
        expect(pagesRead()).toEqual([6, 5, 4, 3, 0]);
      });

      it("answers as page 0 does when that check of page 0 lists nothing", async () => {
        pages({
          6: pastEnd(5),
          5: listing([]),
          4: listing([]),
          3: listing([]),
          0: listing([plumbing]),
        });

        const data = await getBrowsePageData(part, 6, { allowDeep: true });
        expect(data).toMatchObject({ nodes: [], page: 0 });
        expect(data).not.toHaveProperty("lastPage");
        expect(pagesRead()).toEqual([6, 5, 4, 3, 0]);
      });
    });
  });

  // #132: the served US regulation scopes are targeted slices (7 CFR 273,
  // 42 CFR 435, ...) without Title rows, so the navigation index lists
  // their orphans at the doc-type root.
  const orphan = (segment: string, label: string, citationPath: string) => ({
    segment,
    label,
    hasChildren: false,
    nodeType: "section",
    hasRuleSpec: true,
    rule: { citation_path: citationPath },
  });

  it("lists Titles, not orphaned fragments or release-scope slugs, at /us/regulation", async () => {
    loadTreeNodesMock.mockResolvedValue({
      nodes: [
        orphan("a", "a", "us/regulation/7/273/2/a"),
        orphan("b", "b", "us/regulation/7/273/2/b"),
        orphan("435", "Part 435 — Eligibility in the States", "us/regulation/42/435"),
        orphan(
          "release-scope-us-regulation-2026-05-10-snap-7-cfr-273",
          "release scope us regulation 2026 05 10 snap 7 cfr 273",
          "us/regulation/release-scope-us-regulation-2026-05-10-snap-7-cfr-273",
        ),
        {
          segment: "release-scope-us-regulation-2026-06-03-cms-2454-ifc-42-cfr-conforming-amendments",
          label: "release scope us regulation 2026 06 03 cms 2454 ifc 42 cfr conforming amendments",
          hasChildren: true,
          nodeType: "container",
        },
      ],
      hasMore: false,
    });
    const data = await getBrowsePageData(["us", "regulation"]);
    expect(
      (data as BrowsePageData).nodes.map((node) => [node.segment, node.label]),
    ).toEqual([
      ["7", "Title 7"],
      ["42", "Title 42"],
    ]);
  });

  it.each([
    ["us-ma", "62", "62"],
    ["us-co", "39", "Title 39"],
  ])("names %s's volume %s as its law does, folded or mislabeled", async (jurisdiction, volume, label) => {
    const path = `${jurisdiction}/statute/${volume}`;
    for (const node of [
      orphan("6", "Section 6", `${path}/6`),
      { ...orphan(volume, `${volume} § 6 Exemptions`, path), hasChildren: true },
    ]) {
      loadTreeNodesMock.mockResolvedValue({ nodes: [node], hasMore: false });
      const data = (await getBrowsePageData([jurisdiction, "statute"])) as BrowsePageData;
      expect(data.nodes.map((row) => [row.segment, row.label])).toEqual([[volume, label]]);
    }
  });

  it.each([["us-oh", "5747.02"], ["us-ia", "422.7"]])("keeps the label of a section stored at the first level: %s %s", async (jurisdiction, section) => {
    const label = `§ ${section} — Tax levied`;
    loadTreeNodesMock.mockResolvedValue({ nodes: [orphan(section, label, `${jurisdiction}/statute/${section}`)], hasMore: false });
    const data = (await getBrowsePageData([jurisdiction, "statute"])) as BrowsePageData;
    expect(data.nodes[0]!.label).toBe(label);
  });

  it("keeps the label of a section one level down, where no row is a volume", async () => {
    const label = "26 U.S.C. § 32 Earned income";
    loadTreeNodesMock.mockResolvedValue({ nodes: [orphan("32", label, "us/statute/26/32")], hasMore: false });
    const data = (await getBrowsePageData(["us", "statute", "26"])) as BrowsePageData;
    expect(data.nodes.map((row) => [row.segment, row.label])).toEqual([["32", label]]);
  });

  it("keeps the word the stored data gives a chapter", async () => {
    loadTreeNodesMock.mockResolvedValue({
      nodes: [{ ...orphan("62", "Chapter 62 — Taxation of incomes", "us-ma/statute/62"), hasChildren: true }],
      hasMore: false,
    });
    const data = (await getBrowsePageData(["us-ma", "statute"])) as BrowsePageData;
    expect(data.nodes[0]!.label).toBe("Chapter 62 — Taxation of incomes");
  });

  it("folds an orphan that ends in its Title's own number", async () => {
    // 7 CFR 273.7 is stored at us/regulation/7/273/7.
    const work = orphan("7", "Work provisions", "us/regulation/7/273/7");
    const listed = {
      segment: "7",
      label: "Title 7 — Agriculture",
      hasChildren: true,
      nodeType: "title",
      rule: { citation_path: "us/regulation/7" },
    };
    for (const [nodes, label] of [
      [[work], "Title 7"],
      [[work, listed], "Title 7 — Agriculture"],
    ] as const) {
      loadTreeNodesMock.mockResolvedValue({ nodes: [...nodes], hasMore: false });
      const data = (await getBrowsePageData(["us", "regulation"])) as BrowsePageData;
      expect(data.nodes.map((node) => [node.segment, node.label])).toEqual([["7", label]]);
      expect(data.nodes[0]!.rule?.citation_path).not.toBe("us/regulation/7/273/7");
    }
  });

  it("keeps the heading of an act whose number is its year", async () => {
    loadTreeNodesMock.mockResolvedValue({
      nodes: [orphan("2013", "Act 2013", "nz/legislation/2013/2013")],
      hasMore: false,
    });
    const data = (await getBrowsePageData(["nz", "legislation"])) as BrowsePageData;
    expect(data.nodes.map((node) => [node.segment, node.label])).toEqual([["2013", "Act 2013"]]);
  });

  it("folds every orphan into exactly its Title (property)", async () => {
    const fc = (await import("fast-check")).default;
    const title = fc.constantFrom("7", "20", "26", "42", "45");
    const tail = fc.array(fc.constantFrom("273", "435", "2", "7", "42", "a", "b", "subpart-c"), {
      minLength: 1,
      maxLength: 4,
    });
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(title, tail), { minLength: 1, maxLength: 12 }), async (rows) => {
        loadTreeNodesMock.mockResolvedValue({
          nodes: rows.map(([t, rest]) =>
            orphan(rest.at(-1)!, rest.at(-1)!, ["us", "regulation", t, ...rest].join("/")),
          ),
          hasMore: false,
        });
        const data = (await getBrowsePageData(["us", "regulation"])) as BrowsePageData;
        const titles = [...new Set(rows.map(([t]) => t))].sort((a, b) => Number(a) - Number(b));
        expect(data.nodes.map((node) => node.segment)).toEqual(titles);
        expect(data.nodes.map((node) => node.label)).toEqual(titles.map((t) => `Title ${t}`));
      }),
      { seed: 132, numRuns: 60 },
    );
  });

  it("orders every numeric segment at the doc-type root numerically, listed or folded", async () => {
    // Once a Title row is ingested it is a listed row, not a folded one;
    // the list must still read 7, 42, 45. Other segments follow in the
    // index's order.
    loadTreeNodesMock.mockResolvedValue({
      nodes: [
        {
          segment: "42",
          label: "Title 42 — Public Health",
          hasChildren: true,
          nodeType: "title",
          rule: { citation_path: "us/regulation/42" },
        },
        { segment: "cms", label: "CMS", hasChildren: true, nodeType: "container" },
        orphan("a", "a", "us/regulation/7/273/2/a"),
        { segment: "5a", label: "5A", hasChildren: true, nodeType: "container" },
        orphan("b", "b", "us/regulation/45/164/b"),
      ],
      hasMore: false,
    });
    const data = (await getBrowsePageData(["us", "regulation"])) as BrowsePageData;
    expect(data.nodes.map((node) => node.segment)).toEqual(["7", "42", "45", "cms", "5a"]);
  });

  it("orders numeric segments numerically whatever the index order (property)", async () => {
    const fc = (await import("fast-check")).default;
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.integer({ min: 1, max: 60 }), { minLength: 1, maxLength: 10 }),
        fc.uniqueArray(fc.constantFrom("cms", "5a", "irs", "subpart-c"), { maxLength: 4 }),
        fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }),
        async (titles, others, listed) => {
          const nodes = titles.map((t, i) =>
            listed[i]
              ? {
                  segment: String(t),
                  label: `Title ${t}`,
                  hasChildren: true,
                  nodeType: "title",
                  rule: { citation_path: `us/regulation/${t}` },
                }
              : orphan("a", "a", `us/regulation/${t}/1/a`),
          );
          const shuffled = [...others.map((o) => ({ segment: o, label: o, hasChildren: true, nodeType: "container" })), ...nodes].reverse();
          loadTreeNodesMock.mockResolvedValue({ nodes: shuffled, hasMore: false });
          const data = (await getBrowsePageData(["us", "regulation"])) as BrowsePageData;
          const segs = data.nodes.map((node) => node.segment);
          const numeric = segs.filter((seg) => /^\d+$/.test(seg));
          expect(numeric).toEqual([...titles].sort((a, b) => a - b).map(String));
          expect(segs.slice(0, numeric.length)).toEqual(numeric);
          // Non-numeric rows keep their relative order from the index.
          const rest = segs.slice(numeric.length);
          expect(rest).toEqual(shuffled.map((n) => n.segment).filter((seg) => others.includes(seg)));
        },
      ),
      { seed: 393, numRuns: 60 },
    );
  });

  it("keeps the index's own label on a Title row it does list", async () => {
    loadTreeNodesMock.mockResolvedValue({
      nodes: [
        {
          segment: "7",
          label: "Title 7 — Agriculture",
          hasChildren: true,
          nodeType: "title",
          rule: { citation_path: "us/regulation/7" },
        },
        orphan("a", "a", "us/regulation/7/273/2/a"),
      ],
      hasMore: false,
    });
    const data = (await getBrowsePageData(["us", "regulation"])) as BrowsePageData;
    expect(data.nodes.map((node) => [node.segment, node.label])).toEqual([["7", "Title 7 — Agriculture"]]);
  });

  it("counts encoded files per child segment from the mirror", async () => {
    encodedCountRows({
      data: [
        { citation_path: "us/statute/26" },
        { citation_path: "us/statute/26/32" },
      ],
      error: null,
    });
    const data = await getBrowsePageData(["us"]);
    expect(data).not.toBe("unavailable");
    expect((data as { encodedCounts: Record<string, number> }).encodedCounts)
      .toEqual({ statute: 2 });
  });

  it("lists a small jurisdiction's encodings on its root, with headings", async () => {
    encodedCountRows({
      data: [
        { citation_path: "il/statute/income-tax-ordinance/section-36a" },
        { citation_path: "il/statute/income-tax-ordinance/section-121" },
        { citation_path: "il/statute/composed/net-pipeline" },
        // The mirror has shipped duplicate rows per path.
        { citation_path: "il/statute/income-tax-ordinance/section-121" },
      ],
      error: null,
    });
    const asked = corpusHeadingRows({
      data: [
        {
          citation_path: "il/statute/income-tax-ordinance/section-121",
          heading: " שיעור המס ליחיד ",
        },
        {
          citation_path: "il/statute/income-tax-ordinance",
          heading: "פקודת מס הכנסה [נוסח חדש]",
        },
      ],
      error: null,
    });
    const data = (await getBrowsePageData(["il"])) as BrowsePageData;
    // Distinct paths, in numeric path order: § 36a sorts before § 121.
    expect(data.encodedEntries).toEqual([
      {
        citationPath: "il/statute/composed/net-pipeline",
        heading: null,
        group: "il/statute/composed",
        groupHeading: null,
      },
      {
        citationPath: "il/statute/income-tax-ordinance/section-36a",
        heading: null,
        group: "il/statute/income-tax-ordinance",
        groupHeading: "פקודת מס הכנסה [נוסח חדש]",
      },
      {
        citationPath: "il/statute/income-tax-ordinance/section-121",
        heading: "שיעור המס ליחיד",
        group: "il/statute/income-tax-ordinance",
        groupHeading: "פקודת מס הכנסה [נוסח חדש]",
      },
    ]);
    // The coverage mark counts the same distinct paths as the list:
    // a duplicate row must not make "∀ 4" sit above "Encoded so far · 3".
    expect(data.encodedCounts).toEqual({ statute: 3 });
    // One lookup covers the provisions and their candidate instruments.
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("il/statute/income-tax-ordinance");
    expect(asked[0]).toContain("il/statute/income-tax-ordinance/section-121");
  });

  it("escapes a quote in a path the heading lookup's client will quote", async () => {
    encodedCountRows({
      data: [{ citation_path: "il/statute/a/1" }, { citation_path: 'il/statute/a/2",b' }],
      error: null,
    });
    const asked = corpusHeadingRows({
      data: [{ citation_path: "il/statute/a", heading: "Law" }],
      error: null,
    });
    const data = (await getBrowsePageData(["il"])) as BrowsePageData;
    expect(asked).toEqual([
      ["il/statute/a/1", 'il/statute/a/2\\",b', "il/statute/a"],
    ]);
    expect(
      data.encodedEntries?.map((entry) => [entry.citationPath, entry.groupHeading])
    ).toEqual([
      ["il/statute/a/1", "Law"],
      ['il/statute/a/2",b', "Law"],
    ]);
  });

  it("groups at the instrument the corpus names, whatever its depth", async () => {
    encodedCountRows({
      data: [
        { citation_path: "uk/legislation/uksi/2013/376/regulation/22/1/b" },
        { citation_path: "uk/legislation/uksi/2013/376/regulation/36" },
        { citation_path: "uk/legislation/ukpga/2002/16/section/3ZA" },
        { citation_path: "de/statute/bgb" },
      ],
      error: null,
    });
    const asked = corpusHeadingRows({
      data: [
        {
          citation_path: "uk/legislation/uksi/2013/376",
          heading: "The Universal Credit Regulations 2013",
        },
        // A heading deeper than the instrument must not become the group.
        {
          citation_path: "uk/legislation/uksi/2013/376/regulation/22",
          heading: "Deduction of income",
        },
      ],
      error: null,
    });
    const data = (await getBrowsePageData(["uk"])) as BrowsePageData;
    const groups = Object.fromEntries(
      (data.encodedEntries ?? []).map((entry) => [
        entry.citationPath,
        [entry.group, entry.groupHeading],
      ])
    );
    expect(groups).toEqual({
      // The shallowest headed ancestor: the instrument, five segments deep.
      "uk/legislation/uksi/2013/376/regulation/22/1/b": [
        "uk/legislation/uksi/2013/376",
        "The Universal Credit Regulations 2013",
      ],
      "uk/legislation/uksi/2013/376/regulation/36": [
        "uk/legislation/uksi/2013/376",
        "The Universal Credit Regulations 2013",
      ],
      // No headed ancestor: the first three segments.
      "uk/legislation/ukpga/2002/16/section/3ZA": [
        "uk/legislation/ukpga",
        null,
      ],
      // An entry that shallow groups under its doc type, not under itself.
      "de/statute/bgb": ["de/statute", null],
    });
    // Candidates run from three segments to five — the instrument's
    // depth — and never reach down into the provision's own path.
    expect(asked[0]).toContain("uk/legislation/uksi");
    expect(asked[0]).toContain("uk/legislation/uksi/2013/376");
    expect(asked[0]).not.toContain("uk/legislation/uksi/2013/376/regulation");
    expect(asked[0]).not.toContain("uk/legislation");
  });

  it("still lists the paths when the heading lookup fails", async () => {
    encodedCountRows({
      data: [{ citation_path: "il/statute/income-tax-ordinance/section-121" }],
      error: null,
    });
    corpusHeadingRows({ data: null, error: { message: "down" } });
    const data = (await getBrowsePageData(["il"])) as BrowsePageData;
    expect(data.encodedEntries).toEqual([
      {
        citationPath: "il/statute/income-tax-ordinance/section-121",
        heading: null,
        group: "il/statute/income-tax-ordinance",
        groupHeading: null,
      },
    ]);
  });

  it("gives the scan and the heading lookup one shared time budget", async () => {
    vi.useFakeTimers();
    try {
      // The scan takes 2 of the 3 seconds…
      encodingsFromMock.mockImplementation(() => {
        const self: Record<string, unknown> = {};
        for (const method of ["select", "like", "limit", "not", "order"]) {
          self[method] = () => self;
        }
        self.then = (resolve: (value: unknown) => unknown) =>
          new Promise((done) => setTimeout(done, 2000))
            .then(() => ({
              data: [
                { citation_path: "il/statute/income-tax-ordinance/section-121" },
              ],
              error: null,
            }))
            .then(resolve);
        return self;
      });
      // …and the corpus never answers.
      corpusFromMock.mockImplementation(() => {
        const self: Record<string, unknown> = {};
        self.select = () => self;
        self.in = () => self;
        self.then = () => new Promise(() => {});
        return self;
      });
      let settled = false;
      const pending = getBrowsePageData(["il"]).then((data) => {
        settled = true;
        return data;
      });
      await vi.advanceTimersByTimeAsync(2999);
      expect(settled).toBe(false);
      // One shared budget ends at 3000. With a budget each, the lookup
      // would hold the page until 5000.
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      const data = (await pending) as BrowsePageData;
      expect(data.encodedEntries?.map((entry) => entry.heading)).toEqual([null]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears its timer as soon as the query wins", async () => {
    vi.useFakeTimers();
    try {
      encodedCountRows({
        data: [{ citation_path: "il/statute/income-tax-ordinance/section-121" }],
        error: null,
      });
      await getBrowsePageData(["il"]);
      // Both queries answered at once; no 3-second timer is left armed.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("groups three-segment provisions under their doc type", async () => {
    // Connecticut sections sit at three segments (us-ct/statute/17b-112),
    // so they have no ancestor to group under. One "Statute" group is
    // the decided shape, not an accident.
    encodedCountRows({
      data: [
        { citation_path: "us-ct/statute/17b-112" },
        { citation_path: "us-ct/statute/12-700" },
        // A bare doc type is not a provision and never lists.
        { citation_path: "us-ct/statute" },
      ],
      error: null,
    });
    const data = (await getBrowsePageData(["us-ct"])) as BrowsePageData;
    expect(
      data.encodedEntries?.map((entry) => [entry.citationPath, entry.group])
    ).toEqual([
      ["us-ct/statute/12-700", "us-ct/statute"],
      ["us-ct/statute/17b-112", "us-ct/statute"],
    ]);
  });

  it("lists nothing for a large jurisdiction, below the root, or on later pages", async () => {
    const many = Array.from({ length: ENCODED_LIST_MAX + 1 }, (_, index) => ({
      citation_path: `us/statute/26/${index + 1}`,
    }));
    encodedCountRows({ data: many, error: null });
    const large = (await getBrowsePageData(["us"])) as BrowsePageData;
    expect(large.encodedEntries).toBeUndefined();
    expect(large.encodedCounts).toEqual({ statute: ENCODED_LIST_MAX + 1 });

    encodedCountRows({
      data: [{ citation_path: "il/statute/income-tax-ordinance/section-121" }],
      error: null,
    });
    const deeper = (await getBrowsePageData(["il", "statute"])) as BrowsePageData;
    expect(deeper.encodedEntries).toBeUndefined();
    const later = (await getBrowsePageData(["il"], 1)) as BrowsePageData;
    expect(later.encodedEntries).toBeUndefined();
    expect(corpusFromMock).not.toHaveBeenCalled();
  });

  it("counts duplicates once when deciding whether the list fits", async () => {
    // ENCODED_LIST_MAX distinct paths, each shipped twice: the list
    // still renders. Measured on raw rows it would silently vanish.
    const rows = Array.from({ length: ENCODED_LIST_MAX }, (_, index) => ({
      citation_path: `il/statute/income-tax-ordinance/section-${index + 1}`,
    }));
    encodedCountRows({ data: [...rows, ...rows], error: null });
    const data = (await getBrowsePageData(["il"])) as BrowsePageData;
    expect(data.encodedEntries).toHaveLength(ENCODED_LIST_MAX);
  });

  it("asks the corpus nothing when the scan finds no encodings", async () => {
    encodedCountRows({ data: [], error: null });
    const data = (await getBrowsePageData(["il"])) as BrowsePageData;
    expect(data.encodedEntries).toBeUndefined();
    expect(corpusFromMock).not.toHaveBeenCalled();
  });

  it("shows no encoded coverage for a gated pilot family", async () => {
    // Israel's rulespec-xg is registered app_visibility="experimental",
    // so a leaked mirror row must not put coverage marks on its browse
    // rows — the reader would refuse every file behind them.
    encodedCountRows({
      data: [{ citation_path: "xg/statute/income-tax-ordinance" }],
      error: null,
    });

    const data = await getBrowsePageData(["xg"]);

    expect(data).not.toBe("unavailable");
    expect((data as { encodedCounts: Record<string, number> }).encodedCounts)
      .toEqual({});
    // The list is a second place a gated family could leak: it must
    // name nothing, and must not ask the corpus about its paths.
    expect((data as BrowsePageData).encodedEntries).toBeUndefined();
    expect(corpusFromMock).not.toHaveBeenCalled();
    // Refused before the query, not after it.
    expect(encodingsFromMock).not.toHaveBeenCalled();
  });
});

describe("browsePageHref", () => {
  it("names another page of the path the request named", () => {
    expect(browsePageHref("/us/statute/26", 2, { embed: "1", page: "9" })).toBe(
      "/us/statute/26?embed=1&page=2"
    );
    expect(browsePageHref("/us/statute/26", 0, { page: "9" })).toBe(
      "/us/statute/26"
    );
    // Spellings Next would decode or clean up stay as the request had them.
    expect(browsePageHref("/us/statute/_NEXTSEP__NEXTSEP_26", 0)).toBe(
      "/us/statute/_NEXTSEP__NEXTSEP_26"
    );
    expect(browsePageHref("/us/regulation/7/a%252Fb", 1)).toBe(
      "/us/regulation/7/a%252Fb?page=1"
    );
  });

  it.each([
    [null],
    [""],
    ["us/statute/26"],
    ["//evil.example"],
    ["//evil.example/us/statute/26"],
    ["/\\evil.example"],
    ["/\\/evil.example"],
    ["https://evil.example/us/statute/26"],
    ["javascript:alert(1)"],
    ["https:/evil.example"],
    ["/us//26"],
    ["/us/statute/26/../27"],
    ["/us/statute/./26"],
    ["/us/statute/%2E%2E/27"],
    ["/us/statute/26?page=0"],
    ["/us/statute/26#top"],
    ["/us/stat ute/26"],
    ["/us/statute/\t/evil.example"],
    ["/\n/evil.example"],
    ["/us/statute/" + String.fromCodePoint(0xe9)],
  ])("names no page of %j, which could leave this site or the level", (path) => {
    expect(browsePageHref(path, 1)).toBeNull();
  });
});

describe("browseTitle", () => {
  it("says Title only where the law has Titles", () => {
    expect(browseTitle(["us", "statute", "26"])).toBe("Title 26 · Statutes · US Federal");
    expect(browseTitle(["us-ma", "statute", "62"])).toBe("62 · Statutes · Massachusetts");
    expect(browseTitle(["us-co", "statute", "39"])).toBe("Title 39 · Statutes · Colorado");
  });
  it("names a jurisdiction from the seed, falling back to the raw slug", () => {
    // browseTitle reads resolveAxiomPath().jurisdiction?.label, which comes
    // from JURISDICTIONS_SEED, so a seeded slug is the difference between
    // "Israel · Axiom" and "il · Axiom" in the browser tab.
    expect(browseTitle(["il"])).toBe("Israel");
    expect(browseTitle(["us-il"])).toBe("Illinois");
    expect(browseTitle(["il", "statute"])).toBe("Statutes · Israel");
    // An unseeded, unsynthesisable slug still renders, unlabelled.
    expect(browseTitle(["zz"])).toBe("zz");
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

const { getStoredEncodingMock, mirrorFromMock } = vi.hoisted(() => ({
  getStoredEncodingMock: vi.fn(),
  mirrorFromMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  getStoredEncoding: getStoredEncodingMock,
  supabaseEncodings: { from: mirrorFromMock },
}));

import { DataUnavailableError } from "@/lib/data-unavailable";
import { getEncodingAcrossPaths, getSectionEncoding, SYNTHETIC_ROOT_PREFIX } from "./section-encoding";
import { parseRuleSpec } from "@/lib/axiom/rulespec/doc";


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

function ruleYaml(name: string, source: string): string {
  return [
    "format: rulespec/v1",
    "rules:",
    `  - name: ${name}`,
    "    kind: derived",
    `    source: ${source}`,
    "    versions:",
    "      - effective_from: '2026-01-01'",
    "        formula: 'x'",
  ].join("\n");
}

/** Policy-rooted module whose singular source IS ``sourcePath`` —
 *  every rule in it counts as encoded from that provision. */
function citedByYaml(names: string[], sourcePath: string): string {
  return [
    "format: rulespec/v1",
    "module:",
    "  source_verification:",
    `    corpus_citation_path: ${sourcePath}`,
    "rules:",
    ...names.flatMap((name) => [
      `  - name: ${name}`,
      "    kind: derived",
      `    source: ${sourcePath}`,
      "    versions:",
      "      - effective_from: '2026-01-01'",
      "        formula: 'x'",
    ]),
  ].join("\n");
}

function citationRuleYaml(name: string, source = "26 USC 32(a)"): string {
  return [
    `- name: ${name}`,
    "  kind: derived",
    `  source: ${source}`,
    "  versions:",
    "    - effective_from: '2026-01-01'",
    "      formula: 'x'",
  ].join("\n");
}

function ruleCitationRow({
  moduleCitationPath,
  filePath,
  ruleName,
  rank,
  atomKinds = [],
  isModuleSource = false,
}: {
  moduleCitationPath: string;
  filePath?: string;
  ruleName: string;
  rank: 0 | 1 | 2 | 3;
  atomKinds?: string[];
  isModuleSource?: boolean;
}) {
  return {
    module_citation_path: moduleCitationPath,
    file_path:
      filePath ??
      `policies/${moduleCitationPath.split("/").slice(2).join("/")}.yaml`,
    rule_name: ruleName,
    jurisdiction: moduleCitationPath.split("/")[0],
    is_module_source: isModuleSource,
    atom_kinds: atomKinds,
    rank,
    rule_yaml: citationRuleYaml(ruleName),
  };
}

function encodingRow(filePath: string, content: string) {
  return {
    encoding_run_id: "run-1",
    citation: "26 USC 32",
    session_id: null,
    file_path: filePath,
    rulespec_content: content,
    final_scores: null,
    iterations: null,
    total_duration_ms: null,
    agent_type: "encoder",
    agent_model: null,
    data_source: null,
    has_issues: null,
    note: null,
    timestamp: null,
    encoder_version: null,
  };
}

const SECTION = "us/statute/26/32";

type MirrorResult = { data: unknown; error: unknown; count?: number | null };
const FAILED: MirrorResult = { data: null, error: { message: "mirror down" } };
type MirrorQueryKind =
  | "path"
  | "ruleCitations"
  | "citedByFallback"
  | "ancestor";

const mirrorQueryCalls: Array<{
  kind: MirrorQueryKind;
  method: string;
  args: unknown[];
}> = [];

/** Chainable PostgREST stub that routes by table and query filter.
 *  The rule-level lookup and the whole-file rollout fallback must be
 *  independently observable even though both run beside the path scan. */
function mirrorChain(
  table: string,
  results: Record<MirrorQueryKind, MirrorResult>,
) {
  let kind: MirrorQueryKind =
    table === "rule_citations" ? "ruleCitations" : "path";
  const self: Record<string, unknown> = {};
  self.select = (...args: unknown[]) => {
    mirrorQueryCalls.push({ kind, method: "select", args });
    return self;
  };
  self.or = (...args: unknown[]) => {
    kind = "path";
    mirrorQueryCalls.push({ kind, method: "or", args });
    return self;
  };
  self.eq = (...args: unknown[]) => {
    kind = "ruleCitations";
    mirrorQueryCalls.push({ kind, method: "eq", args });
    return self;
  };
  self.contains = (...args: unknown[]) => {
    kind = "citedByFallback";
    mirrorQueryCalls.push({ kind, method: "contains", args });
    return self;
  };
  self.in = (...args: unknown[]) => {
    kind = "ancestor";
    mirrorQueryCalls.push({ kind, method: "in", args });
    return self;
  };
  // Visibility exclusion — a filter, not a router: it must not change
  // which canned result the chain resolves to.
  self.not = (...args: unknown[]) => {
    mirrorQueryCalls.push({ kind, method: "not", args });
    return self;
  };
  for (const method of ["order", "limit"]) {
    self[method] = (...args: unknown[]) => {
      mirrorQueryCalls.push({ kind, method, args });
      return self;
    };
  }
  self.then = (
    resolve: (value: unknown) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise.resolve(results[kind]).then(resolve, reject);
  return self;
}

function configureMirror({
  path = { data: [], error: null },
  ruleCitations = { data: [], error: null, count: 0 },
  citedByFallback = { data: [], error: null, count: 0 },
  ancestor = { data: [], error: null },
}: Partial<Record<MirrorQueryKind, MirrorResult>> = {}) {
  const results = { path, ruleCitations, citedByFallback, ancestor };
  mirrorFromMock.mockImplementation((table: string) =>
    mirrorChain(table, results),
  );
}

function mirrorRows(
  rows: Array<{ citation_path: string; file_path: string; raw_yaml: string }>,
) {
  configureMirror({ path: { data: rows, error: null } });
}

describe("getSectionEncoding", () => {
  beforeEach(() => {
    getStoredEncodingMock.mockReset();
    mirrorFromMock.mockReset();
    mirrorQueryCalls.length = 0;
    getStoredEncodingMock.mockResolvedValue(null);
    // Default: the mirror answers with no rows.
    configureMirror();
  });

  it("serves a lone file below the section directly (7/2017 layout)", async () => {
    mirrorRows([
      {
        citation_path: "us/statute/7/2017/a",
        file_path: "statutes/7/2017/a.yaml",
        raw_yaml: ruleYaml("snap_allotment", "7 USC 2017(a)"),
      },
    ]);

    const result = await getSectionEncoding("us/statute/7/2017");
    expect(result.encoding?.file_path).toBe("statutes/7/2017/a.yaml");
    expect(result.encoding?.encoding_run_id).toBe(
      "github:statutes/7/2017/a.yaml",
    );
    expect(result.encoding?.rulespec_content).toContain("snap_allotment");
    expect(result.fileAnchors).toEqual({ snap_allotment: ["a"] });
  });

  it("dedupes a rule that the section's file and one below it both hold", async () => {
    mirrorRows([
      {
        citation_path: SECTION,
        file_path: "statutes/26/32.yaml",
        raw_yaml: ruleYaml("eitc_amount", "26 USC 32(a)"),
      },
      {
        citation_path: `${SECTION}/a`,
        file_path: "statutes/26/32/a.yaml",
        raw_yaml: ruleYaml("eitc_amount", "26 USC 32(a)"),
      },
    ]);

    const result = await getSectionEncoding(SECTION);
    // The duplicate adds no new rule, so the section's file is served.
    expect(result.encoding?.encoding_run_id).toBe("github:statutes/26/32.yaml");
    expect(result.fileAnchors).toEqual({ eitc_amount: ["a"] });
  });

  // "No rules" is an answer. A lookup that failed is not, and neither is
  // the part of the rules that did load.
  it.each<[string, Partial<Record<MirrorQueryKind, MirrorResult>>]>([
    ["the path scan", { path: FAILED }],
    ["both citation lookups", { ruleCitations: FAILED, citedByFallback: FAILED }],
    ["the ancestor probe", { ancestor: FAILED }],
  ])("throws when %s failed", async (_, results) => {
    const file = {
      citation_path: `${SECTION}/c/2`,
      file_path: "statutes/26/32/c/2.yaml",
      raw_yaml: ruleYaml("earned_income", "26 USC 32(c)(2)"),
    };
    for (const path of [{ data: [], error: null }, { data: [file], error: null }]) {
      configureMirror({ path, ...results });
      await expect(getSectionEncoding(SECTION)).rejects.toThrow(
        DataUnavailableError,
      );
    }
    expect(getStoredEncodingMock).not.toHaveBeenCalled();
  });

  it("returns null when nothing exists anywhere", async () => {
    expect(await getSectionEncoding(SECTION)).toBeNull();
  });

  it("serves the mirror without touching legacy sources when synced", async () => {
    mirrorRows([
      {
        citation_path: SECTION,
        file_path: "statutes/26/32.yaml",
        raw_yaml: ruleYaml("eitc_amount", "26 USC 32(a)"),
      },
      {
        citation_path: `${SECTION}/c/2`,
        file_path: "statutes/26/32/c/2.yaml",
        raw_yaml: ruleYaml("earned_income", "26 USC 32(c)(2)"),
      },
    ]);

    const result = await getSectionEncoding(SECTION);
    expect(result.encoding?.encoding_run_id).toBe(`github:merged:${SECTION}`);
    const doc = parseRuleSpec(result.encoding!.rulespec_content!);
    expect(doc.rules.map((rule) => rule.name)).toEqual([
      "eitc_amount",
      "earned_income",
    ]);
    expect(result.fileAnchors).toEqual({ earned_income: ["c"] });
    // Each rule's home file survives the merge.
    expect(result.ruleFiles).toEqual({
      eitc_amount: "statutes/26/32.yaml",
      earned_income: "statutes/26/32/c/2.yaml",
    });
    // Mirror hit → no telemetry lookup, no GitHub reads.
    expect(getStoredEncodingMock).not.toHaveBeenCalled();
  });

  it("serves a lone mirror file directly with its real path", async () => {
    mirrorRows([
      {
        citation_path: "us/statute/7/2017/a",
        file_path: "statutes/7/2017/a.yaml",
        raw_yaml: ruleYaml("snap_allotment", "7 USC 2017(a)"),
      },
    ]);
    const result = await getSectionEncoding("us/statute/7/2017");
    expect(result.encoding?.file_path).toBe("statutes/7/2017/a.yaml");
    expect(result.encoding?.encoding_run_id).toBe(
      "github:statutes/7/2017/a.yaml",
    );
    expect(result.fileAnchors).toEqual({ snap_allotment: ["a"] });
    expect(result.ruleFiles).toEqual({
      snap_allotment: "statutes/7/2017/a.yaml",
    });
    expect(result.citedByFiles).toEqual([]);
  });

  it("assembles indexed rules by module in materialized rank order", async () => {
    const linesModule =
      "us/policy/usitc/us-tariff-duty/lines/generated/ch22";
    const linesFile =
      "policies/usitc/us-tariff-duty/lines/generated/ch22.yaml";
    const compositionModule = "us/policy/cbp/us-tariff-duty/composition";
    const compositionFile = "policies/cbp/us-tariff-duty/composition.yaml";
    configureMirror({
      path: {
        data: [
          {
            citation_path: SECTION,
            file_path: "statutes/26/32.yaml",
            raw_yaml: ruleYaml("eitc_amount", "26 USC 32(a)"),
          },
        ],
        error: null,
      },
      ruleCitations: {
        data: [
          ruleCitationRow({
            moduleCitationPath: linesModule,
            filePath: linesFile,
            ruleName: "ch22_general_rate",
            rank: 1,
            atomKinds: ["value"],
          }),
          ruleCitationRow({
            moduleCitationPath: compositionModule,
            filePath: compositionFile,
            ruleName: "computed_overlay",
            rank: 2,
            atomKinds: ["formula"],
          }),
          ruleCitationRow({
            moduleCitationPath: linesModule,
            filePath: linesFile,
            ruleName: "ch22_guard",
            rank: 3,
            atomKinds: ["condition", "predicate"],
          }),
        ],
        count: 3,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(
      parseRuleSpec(result.encoding!.rulespec_content!).rules.map(
        (rule) => rule.name,
      ),
    ).toEqual([
      "eitc_amount",
      "ch22_general_rate",
      "computed_overlay",
      "ch22_guard",
    ]);
    expect(result.citedByFiles).toEqual([
      {
        citationPath: linesModule,
        filePath: linesFile,
        jurisdiction: linesModule.split("/")[0],
        rules: [
          {
            renderedName: "ch22_general_rate",
            canonicalName: "ch22_general_rate",
            rank: 1,
            atomKinds: ["value"],
          },
          {
            renderedName: "ch22_guard",
            canonicalName: "ch22_guard",
            rank: 3,
            atomKinds: ["condition", "predicate"],
          },
        ],
      },
      {
        citationPath: compositionModule,
        filePath: compositionFile,
        jurisdiction: compositionModule.split("/")[0],
        rules: [
          {
            renderedName: "computed_overlay",
            canonicalName: "computed_overlay",
            rank: 2,
            atomKinds: ["formula"],
          },
        ],
      },
    ]);
    expect(
      mirrorQueryCalls.filter((call) => call.kind === "ruleCitations"),
    ).toEqual([
      {
        kind: "ruleCitations",
        method: "select",
        args: [
          "module_citation_path, file_path, rule_name, jurisdiction, is_module_source, atom_kinds, rank, rule_yaml",
          { count: "exact" },
        ],
      },
      // Gated families are excluded before the exact count is taken,
      // so the reported overflow describes only showable rules.
      {
        kind: "ruleCitations",
        method: "not",
        args: ["module_citation_path", "like", "xg/%"],
      },
      {
        kind: "ruleCitations",
        method: "not",
        args: ["module_citation_path", "like", "xg-%"],
      },
      {
        kind: "ruleCitations",
        method: "eq",
        args: ["citation_path", SECTION],
      },
      {
        kind: "ruleCitations",
        method: "order",
        args: ["rank", { ascending: true }],
      },
      {
        kind: "ruleCitations",
        method: "order",
        args: ["module_citation_path", { ascending: true }],
      },
      {
        kind: "ruleCitations",
        method: "order",
        args: ["rule_name", { ascending: true }],
      },
      {
        kind: "ruleCitations",
        method: "limit",
        args: [120],
      },
    ]);
    expect(
      mirrorQueryCalls.some((call) => call.kind === "citedByFallback"),
    ).toBe(false);
  });

  it("renders every same-basename state SNAP collision with a stable full slug", async () => {
    const jurisdictions = ["us-co", "us-ga", "us-md", "us-ny"];
    const canonicalName = "snap_maximum_allotment";
    configureMirror({
      ruleCitations: {
        data: jurisdictions.map((jurisdiction) =>
          ruleCitationRow({
            moduleCitationPath: `${jurisdiction}/policy/snap/fy-2026-benefit-calculation`,
            filePath: `policies/${jurisdiction}/snap/fy-2026-benefit-calculation.yaml`,
            ruleName: canonicalName,
            rank: 0,
            isModuleSource: true,
          }),
        ),
        count: 4,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    const renderedNames = [
      canonicalName,
      `${canonicalName}@policy.snap.fy-2026-benefit-calculation`,
      `${canonicalName}@policy.snap.fy-2026-benefit-calculation#2`,
      `${canonicalName}@policy.snap.fy-2026-benefit-calculation#3`,
    ];
    expect(
      parseRuleSpec(result.encoding!.rulespec_content!).rules.map(
        (rule) => rule.name,
      ),
    ).toEqual(renderedNames);
    expect(result.citedByFiles).toHaveLength(4);
    expect(
      result.citedByFiles.flatMap((file) =>
        file.rules.map((rule) => rule.renderedName),
      ),
    ).toEqual(renderedNames);
    expect(
      result.citedByFiles.flatMap((file) =>
        file.rules.map((rule) => rule.canonicalName),
      ),
    ).toEqual(Array(4).fill(canonicalName));
    expect(Object.keys(result.ruleFiles)).toEqual(renderedNames);
  });

  it("computes rule overflow from the exact index count", async () => {
    configureMirror({
      ruleCitations: {
        data: [
          ruleCitationRow({
            moduleCitationPath: "us/policy/a/one",
            ruleName: "one_rule",
            rank: 1,
            atomKinds: ["value"],
          }),
          ruleCitationRow({
            moduleCitationPath: "us/policy/a/two",
            ruleName: "two_rule",
            rank: 3,
            atomKinds: ["condition"],
          }),
        ],
        count: 206,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(result.citedByFiles).toHaveLength(2);
    expect(result.citedByOverflow).toBe(204);
    expect(result.citedByOverflowUnit).toBe("rules");
  });

  it("carries each citing module's own jurisdiction, not the provision's", async () => {
    // A state module citing a federal provision links into its own repo.
    configureMirror({
      ruleCitations: {
        data: [
          ruleCitationRow({
            moduleCitationPath: "us-co/policy/snap/fy-2026-benefit-calculation",
            filePath: "policies/snap/fy-2026-benefit-calculation.yaml",
            ruleName: "co_snap_allotment",
            rank: 0,
            isModuleSource: true,
          }),
        ],
        count: 1,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(SECTION.split("/")[0]).toBe("us");
    expect(result.citedByFiles.map((file) => file.jurisdiction)).toEqual(["us-co"]);
  });

  it("carries a fallback module's own jurisdiction, not the provision's", async () => {
    configureMirror({
      ruleCitations: { data: null, error: { message: "rule_citations is unavailable" } },
      citedByFallback: {
        data: [
          {
            citation_path: "us-co/policy/snap/fy-2026-benefit-calculation",
            file_path: "policies/cdhs/snap/fy-2026-benefit-calculation.yaml",
            raw_yaml: citedByYaml(["co_snap_value"], SECTION),
          },
        ],
        count: 1,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(SECTION.split("/")[0]).toBe("us");
    expect(result.citedByFiles.map((file) => file.jurisdiction)).toEqual(["us-co"]);
  });

  it("counts the fallback's overflow in modules", async () => {
    configureMirror({
      ruleCitations: { data: null, error: { message: "rule_citations is unavailable" } },
      citedByFallback: {
        data: [
          {
            citation_path: "us/policy/cbp/us-tariff-duty/composition",
            file_path: "policies/cbp/us-tariff-duty/composition.yaml",
            raw_yaml: citedByYaml(["fallback_value"], SECTION),
          },
        ],
        count: 75,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(result.citedByOverflow).toBe(74);
    expect(result.citedByOverflowUnit).toBe("modules");
  });

  it("uses the whole-file value path fallback only when the rule index errors", async () => {
    const fallbackModule = "us/policy/cbp/us-tariff-duty/composition";
    const fallbackFile = "policies/cbp/us-tariff-duty/composition.yaml";
    configureMirror({
      ruleCitations: {
        data: null,
        error: { message: "rule_citations is unavailable" },
      },
      citedByFallback: {
        data: [
          {
            citation_path: fallbackModule,
            file_path: fallbackFile,
            raw_yaml: citedByYaml(
              ["fallback_value", "fallback_condition"],
              SECTION,
            ),
          },
        ],
        count: 1,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(result.citedByFiles).toEqual([
      {
        citationPath: fallbackModule,
        filePath: fallbackFile,
        jurisdiction: "us",
        rules: [
          {
            renderedName: "fallback_condition",
            canonicalName: "fallback_condition",
            rank: 0,
            atomKinds: [],
          },
          {
            renderedName: "fallback_value",
            canonicalName: "fallback_value",
            rank: 0,
            atomKinds: [],
          },
        ],
      },
    ]);
    expect(
      mirrorQueryCalls.filter((call) => call.kind === "citedByFallback"),
    ).toEqual([
      {
        kind: "citedByFallback",
        method: "contains",
        args: ["value_citation_paths", [SECTION]],
      },
      {
        kind: "citedByFallback",
        method: "order",
        args: ["citation_path", { ascending: true }],
      },
      {
        kind: "citedByFallback",
        method: "limit",
        args: [60],
      },
    ]);
  });

  it("serves indexed citing rules when the path range is empty", async () => {
    const tariffPath = "us/statute/hts/2203.00.00";
    const policyCitation =
      "us/policy/usitc/us-tariff-duty/lines/generated/ch22";
    const policyFile =
      "policies/usitc/us-tariff-duty/lines/generated/ch22.yaml";
    configureMirror({
      ruleCitations: {
        data: [
          ruleCitationRow({
            moduleCitationPath: policyCitation,
            filePath: policyFile,
            ruleName: "ch22_general_rate",
            rank: 1,
            atomKinds: ["value"],
          }),
        ],
        count: 1,
        error: null,
      },
    });

    const result = await getSectionEncoding(tariffPath);
    expect(result.encodingRootPath).toBe(tariffPath);
    expect(
      parseRuleSpec(result.encoding!.rulespec_content!).rules.map(
        (rule) => rule.name,
      ),
    ).toEqual(["ch22_general_rate"]);
    expect(result.ruleFiles).toEqual({ ch22_general_rate: policyFile });
    expect(result.citedByFiles[0]).toEqual({
      citationPath: policyCitation,
      filePath: policyFile,
      jurisdiction: "us",
      rules: [
        {
          renderedName: "ch22_general_rate",
          canonicalName: "ch22_general_rate",
          rank: 1,
          atomKinds: ["value"],
        },
      ],
    });
    expect(getStoredEncodingMock).not.toHaveBeenCalled();
  });

  it("excludes indexed rows whose file path is already path-matched", async () => {
    const content = ruleYaml("eitc_amount", "26 USC 32(a)");
    const pathFile = "statutes/26/32.yaml";
    configureMirror({
      path: {
        data: [
          {
            citation_path: SECTION,
            file_path: pathFile,
            raw_yaml: content,
          },
        ],
        error: null,
      },
      ruleCitations: {
        data: [
          ruleCitationRow({
            moduleCitationPath: "us/policy/reindexed/module",
            filePath: pathFile,
            ruleName: "duplicate_index_row",
            rank: 3,
            atomKinds: ["condition"],
          }),
        ],
        count: 1,
        error: null,
      },
    });

    const result = await getSectionEncoding(SECTION);
    expect(result.citedByFiles).toEqual([]);
    expect(result.encoding?.file_path).toBe(pathFile);
    expect(result.encoding?.rulespec_content).toBe(content);
    expect(result.ruleFiles).toEqual({ eitc_amount: pathFile });
  });

});

describe("ancestor walk-up (request deeper than the encoded file)", () => {
  it("serves the nearest ancestor module and reports its root path", async () => {
    // First query (at-or-below the deep path): nothing. Second query
    // (ancestor chain): the section-level 273/10 module.
    const sectionYaml = ruleYaml(
      "snap_calculated_monthly_allotment_before_minimums",
      "7 CFR 273.10(e)(2)(ii)(A)",
    );
    configureMirror({
      ancestor: {
        data: [
          {
            citation_path: "us/regulation/7/273/10",
            file_path: "regulations/7-cfr/273/10.yaml",
            raw_yaml: sectionYaml,
          },
        ],
        error: null,
      },
    });

    const result = await getSectionEncoding(
      "us/regulation/7/273/10/e/2/ii/A",
    );
    expect(result.encodingRootPath).toBe("us/regulation/7/273/10");
    expect(result.encoding?.file_path).toBe("regulations/7-cfr/273/10.yaml");
    expect(result.encoding?.rulespec_content).toContain(
      "snap_calculated_monthly_allotment_before_minimums",
    );
  });

  it("escapes a quote or a backslash in an ancestor the client will quote", async () => {
    configureMirror();
    mirrorQueryCalls.length = 0;
    await getSectionEncoding('us/statute/42/a"),\\b/c');
    expect(
      mirrorQueryCalls.filter((call) => call.method === "in").map((call) => call.args),
    ).toEqual([["citation_path", ['us/statute/42/a\\"),\\\\b', "us/statute/42"]]]);
  });

  it("merges ancestor rules citing a deep path with the files below it", async () => {
    // /us/statute/26/32/c: earned_income lives in 32/c/2.yaml below the
    // path, eitc_qualifying_child cites 32(c)(3) from the section file
    // above it. Both must reach the rail, each with the right anchor.
    configureMirror({
      path: {
        data: [
          {
            citation_path: `${SECTION}/c/2`,
            file_path: "statutes/26/32/c/2.yaml",
            raw_yaml: ruleYaml("earned_income", "26 USC 32(c)(2)(A)"),
          },
        ],
        error: null,
      },
      ancestor: {
        data: [
          {
            citation_path: SECTION,
            file_path: "statutes/26/32.yaml",
            raw_yaml: [
              ruleYaml("eitc_qualifying_child", "26 USC 32(c)(3)"),
              "  - name: eitc_amount",
              "    kind: derived",
              "    source: 26 USC 32(a)",
              "    versions:",
              "      - effective_from: '2026-01-01'",
              "        formula: 'x'",
            ].join("\n"),
          },
        ],
        error: null,
      },
    });

    const result = await getSectionEncoding(`${SECTION}/c`);
    const doc = parseRuleSpec(result.encoding!.rulespec_content!);
    expect(doc.rules.map((rule) => rule.name)).toEqual([
      "earned_income",
      "eitc_qualifying_child",
    ]);
    expect(result.fileAnchors).toEqual({
      earned_income: ["2"],
      eitc_qualifying_child: ["3"],
    });
    expect(result.ruleFiles).toEqual({
      earned_income: "statutes/26/32/c/2.yaml",
      eitc_qualifying_child: "statutes/26/32.yaml",
    });
    // The rules join at the requested path, not the ancestor's.
    expect(result.encodingRootPath).toBe(`${SECTION}/c`);
  });

  it("merges dotted CFR ancestor citations with deep descendant files", async () => {
    const regulation = "us/regulation/7/273/9";
    configureMirror({
      path: {
        data: [
          {
            citation_path: `${regulation}/d/6/iii`,
            file_path: "regulations/7-cfr/273/9/d/6/iii.yaml",
            raw_yaml: ruleYaml("homeless_shelter", "7 CFR 273.9(d)(6)(iii)"),
          },
        ],
        error: null,
      },
      ancestor: {
        data: [
          {
            citation_path: regulation,
            file_path: "regulations/7-cfr/273/9.yaml",
            raw_yaml: ruleYaml("standard_deduction", "7 CFR 273.9(d)(1)"),
          },
        ],
        error: null,
      },
    });

    const result = await getSectionEncoding(`${regulation}/d`);
    const doc = parseRuleSpec(result.encoding!.rulespec_content!);
    expect(doc.rules.map((rule) => rule.name)).toEqual([
      "homeless_shelter",
      "standard_deduction",
    ]);
    expect(result.fileAnchors).toEqual({
      homeless_shelter: ["6"],
      standard_deduction: ["1"],
    });
  });

  it("keeps serving a lone descendant directly when the ancestor has no citing rules", async () => {
    configureMirror({
      path: {
        data: [
          {
            citation_path: `${SECTION}/c/2`,
            file_path: "statutes/26/32/c/2.yaml",
            raw_yaml: ruleYaml("earned_income", "26 USC 32(c)(2)(A)"),
          },
        ],
        error: null,
      },
      ancestor: {
        data: [
          {
            citation_path: SECTION,
            file_path: "statutes/26/32.yaml",
            raw_yaml: ruleYaml("eitc_amount", "26 USC 32(a)"),
          },
        ],
        error: null,
      },
    });

    const result = await getSectionEncoding(`${SECTION}/c`);
    expect(result.encoding?.encoding_run_id).toBe(
      "github:statutes/26/32/c/2.yaml",
    );
    expect(result.fileAnchors).toEqual({ earned_income: ["2"] });
  });

  it("holds nothing when no ancestor file exists either", async () => {
    configureMirror();
    expect(await getSectionEncoding("us/statute/26/32/a")).toBeNull();
  });
});

describe("a provision's rules under all of its paths", () => {
  const PATHS = ["us/guidance/x/page-1", "us/policy/x/page-1", "us/manual/x/page-1"];
  const ROOT = {
    id: "rule-1",
    citation_path: PATHS[0]!,
    jurisdiction: "us",
    rulespec_path: "policies/x.yaml",
  };
  /** Reads the index as `rows` holds it; each entry fails or lists paths. */
  function index(files: string[] | "fails", citations: string[] | "fails" = []) {
    const reads: string[] = [];
    mirrorFromMock.mockImplementation((table: string) => {
      const held = table === "rule_citations" ? citations : files;
      reads.push(table);
      let asked = "";
      const self: Record<string, unknown> = {};
      for (const method of ["select", "not", "order", "limit", "contains"]) {
        self[method] = () => self;
      }
      for (const method of ["or", "in", "eq"]) {
        self[method] = (...args: unknown[]) => {
          asked += JSON.stringify(args);
          return self;
        };
      }
      self.then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          held === "fails"
            ? FAILED
            : {
                error: null,
                count: null,
                data: held
                  .filter((path) => new RegExp(`${path}[",)]`).test(asked))
                  .map((path) => ({
                    citation_path: path,
                    file_path: `${path}.yaml`,
                    raw_yaml: ruleYaml("rule_x", "X"),
                    module_citation_path: "us/policy/y",
                    rule_name: "rule_y",
                    rank: 0,
                    rule_yaml: citationRuleYaml("rule_y"),
                  })),
              },
        ).then(resolve);
      return self;
    });
    return reads;
  }
  beforeEach(() => {
    getStoredEncodingMock.mockReset().mockResolvedValue(null);
    mirrorFromMock.mockReset();
  });

  it("asks the index once, and then the stored runs once, when it holds nothing", async () => {
    const reads = index([]);
    const result = await getEncodingAcrossPaths(ROOT, PATHS);
    expect(result.encoding).toBeNull();
    expect(reads.sort()).toEqual(["rule_citations", "rulespec_files"]);
    expect(getStoredEncodingMock.mock.calls).toEqual([[ROOT]]);
  });

  it("serves a stored run where the index holds nothing", async () => {
    index([]);
    const run = encodingRow("policies/x/page-1.yaml", ruleYaml("rule_old", "X"));
    getStoredEncodingMock.mockResolvedValue(run);
    const result = await getEncodingAcrossPaths(ROOT, PATHS);
    expect(result.encoding).toBe(run);
    expect(result.encodingRootPath).toBe(PATHS[0]);
    expect(result.ruleFiles).toEqual({ rule_old: "policies/x/page-1.yaml" });
  });

  it("asks for no stored run for a root that stands in for the rows below it", async () => {
    index([]);
    getStoredEncodingMock.mockResolvedValue(encodingRow("x.yaml", ruleYaml("rule_old", "X")));
    const root = { ...ROOT, id: `${SYNTHETIC_ROOT_PREFIX}${PATHS[0]}` };
    expect((await getEncodingAcrossPaths(root, PATHS)).encoding).toBeNull();
    expect(getStoredEncodingMock).not.toHaveBeenCalled();
  });

  it("serves the index under a later path, and says which", async () => {
    index([PATHS[2]!]);
    const result = await getEncodingAcrossPaths(ROOT, PATHS);
    expect(result.encodingRootPath).toBe(PATHS[2]);
    expect(result.foundFor).toBe(PATHS[2]);
    expect(Object.keys(result.ruleFiles)).toEqual(["rule_x"]);
    // Asked once, after the first path.
    expect(getStoredEncodingMock.mock.calls).toEqual([[ROOT]]);
  });

  it("serves the section's stored run before the index under a later path", async () => {
    index([PATHS[1]!]);
    const run = encodingRow("policies/x/page-1.yaml", ruleYaml("rule_old", "X"));
    getStoredEncodingMock.mockResolvedValue(run);
    expect((await getEncodingAcrossPaths(ROOT, PATHS)).encoding).toBe(run);
  });

  it("asks for no stored run where the index has the first path", async () => {
    index([PATHS[0]!]);
    expect((await getEncodingAcrossPaths(ROOT, PATHS)).foundFor).toBe(PATHS[0]);
    expect(getStoredEncodingMock).not.toHaveBeenCalled();
  });

  it("finds a rule that only cites the provision", async () => {
    index([], [PATHS[0]!]);
    const result = await getEncodingAcrossPaths(ROOT, PATHS);
    expect(result.citedByFiles.map((file) => file.citationPath)).toEqual(["us/policy/y"]);
  });

  it("finds a file above the provision", async () => {
    index(["us/statute/26/32"]);
    const result = await getEncodingAcrossPaths(ROOT, ["us/statute/26/32/a/1"]);
    expect(result.encodingRootPath).toBe("us/statute/26/32");
  });

  it("throws when the files did not load, and when the stored runs did not", async () => {
    index("fails");
    await expect(getEncodingAcrossPaths(ROOT, PATHS)).rejects.toThrow(DataUnavailableError);
    expect(getStoredEncodingMock).not.toHaveBeenCalled();

    index([]);
    getStoredEncodingMock.mockRejectedValue(new DataUnavailableError());
    await expect(getEncodingAcrossPaths(ROOT, PATHS)).rejects.toThrow(DataUnavailableError);
  });

  it("goes path by path without the citation index, which has a fallback there", async () => {
    const reads = index([], "fails");
    await getEncodingAcrossPaths(ROOT, [PATHS[0]!]);
    expect(reads.filter((table) => table === "rule_citations")).toHaveLength(2);
    expect(getStoredEncodingMock).toHaveBeenCalledTimes(1);
  });
});

describe("registered app_visibility gate", () => {
  beforeEach(() => {
    getStoredEncodingMock.mockReset();
    mirrorFromMock.mockReset();
    mirrorQueryCalls.length = 0;
    configureMirror();
  });

  const ISRAEL_SECTION = "xg/statute/income-tax-ordinance/section-121";

  it("serves nothing for a gated family, even with a populated mirror row", async () => {
    // The defect this pins: the mirror is a second store for the same
    // encodings the GitHub readers already refuse, and it had no
    // visibility gate at all — so a leaked or pre-gating row served
    // rulespec-xg's YAML through the reader.
    mirrorRows([
      {
        citation_path: ISRAEL_SECTION,
        file_path: "statutes/income-tax-ordinance/section-121.yaml",
        raw_yaml: ruleYaml("income_tax_liability", "פקודת מס הכנסה 121"),
      },
    ]);
    getStoredEncodingMock.mockResolvedValue(null);

    expect(await getSectionEncoding(ISRAEL_SECTION)).toBeNull();
    // Refused before any read, and with all of the provision's paths.
    expect(
      await getEncodingAcrossPaths(
        { id: "rule-il", citation_path: ISRAEL_SECTION, jurisdiction: "xg", rulespec_path: null },
        [ISRAEL_SECTION],
      ),
    ).toEqual({
      encoding: null,
      encodingRootPath: null,
      fileAnchors: {},
      ruleFiles: {},
      citedByFiles: [],
      citedByOverflow: 0,
      citedByOverflowUnit: "rules",
    });
    expect(mirrorFromMock).not.toHaveBeenCalled();
    expect(getStoredEncodingMock).not.toHaveBeenCalled();
  });

  it("keeps a gated family's module off a public provision's page", async () => {
    // rule_citations is keyed by the CITED provision, so a gated
    // pilot module citing a US provision would otherwise render in
    // that section's "Encoded from this provision" group.
    configureMirror({
      ruleCitations: {
        data: [
          ruleCitationRow({
            moduleCitationPath: `${ISRAEL_SECTION}/credits`,
            ruleName: "israel_credit_points",
            rank: 0,
          }),
          ruleCitationRow({
            moduleCitationPath: "us/policy/usda/snap/fy-2026-cola",
            ruleName: "snap_benefit",
            rank: 0,
          }),
        ],
        error: null,
        count: 2,
      },
    });

    const result = await getSectionEncoding(SECTION);

    expect(result.citedByFiles.map((file) => file.citationPath)).toEqual([
      "us/policy/usda/snap/fy-2026-cola",
    ]);
    // The exclusion is in the query as well, so the exact count the
    // overflow figure is derived from never included the gated rows.
    expect(
      mirrorQueryCalls.filter((call) => call.method === "not"),
    ).toEqual([
      {
        kind: "ruleCitations",
        method: "not",
        args: ["module_citation_path", "like", "xg/%"],
      },
      {
        kind: "ruleCitations",
        method: "not",
        args: ["module_citation_path", "like", "xg-%"],
      },
    ]);
  });

  it("drops a gated module from the whole-file cited-by fallback", async () => {
    configureMirror({
      ruleCitations: { data: null, error: { message: "no table" }, count: null },
      citedByFallback: {
        data: [
          {
            citation_path: `${ISRAEL_SECTION}/credits`,
            file_path: "statutes/income-tax-ordinance/section-121/credits.yaml",
            raw_yaml: citedByYaml(["israel_credit_points"], SECTION),
          },
          {
            citation_path: "us/policy/usda/snap/fy-2026-cola",
            file_path: "policies/usda/snap/fy-2026-cola.yaml",
            raw_yaml: citedByYaml(["snap_benefit"], SECTION),
          },
        ],
        error: null,
        count: 2,
      },
    });

    const result = await getSectionEncoding(SECTION);

    expect(result.citedByFiles.map((file) => file.citationPath)).toEqual([
      "us/policy/usda/snap/fy-2026-cola",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import type { PipelineAttempt } from "./encoding-pipeline";
import type { ScreenerParity } from "./screener-parity";
import {
  documentKind,
  documentWhole,
  parseTarget,
  snapLandings,
  snapProjection,
  snapStateRows,
  snapStatesHref,
  type SnapBundleRow,
  type SnapDocumentRow,
} from "./snap-states";

const WEEK_MS = 7 * 86_400_000;
const NOW = Date.parse("2026-12-16T15:00:00Z");
const ago = (weeks: number) => new Date(NOW - weeks * WEEK_MS).toISOString();

function doc(overrides: Partial<SnapDocumentRow>): SnapDocumentRow {
  return {
    bundle_id: "us-vt/snap",
    name: "Manual",
    citation_path: "us-vt/manual/dcf/3squaresvt",
    scope: "in",
    in_corpus: true,
    provisions: 10,
    encoded_provisions: 0,
    unvalidated_provisions: 0,
    partly_provisions: 0,
    deferred_provisions: 0,
    provisions_in_progress: 0,
    provisions_failed: 0,
    ...overrides,
  };
}

function landed(citation: string, at: string, overrides: Partial<PipelineAttempt> = {}): PipelineAttempt {
  return {
    id: `run-${citation}-${at}`,
    citation,
    dispatched_at: at,
    pr_state: "merged",
    pr_targets_default: true,
    pr_merged_at: at,
    pr_via_state: null,
    pr_via_merged_at: null,
    ...overrides,
  } as PipelineAttempt;
}

const parity = { households: 100, households_matching: 90, report_url: "https://example.test/r", generated_at: "2026-08-07T00:00:00Z" } as ScreenerParity;

describe("documents", () => {
  it("reads a document's kind from its corpus path", () => {
    expect(documentKind("us-ar/manual/dhs/snap-policy-manual")).toBe("manual");
    expect(documentKind("us-co/regulation/10-ccr-2506-1")).toBe("regulation");
    expect(documentKind("us-az/statute/46")).toBe("statute");
    expect(documentKind("us-ak/guidance/doh/hr1")).toBe("other");
    expect(documentKind(null)).toBe("other");
  });

  it("calls a document whole only when every unit is landed or deferred", () => {
    expect(documentWhole(doc({ encoded_provisions: 6, unvalidated_provisions: 1, deferred_provisions: 3 }))).toBe(true);
    expect(documentWhole(doc({ encoded_provisions: 9 }))).toBe(false);
    expect(documentWhole(doc({ encoded_provisions: 9, partly_provisions: 1 }))).toBe(false);
    expect(documentWhole(doc({ in_corpus: false, provisions: 0 }))).toBe(false);
    expect(documentWhole(doc({ scope: "excluded", encoded_provisions: 10 }))).toBe(false);
  });
});

describe("snapLandings", () => {
  const documents = [doc({}), doc({ bundle_id: "us-ct/snap", citation_path: "us-ct/manual/dss/snap" }), doc({ scope: "excluded", citation_path: "us-vt/manual/old" })];

  it("counts a citation once, at its first merge into the default branch, under its state", () => {
    const landings = snapLandings(
      [
        landed("us-vt/manual/dcf/3squaresvt/1600/a", ago(1)),
        landed("us-vt:manual/dcf/3squaresvt/1600/a", ago(3)),
        landed("us-ct/manual/dss/snap/p-1", ago(2)),
      ],
      documents
    );
    expect(landings).toEqual([
      { citation: "us-vt/manual/dcf/3squaresvt/1600/a", jurisdiction: "us-vt", at: ago(3) },
      { citation: "us-ct/manual/dss/snap/p-1", jurisdiction: "us-ct", at: ago(2) },
    ]);
  });

  it("leaves out what did not reach main, and citations outside the documents", () => {
    const landings = snapLandings(
      [
        landed("us-vt/manual/dcf/3squaresvt/1700", ago(1), { pr_state: "open", pr_merged_at: null }),
        landed("us-vt/manual/dcf/3squaresvt/1800", ago(1), { pr_targets_default: false }),
        landed("us-vt/manual/old/1", ago(1)),
        landed("us/statute/7/2014", ago(1)),
        // A side branch whose own PR then merged counts from that merge.
        landed("us-vt/manual/dcf/3squaresvt/1900", ago(2), { pr_targets_default: false, pr_via_state: "merged", pr_via_merged_at: ago(1) }),
      ],
      documents
    );
    expect(landings).toEqual([{ citation: "us-vt/manual/dcf/3squaresvt/1900", jurisdiction: "us-vt", at: ago(1) }]);
  });
});

describe("snapStateRows", () => {
  const bundles: SnapBundleRow[] = [
    { id: "us/snap", jurisdiction: "us", parity: null },
    { id: "us-vt/snap", jurisdiction: "us-vt", parity: null },
    { id: "us-co/snap", jurisdiction: "us-co", parity, program_file: "programs/us-co/snap/fy-2026.yaml" },
    { id: "us-wv/snap", jurisdiction: "us-wv", parity: null, program_file: null },
  ];
  const documents = [
    doc({ provisions: 100, encoded_provisions: 40, unvalidated_provisions: 5, deferred_provisions: 10, partly_provisions: 2, provisions_failed: 3, provisions_in_progress: 1 }),
    doc({ citation_path: "us-vt/regulation/x", provisions: 4, encoded_provisions: 4 }),
    doc({ citation_path: "us-vt/manual/gone", in_corpus: false, provisions: 0 }),
    doc({ citation_path: "us-vt/manual/back-year", scope: "excluded" }),
    doc({ bundle_id: "us-co/snap", citation_path: "us-co/regulation/10-ccr-2506-1", provisions: 20, encoded_provisions: 15, deferred_provisions: 5 }),
  ];
  const landings = snapLandings(
    [landed("us-vt/manual/dcf/3squaresvt/a", ago(1)), landed("us-vt/manual/dcf/3squaresvt/b", ago(6))],
    documents
  );
  const rows = snapStateRows(bundles, documents, landings, NOW);

  it("gives one row per state, without the federal bundle", () => {
    expect(rows.map((r) => r.jurisdiction)).toEqual(["us-co", "us-vt", "us-wv"]);
  });

  it("splits a state's units by how far they got", () => {
    const vt = rows.find((r) => r.jurisdiction === "us-vt")!;
    expect(vt).toMatchObject({
      documents: 3,
      held: 2,
      excluded: 1,
      units: 104,
      landed: 49,
      deferred: 10,
      partly: 2,
      refused: 3,
      inProgress: 1,
      notTried: 39,
      remaining: 45,
      wholeDocuments: 1,
      whole: false,
      programFile: null,
      finished: false,
      recentLandings: 1,
      lastLandedAt: ago(1),
    });
    expect(vt.kinds).toEqual([
      { kind: "manual", documents: 2, units: 100 },
      { kind: "regulation", documents: 1, units: 4 },
    ]);
  });

  it("calls a state finished only with whole documents, a program file and a comparison", () => {
    expect(rows.find((r) => r.jurisdiction === "us-co")).toMatchObject({ whole: true, programFile: true, finished: true, remaining: 0 });
    // No documents listed: not whole, and its program file is on record as absent.
    expect(rows.find((r) => r.jurisdiction === "us-wv")).toMatchObject({ documents: 0, whole: false, programFile: false, finished: false });
  });
});

describe("snapProjection", () => {
  const bundles: SnapBundleRow[] = [
    { id: "us-vt/snap", jurisdiction: "us-vt", parity: null },
    { id: "us-ct/snap", jurisdiction: "us-ct", parity: null },
  ];
  const documents = [
    doc({ provisions: 60, encoded_provisions: 20 }),
    doc({ bundle_id: "us-ct/snap", citation_path: "us-ct/manual/dss/snap", provisions: 40 }),
  ];
  const attempts = [
    ...Array.from({ length: 8 }, (_, i) => landed(`us-vt/manual/dcf/3squaresvt/r${i}`, ago(0.5))),
    ...Array.from({ length: 8 }, (_, i) => landed(`us-ct/manual/dss/snap/r${i}`, ago(2.5))),
    ...Array.from({ length: 4 }, (_, i) => landed(`us-ct/manual/dss/snap/o${i}`, ago(6.5))),
  ];
  const landings = snapLandings(attempts, documents);
  const rows = snapStateRows(bundles, documents, landings, NOW);

  it("measures the trailing pace and what it projects", () => {
    const p = snapProjection(rows, landings, NOW);
    expect(p.weeks.map((w) => w.landings)).toEqual([0, 4, 0, 0, 0, 8, 0, 8]);
    expect(p.pace).toBe(4);
    expect(p.longPace).toBe(2.5);
    expect(p).toMatchObject({ statesLeft: 2, remaining: 80, unitsPerState: 40, statesPerWeek: 0.1, target: null });
    // 80 units at 4 a week is 20 weeks; at 2.5 a week, 32 weeks.
    expect(p.finish).toEqual({ from: new Date(NOW + 20 * WEEK_MS).toISOString(), to: new Date(NOW + 32 * WEEK_MS).toISOString() });
  });

  it("says what a target date needs", () => {
    const target = new Date(NOW + 10 * WEEK_MS).toISOString().slice(0, 10);
    const p = snapProjection(rows, landings, NOW, target);
    expect(p.target?.date).toBe(target);
    expect(p.target!.unitsPerWeek).toBeGreaterThan(8);
    expect(p.target!.unitsPerWeek).toBeLessThan(8.2);
    expect(p.target!.timesPace).toBeCloseTo(p.target!.unitsPerWeek / 4);
    expect(p.target!.statesPerWeek).toBeCloseTo(2 / p.target!.weeks);
    // A date that has passed asks for nothing.
    expect(snapProjection(rows, landings, NOW, "2026-01-01").target).toBeNull();
  });

  it("projects nothing when nothing landed in the window", () => {
    const old = snapLandings([landed("us-vt/manual/dcf/3squaresvt/x", ago(7))], documents);
    const p = snapProjection(rows, old, NOW, new Date(NOW + 10 * WEEK_MS).toISOString().slice(0, 10));
    expect(p).toMatchObject({ pace: 0, statesPerWeek: null, finish: null });
    expect(p.target).toMatchObject({ timesPace: null });
  });
});

describe("the view's address", () => {
  it("accepts a calendar date only", () => {
    expect(parseTarget("2027-06-30")).toBe("2027-06-30");
    expect(parseTarget("2027-13-45")).toBeNull();
    expect(parseTarget("June 30")).toBeNull();
    expect(parseTarget(null)).toBeNull();
  });

  it("carries the target date", () => {
    expect(snapStatesHref()).toBe("/ops?tab=programs&view=snap-states");
    expect(snapStatesHref("2027-06-30")).toBe("/ops?tab=programs&view=snap-states&target=2027-06-30");
  });
});

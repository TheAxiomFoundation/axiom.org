import { describe, expect, it } from "vitest";
import type { TierCounts } from "./program-bundles";
import { neededPace, parseTarget, programStates, type StateComparison } from "./program-states";
import type { ProjectionBundle, SnapshotPoint } from "./tier-projections";

const WEEK_MS = 7 * 86_400_000;
const NOW = Date.parse("2026-12-16T15:00:00Z");
const DAYS = ["2026-11-18", "2026-11-25", "2026-12-02", "2026-12-09", "2026-12-16"];

/** Full-bundle counts: documents (whole, not in the corpus) and provisions (encoded, failed, deferred); a document not in the corpus counts as one provision in no state. */
const counts = (
  documents: number,
  whole: number,
  missing: number,
  provisions: number,
  encoded: number,
  failed = 0,
  deferred = 0
): TierCounts => ({
  documents,
  excluded: 0,
  byStatus: { complete: whole, unvalidated: 0, partly: 0, not_started: documents - whole - missing, not_in_corpus: missing },
  provisions,
  byProvisionState: { encoded, unvalidated: 0, partly: 0, deferred, in_progress: 0, failed, not_started: provisions - encoded - failed - deferred - missing },
  units: 0,
  byUnitState: { encoded: 0, unvalidated: 0, partly: 0, deferred: 0, in_progress: 0, failed: 0, not_encoded: 0, not_in_corpus: 0 },
});

const bundle = (jurisdiction: string, title: string, full: TierCounts): ProjectionBundle => ({
  id: `${jurisdiction}/snap`,
  title,
  program: "snap",
  jurisdiction,
  counts: { full },
});

// The federal layer: 10 documents (1 whole), 100 provisions, 20 encoded. Each state's bundle adds its own layer.
const bundles = [
  bundle("us", "SNAP: federal law", counts(10, 1, 0, 100, 20)),
  // Colorado: 2 documents, both whole, 50 provisions all encoded.
  bundle("us-co", "Colorado SNAP", counts(12, 3, 0, 150, 70)),
  // Vermont: 4 documents, 1 whole, 200 provisions: 40 encoded, 10 refused, 5 deferred.
  bundle("us-vt", "Vermont SNAP", counts(14, 2, 0, 300, 60, 10, 5)),
  // Texas: 3 documents, none in the corpus.
  bundle("us-tx", "Texas SNAP", counts(13, 1, 3, 103, 20)),
  // Arizona: 5 documents, 4 not in the corpus; the one held has 10 provisions, 2 encoded.
  bundle("us-az", "Arizona SNAP", counts(15, 1, 4, 114, 22)),
  // Wyoming: nothing of its own.
  bundle("us-wy", "Wyoming SNAP", counts(10, 1, 0, 100, 20)),
];
const history = (id: string, values: number[]): SnapshotPoint[] =>
  values.map((done, i) => ({ bundle_id: id, tier: "full", day: DAYS[i], done }));
const snapshots = [
  ...history("us-co/snap", [70, 70, 70, 70, 70]),
  ...history("us-vt/snap", [20, 30, 40, 50, 60]),
  ...history("us-tx/snap", [20, 20, 20, 20, 20]),
  ...history("us-az/snap", [22, 22, 22, 22, 22]),
  ...history("us-wy/snap", [20, 20, 20, 20, 20]),
];
const report: StateComparison = { generated_at: "2026-07-01T00:00:00Z", households: 200, households_matching: 150, report_url: "https://example.org/co" };
const comparisons = new Map([["us-co/snap", report]]);

describe("programStates", () => {
  const projection = programStates(bundles, snapshots, comparisons, "snap", NOW);
  const row = (id: string) => projection.rows.find((r) => r.id === id);

  it("counts each state's own layer: its bundle less the federal layer", () => {
    expect(row("us-vt/snap")).toMatchObject({
      label: "Vermont",
      documents: 4,
      held: 4,
      whole: 1,
      provisions: 200,
      landed: 40,
      refused: 10,
      notTried: 145,
      other: 5,
      pace: 10,
      comparison: null,
      finished: false,
    });
  });

  it("finishes a state only when every document is whole and it has a comparison", () => {
    expect(row("us-co/snap")).toMatchObject({ documents: 2, whole: 2, finished: true, comparison: report });
    // The same documents without a comparison: open.
    const none = programStates(bundles, snapshots, new Map(), "snap", NOW);
    expect(none.rows.find((r) => r.id === "us-co/snap")?.finished).toBe(false);
    // A state with no documents is never finished.
    expect(row("us-wy/snap")).toMatchObject({ documents: 0, finished: false });
  });

  it("says which documents the corpus does not hold", () => {
    expect(row("us-tx/snap")).toMatchObject({ documents: 3, held: 0, provisions: 0 });
  });

  it("puts finished states first, then the states furthest along, then by name", () => {
    expect(projection.rows.map((r) => r.jurisdiction)).toEqual(["us-co", "us-az", "us-vt", "us-tx", "us-wy"]);
  });

  it("projects states per week from the landed pace and an open state's mean provisions left", () => {
    // Vermont only: 160 provisions left, 10 a week. Arizona and Texas lack documents, so no pace finishes them;
    // Wyoming lists none.
    expect(row("us-az/snap")).toMatchObject({ documents: 5, held: 1, provisions: 10, landed: 2 });
    expect(projection).toMatchObject({ finished: 1, open: 1, left: 160, noText: 2, pace: 10 });
    expect(projection.statesPerWeek).toBeCloseTo(10 / 160);
  });

  it("has no pace when the snapshots are stale", () => {
    const stale = programStates(bundles, snapshots, comparisons, "snap", NOW + 10 * 86_400_000);
    expect(stale).toMatchObject({ pace: null, statesPerWeek: null });
    expect(stale.rows.every((r) => r.pace == null)).toBe(true);
  });
});

describe("neededPace", () => {
  it("divides what is left by the weeks to the target", () => {
    expect(neededPace({ open: 8, left: 1600 }, NOW + 16 * WEEK_MS, NOW)).toEqual({ weeks: 16, provisions: 100, states: 0.5 });
  });

  it("is null for a date not after now", () => {
    expect(neededPace({ open: 8, left: 1600 }, NOW, NOW)).toBeNull();
  });
});

describe("parseTarget", () => {
  it("reads a date from the address, and nothing else", () => {
    expect(parseTarget("2027-06-30")).toBe(Date.parse("2027-06-30T23:59:59Z"));
    expect(parseTarget("June 30")).toBeNull();
    expect(parseTarget("2027-13-45")).toBeNull();
    expect(parseTarget("2027-02-30")).toBeNull();
    expect(parseTarget(null)).toBeNull();
  });
});

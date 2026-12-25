import { describe, expect, it } from "vitest";
import type { TierCounts } from "./program-bundles";
import {
  boundaryDays,
  notInCorpus,
  tierProjections,
  type LatestRun,
  type ProjectionBundle,
  type SnapshotPoint,
} from "./tier-projections";

const WEEK_MS = 7 * 86_400_000;
const NOW = Date.parse("2026-12-16T15:00:00Z");
const DAYS = ["2026-11-18", "2026-11-25", "2026-12-02", "2026-12-09", "2026-12-16"];

/** A tier's counts: `encoded` done, `missing` not in the corpus, the rest not started. */
const counts = (encoded: number, provisions: number, missing = 0): TierCounts => ({
  documents: 1,
  excluded: 0,
  byStatus: { complete: 0, unvalidated: 0, partly: 1, not_started: 0, not_in_corpus: 0 },
  provisions,
  byProvisionState: {
    encoded,
    unvalidated: 0,
    partly: 0,
    deferred: 0,
    in_progress: 0,
    failed: 0,
    not_started: provisions - encoded - missing,
  },
  units: 0,
  byUnitState: { encoded: 0, unvalidated: 0, partly: 0, deferred: 0, in_progress: 0, failed: 0, not_encoded: 0, not_in_corpus: 0 },
});

const bundle = (jurisdiction: string, program: string, tier1: TierCounts, tier2: TierCounts = tier1): ProjectionBundle => ({
  id: `${jurisdiction}/${program}`,
  title: jurisdiction === "us" ? `${program.toUpperCase()}: federal law` : `${jurisdiction} ${program}`,
  program,
  jurisdiction,
  counts: { screener: tier1, full: tier2 },
});

/** A state bundle's done count on each of DAYS, in both tiers. */
const history = (id: string, values: number[]): SnapshotPoint[] =>
  (["screener", "full"] as const).flatMap((tier) => values.map((done, i) => ({ bundle_id: id, tier, day: DAYS[i], done })));

// SNAP: the federal layer went 40 → 60, Arizona's own layer 0 → 20, Wyoming has nothing of its own.
const snap = [
  bundle("us", "snap", counts(60, 200, 4)),
  bundle("us-az", "snap", counts(80, 300, 10)),
  bundle("us-wy", "snap", counts(60, 250, 4)),
];
const snapHistory = [
  ...history("us-az/snap", [40, 44, 56, 70, 80]),
  ...history("us-wy/snap", [40, 44, 50, 60, 60]),
];

describe("boundaryDays", () => {
  it("takes the newest day and the newest day at or before each week back", () => {
    expect(boundaryDays(["2026-12-16", "2026-12-15", "2026-12-08", "2026-12-01", "2026-11-25", "2026-11-18"])).toEqual([
      "2026-12-16",
      "2026-12-08",
      "2026-12-01",
      "2026-11-25",
      "2026-11-18",
    ]);
  });

  it("stops where the history ends", () => {
    expect(boundaryDays(["2026-12-16", "2026-12-10", "2026-12-09"])).toEqual(["2026-12-16", "2026-12-09"]);
    expect(boundaryDays([])).toEqual([]);
  });
});

describe("tierProjections", () => {
  it("counts a program as its federal layer once and each state's own layer once", () => {
    const [tier1] = tierProjections(snap, snapHistory, [], NOW);
    const row = tier1.programs[0];
    // 200 federal + 100 Arizona + 50 Wyoming; 60 federal + 20 Arizona done; 4 federal + 6 Arizona not in the corpus.
    expect(row).toMatchObject({ key: "snap", label: "SNAP", total: 350, done: 80, blocked: 10, runnable: 260 });
  });

  it("splits each week's landings into the federal layer's and each state's own", () => {
    const [tier1] = tierProjections(snap, snapHistory, [], NOW);
    // Federal: 4, 6, 10, 0. Arizona's own: 0, 6, 4, 10.
    expect(tier1.programs[0].weeks).toEqual([4, 12, 14, 10]);
    expect(tier1.programs[0].pace).toBe(10);
    expect(tier1.programs[0].recentPace).toBe(12);
  });

  it("projects the runnable provisions at both paces, never the blocked ones", () => {
    const [tier1] = tierProjections(snap, snapHistory, [], NOW);
    const { finish, status } = tier1.programs[0];
    expect(status).toBe("projected");
    // 260 runnable at 12 a week, and at 10 a week.
    expect(finish?.from).toBeCloseTo(NOW + (260 / 12) * WEEK_MS, -3);
    expect(finish?.to).toBeCloseTo(NOW + (260 / 10) * WEEK_MS, -3);
    expect(finish?.open).toBe(false);
  });

  it("ignores a layer's fall: a recount is not work undone", () => {
    const recount = [...history("us-az/snap", [90, 44, 56, 70, 80]), ...history("us-wy/snap", [90, 44, 50, 60, 60])];
    const [tier1] = tierProjections(snap, recount, [], NOW);
    expect(tier1.programs[0].weeks).toEqual([0, 12, 14, 10]);
  });

  it("gives no date when nothing landed in the window", () => {
    const flat = [...history("us-az/snap", [80, 80, 80, 80, 80]), ...history("us-wy/snap", [60, 60, 60, 60, 60])];
    const [tier1] = tierProjections(snap, flat, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ pace: 0, status: "no_pace", finish: null, active: false });
  });

  it("leaves the finish open when only the longer window has landings", () => {
    const early = [...history("us-az/snap", [40, 80, 80, 80, 80]), ...history("us-wy/snap", [40, 60, 60, 60, 60])];
    const [tier1] = tierProjections(snap, early, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ pace: 10, recentPace: 0, status: "projected" });
    expect(tier1.programs[0].finish?.open).toBe(true);
  });

  it("never dates a row whose remaining provisions are all outside the corpus", () => {
    const ui = [bundle("us", "ui", counts(0, 10, 10)), bundle("us-ny", "ui", counts(0, 14, 14))];
    const uiHistory = history("us-ny/ui", [0, 0, 0, 0, 0]);
    const [tier1] = tierProjections(ui, uiHistory, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ runnable: 0, blocked: 14, status: "blocked", finish: null });
    expect(tier1.all).toMatchObject({ status: "blocked", finish: null });
  });

  it("says done when nothing is left", () => {
    const wic = [bundle("us", "wic", counts(10, 10)), bundle("us-ny", "wic", counts(10, 10))];
    const [tier1] = tierProjections(wic, history("us-ny/wic", [10, 10, 10, 10, 10]), [], NOW);
    expect(tier1.programs[0]).toMatchObject({ status: "done", finish: null, runnable: 0 });
  });

  it("has no pace when every state has landed something of its own: the federal history is unknown", () => {
    const all = [bundle("us", "snap", counts(60, 200)), bundle("us-az", "snap", counts(80, 300)), bundle("us-wy", "snap", counts(61, 250))];
    const [tier1] = tierProjections(all, snapHistory, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ weeks: null, pace: null, status: "no_pace", finish: null });
    // A tier's pace over some programs only would understate it.
    expect(tier1.all.pace).toBeNull();
  });

  it("has no pace when the state that proves the federal history lacks a day", () => {
    const gap = snapHistory.filter((s) => !(s.bundle_id === "us-wy/snap" && s.day === "2026-12-02"));
    const [tier1] = tierProjections(snap, gap, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ weeks: null, pace: null, status: "no_pace" });
  });

  it("has no pace, and is not active, when the newest snapshot is stale", () => {
    const [tier1] = tierProjections(snap, snapHistory, [], NOW + 10 * 86_400_000);
    expect(tier1.programs[0]).toMatchObject({ weeks: null, pace: null, status: "no_pace", finish: null, active: false });
  });

  it("dates the runnable provisions of a partly blocked row, and keeps the blocked count beside it", () => {
    const partly = [bundle("us", "snap", counts(60, 200, 100)), bundle("us-az", "snap", counts(80, 300, 100)), bundle("us-wy", "snap", counts(60, 250, 100))];
    const [tier1] = tierProjections(partly, snapHistory, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ blocked: 100, runnable: 170, status: "projected" });
    expect(tier1.programs[0].finish?.to).toBeCloseTo(NOW + (170 / 10) * WEEK_MS, -3);
  });

  it("has no pace with one snapshot day only", () => {
    const one = snapHistory.filter((s) => s.day === "2026-12-16");
    const [tier1] = tierProjections(snap, one, [], NOW);
    expect(tier1.programs[0]).toMatchObject({ weeks: null, pace: null, status: "no_pace" });
  });

  it("measures the pace over the days the snapshots span", () => {
    // Two snapshot days, 14 days apart: one "week" of 20 landings is 10 a week.
    const sparse = snapHistory.filter((s) => s.day === "2026-12-16" || s.day === "2026-12-02");
    const [tier1] = tierProjections(snap, sparse, [], NOW);
    expect(tier1.programs[0].weeks).toEqual([24]);
    expect(tier1.programs[0].pace).toBe(12);
  });

  it("adds the programs up for the tier's row and sorts them by pace", () => {
    const tanf = [bundle("us", "tanf", counts(5, 100)), bundle("us-az", "tanf", counts(5, 150))];
    const runs: LatestRun[] = [
      { bundle_id: "us-az/snap", tier: "screener", latest_run_at: "2026-12-15T22:17:01Z" },
      { bundle_id: "us/snap", tier: "screener", latest_run_at: "2026-12-01T00:00:00Z" },
      { bundle_id: "us/tanf", tier: "screener", latest_run_at: "2026-10-01T00:00:00Z" },
    ];
    const [tier1, tier2] = tierProjections([...tanf, ...snap], [...snapHistory, ...history("us-az/tanf", [5, 5, 5, 5, 5])], runs, NOW);
    expect(tier1.index).toBe(1);
    expect(tier2).toMatchObject({ tier: "full", index: 2 });
    expect(tier1.programs.map((r) => r.key)).toEqual(["snap", "tanf"]);
    expect(tier1.all).toMatchObject({ key: "all", total: 500, done: 85, runnable: 405, blocked: 10, weeks: [4, 12, 14, 10], pace: 10 });
    // The newest run of any document in the row; a run in the last 7 days is "working on it".
    expect(tier1.programs[0]).toMatchObject({ lastRunAt: "2026-12-15T22:17:01Z", active: true });
    expect(tier1.programs[1]).toMatchObject({ lastRunAt: "2026-10-01T00:00:00Z", active: false });
    expect(tier1.all).toMatchObject({ lastRunAt: "2026-12-15T22:17:01Z", active: true });
    // No Tier 2 run was given.
    expect(tier2.all.lastRunAt).toBeNull();
  });
});

describe("notInCorpus", () => {
  it("is the total less every provision in a state", () => {
    expect(notInCorpus(counts(3, 20, 5))).toBe(5);
    expect(notInCorpus(undefined)).toBe(0);
  });
});

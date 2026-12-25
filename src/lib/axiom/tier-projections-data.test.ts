import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabaseRestConfig, readSupabaseRows } from "@/lib/corpus-status";
import type { TierCounts } from "./program-bundles";
import { getTierProjections } from "./tier-projections-data";
import type { ProjectionBundle } from "./tier-projections";

vi.mock("@/lib/corpus-status", () => ({ getSupabaseRestConfig: vi.fn(), readSupabaseRows: vi.fn() }));

const NOW = Date.parse("2026-12-16T15:00:00Z");
const CONFIG = { url: "https://db.example", anonKey: "anon" };

const counts = (encoded: number, provisions: number): TierCounts => ({
  documents: 1,
  excluded: 0,
  byStatus: { complete: 0, unvalidated: 0, partly: 1, not_started: 0, not_in_corpus: 0 },
  provisions,
  byProvisionState: { encoded, unvalidated: 0, partly: 0, deferred: 0, in_progress: 0, failed: 0, not_started: provisions - encoded },
  units: 0,
  byUnitState: { encoded: 0, unvalidated: 0, partly: 0, deferred: 0, in_progress: 0, failed: 0, not_encoded: 0, not_in_corpus: 0 },
});

const bundles: ProjectionBundle[] = [
  { id: "us/snap", title: "SNAP: federal law", program: "snap", jurisdiction: "us", counts: { screener: counts(60, 200), full: counts(60, 200) } },
  { id: "us-az/snap", title: "Arizona SNAP", program: "snap", jurisdiction: "us-az", counts: { screener: counts(60, 300), full: counts(60, 300) } },
];

/** Answers each table as the database would: the days, each day's rows, the newest runs. */
function answer(done: Record<string, number>) {
  vi.mocked(readSupabaseRows).mockImplementation(async (_config, _schema, table, query) => {
    if (table === "program_bundle_documents") {
      return [{ bundle_id: "us/snap", tier: "screener", latest_run_at: "2026-12-15T22:17:01Z" }] as never;
    }
    if (table === "program_bundles") {
      return [{ id: "us-az/snap", generated_at: "2026-07-01T00:00:00Z", households: 100, households_matching: 90, report_url: "https://example.org/r" }] as never;
    }
    if (query.select === "day") return Object.keys(done).map((day) => ({ day })) as never;
    const day = query.day.replace("eq.", "");
    return (["screener", "full"] as const).map((tier) => ({
      bundle_id: "us-az/snap",
      tier,
      day,
      encoded: done[day],
      unvalidated: 0,
    })) as never;
  });
}

afterEach(() => {
  vi.mocked(readSupabaseRows).mockReset();
  vi.mocked(getSupabaseRestConfig).mockReset();
});

describe("getTierProjections", () => {
  it("reads the weekly snapshot days and the newest runs, and projects from them", async () => {
    vi.mocked(getSupabaseRestConfig).mockReturnValue(CONFIG);
    answer({ "2026-12-16": 60, "2026-12-09": 50, "2026-12-02": 40, "2026-11-25": 30, "2026-11-18": 20, "2026-11-17": 0 });
    const { tiers, states, error } = await getTierProjections(bundles, NOW);
    expect(error).toBeNull();
    expect(states?.rows[0]).toMatchObject({ id: "us-az/snap", documents: 0, comparison: { households_matching: 90 } });
    expect(tiers[0].programs[0]).toMatchObject({ key: "snap", weeks: [10, 10, 10, 10], pace: 10, lastRunAt: "2026-12-15T22:17:01Z" });
    const calls = vi.mocked(readSupabaseRows).mock.calls;
    // Five days of snapshots, none between them; only the newest day's read is fresh.
    const dayReads = calls.filter(([, , table, query]) => table === "program_bundle_snapshots" && query.day);
    expect(dayReads.map(([, , , query]) => query.day)).toEqual([
      "eq.2026-12-16",
      "eq.2026-12-09",
      "eq.2026-12-02",
      "eq.2026-11-25",
      "eq.2026-11-18",
    ]);
    expect(dayReads.map(([, , , , options]) => options?.fresh)).toEqual([true, false, false, false, false]);
  });

  it("is empty with no database, and with no state bundle", async () => {
    vi.mocked(getSupabaseRestConfig).mockReturnValue(null);
    expect(await getTierProjections(bundles, NOW)).toEqual({ tiers: [], states: null, error: null });
    vi.mocked(getSupabaseRestConfig).mockReturnValue(CONFIG);
    expect(await getTierProjections(bundles.slice(0, 1), NOW)).toEqual({ tiers: [], states: null, error: null });
    expect(readSupabaseRows).not.toHaveBeenCalled();
  });

  it("returns a read's error, and none for a table that is not there", async () => {
    vi.mocked(getSupabaseRestConfig).mockReturnValue(CONFIG);
    vi.mocked(readSupabaseRows).mockRejectedValue(new Error("live database not reachable: Supabase returned 522"));
    expect(await getTierProjections(bundles, NOW)).toEqual({ tiers: [], states: null, error: "live database not reachable: Supabase returned 522" });
    vi.mocked(readSupabaseRows).mockRejectedValue(new Error("Supabase returned 404 for encodings.program_bundle_snapshots"));
    expect(await getTierProjections(bundles, NOW)).toEqual({ tiers: [], states: null, error: null });
  });

  it("leaves out a newest day the collector wrote only in part", async () => {
    vi.mocked(getSupabaseRestConfig).mockReturnValue(CONFIG);
    vi.mocked(readSupabaseRows).mockImplementation(async (_config, _schema, table, query) => {
      if (table !== "program_bundle_snapshots") return [] as never;
      if (query.select === "day") return ["2026-12-16", "2026-12-15", "2026-12-08"].map((day) => ({ day })) as never;
      const day = query.day.replace("eq.", "");
      const rows = (["screener", "full"] as const).map((tier) => ({ bundle_id: "us-az/snap", tier, day, encoded: day === "2026-12-08" ? 50 : 60, unvalidated: 0 }));
      return (day === "2026-12-16" ? rows.slice(0, 1) : rows) as never;
    });
    const { tiers } = await getTierProjections(bundles, NOW);
    expect(tiers[0].programs[0]).toMatchObject({ weeks: [10], pace: 10 });
  });

  it("reads a second page when a day fills the first", async () => {
    vi.mocked(getSupabaseRestConfig).mockReturnValue(CONFIG);
    vi.mocked(readSupabaseRows).mockImplementation(async (_config, _schema, table, query) => {
      if (table !== "program_bundle_snapshots") return [] as never;
      if (query.select === "day") return [{ day: "2026-12-16" }] as never;
      const row = { bundle_id: "us-az/snap", tier: "full", day: "2026-12-16", encoded: null, unvalidated: null };
      return (query.offset === "0" ? Array.from({ length: 1000 }, () => row) : [row]) as never;
    });
    await getTierProjections(bundles, NOW);
    const offsets = vi.mocked(readSupabaseRows).mock.calls.filter(([, , , query]) => query.day).map(([, , , query]) => query.offset);
    expect(offsets).toEqual(["0", "1000"]);
  });
});

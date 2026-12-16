/**
 * Tier projections: for each delivery tier, and each program in it, how many
 * provisions landed per week, whether the line works on it now, how many are
 * left (runnable, or blocked because the corpus does not hold them), and when
 * the runnable ones finish at the trailing landed pace.
 *
 * Everything comes from what the bundle collector stores: each bundle's
 * current counts (encodings.program_bundles), each state bundle's counts by
 * day (encodings.program_bundle_snapshots) and each document's newest
 * targeted run (encodings.program_bundle_documents).
 *
 * Landed means done as the Program coverage tab counts it: a rule merged on a
 * RuleSpec repo's main cites the provision (encoded, or unvalidated when it
 * merged under a validation waiver). Runs and open PRs give no credit.
 *
 * A program's count is its federal layer once and each state's own layer
 * once. Snapshots hold state bundles only (a state's layer and the federal
 * layer together), so the federal layer's history is the smallest state
 * bundle's: exact while at least one state has landed nothing of its own,
 * which the current counts prove or disprove (`federalKnown`). Without that
 * proof the program has no pace, and no projection.
 *
 * A week's landed count adds each layer's rise and ignores a layer's fall: a
 * fall is a recount (a bundle file or the measure changed), not work undone.
 */
import type { BundleTierId, TierCounts } from "./program-bundles";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** How many trailing weeks the pace looks at, and the shorter window beside it. */
export const PACE_WEEKS = 4;
export const RECENT_WEEKS = 2;
/** A run or a landing this recent means the line works on the row now. */
export const ACTIVE_DAYS = 7;

/** One bundle's current counts. */
export interface ProjectionBundle {
  id: string;
  title: string;
  program: string;
  jurisdiction: string;
  counts: Partial<Record<BundleTierId, TierCounts>>;
}

/** One state bundle's done provisions in a tier on one day. */
export interface SnapshotPoint {
  bundle_id: string;
  tier: BundleTierId;
  day: string;
  done: number;
}

/** The newest targeted run of any document a bundle holds in a tier. */
export interface LatestRun {
  bundle_id: string;
  tier: BundleTierId;
  latest_run_at: string;
}

export type ProjectionStatus = "done" | "blocked" | "no_pace" | "projected";

export interface ProjectionRow {
  /** The program, or "all" for the tier's own row. */
  key: string;
  label: string;
  total: number;
  done: number;
  /** Not landed, and the corpus holds it: an encode can run on it now. */
  runnable: number;
  /** Not landed, and the corpus does not hold it: no encode can run on it. */
  blocked: number;
  /** Landed in each trailing week, oldest first; null when the history does not say. */
  weeks: number[] | null;
  /** Landed per week over the trailing PACE_WEEKS and RECENT_WEEKS; null without history. */
  pace: number | null;
  recentPace: number | null;
  /** The newest targeted run of a document in the row. */
  lastRunAt: string | null;
  /** The end of the newest week in which something landed (a snapshot day). */
  lastLandedBy: string | null;
  active: boolean;
  status: ProjectionStatus;
  /** When the runnable provisions finish: the sooner and the later of the two paces. `open` when one pace is zero. */
  finish: { from: number; to: number; open: boolean } | null;
}

export interface TierProjection {
  tier: BundleTierId;
  /** 1 for the screener tier, 2 for the full bundle. */
  index: number;
  all: ProjectionRow;
  programs: ProjectionRow[];
}

export const done = (counts: TierCounts | undefined): number =>
  counts ? counts.byProvisionState.encoded + counts.byProvisionState.unvalidated : 0;

/** Provisions the tier counts that the corpus does not hold: the total less every provision in a state. */
export const notInCorpus = (counts: TierCounts | undefined): number =>
  counts ? Math.max(0, counts.provisions - Object.values(counts.byProvisionState).reduce((sum, n) => sum + n, 0)) : 0;

/**
 * The snapshot days that bound the trailing weeks, newest first: the newest
 * day, then for each week back the newest day at or before it. Fewer when the
 * history is shorter.
 */
export function boundaryDays(available: string[], weeks = PACE_WEEKS): string[] {
  const days = [...new Set(available)].sort().reverse();
  if (!days.length) return [];
  const newest = Date.parse(`${days[0]}T00:00:00Z`);
  const out = [days[0]];
  for (let k = 1; k <= weeks; k++) {
    const target = new Date(newest - k * WEEK_MS).toISOString().slice(0, 10);
    const day = days.find((d) => d <= target);
    if (!day || day === out[out.length - 1]) break;
    out.push(day);
  }
  return out;
}

interface Tally {
  total: number;
  done: number;
  blocked: number;
  weeks: number[] | null;
  lastRunAt: string | null;
}

function finishOf(tally: Tally, label: string, key: string, days: string[], now: number): ProjectionRow {
  const left = Math.max(0, tally.total - tally.done);
  const blocked = Math.min(left, tally.blocked);
  const runnable = left - blocked;
  const weeks = tally.weeks;
  // The pace is per 7 days of the days the snapshots span, not per snapshot pair.
  const perWeek = (count: number): number | null => {
    if (!weeks || !weeks.length) return null;
    const used = weeks.slice(-count);
    const from = days[used.length];
    const span = (Date.parse(`${days[0]}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / WEEK_MS;
    return span > 0 ? used.reduce((sum, n) => sum + n, 0) / span : null;
  };
  const pace = perWeek(PACE_WEEKS);
  const recentPace = perWeek(RECENT_WEEKS);
  // The newest week with a landing ends at a snapshot day: weeks run oldest first, days newest first.
  let lastLandedBy: string | null = null;
  if (weeks) {
    for (let i = weeks.length - 1; i >= 0; i--) {
      if (weeks[i] > 0) {
        lastLandedBy = days[weeks.length - 1 - i];
        break;
      }
    }
  }
  const recent = (iso: string | null) => !!iso && now - Date.parse(iso) <= ACTIVE_DAYS * DAY_MS;
  const active = recent(tally.lastRunAt) || (!!weeks && weeks.length > 0 && weeks[weeks.length - 1] > 0);
  let status: ProjectionStatus;
  let finish: ProjectionRow["finish"] = null;
  if (left === 0) status = "done";
  else if (runnable === 0) status = "blocked";
  else if (!pace) status = "no_pace";
  else {
    status = "projected";
    const at = (p: number) => now + (runnable / p) * WEEK_MS;
    const dates = [at(pace), ...(recentPace ? [at(recentPace)] : [])];
    finish = { from: Math.min(...dates), to: Math.max(...dates), open: !recentPace };
  }
  return {
    key,
    label,
    total: tally.total,
    done: tally.done,
    runnable,
    blocked,
    weeks,
    pace,
    recentPace,
    lastRunAt: tally.lastRunAt,
    lastLandedBy,
    active,
    status,
    finish,
  };
}

const newer = (a: string | null, b: string | null) => (a && (!b || a > b) ? a : b);

/** Each tier's projection: its own row (every program added up) and one row per program. */
export function tierProjections(
  bundles: ProjectionBundle[],
  snapshots: SnapshotPoint[],
  runs: LatestRun[],
  now: number
): TierProjection[] {
  const byId = new Map(bundles.map((b) => [b.id, b]));
  const programs = [...new Set(bundles.map((b) => b.program))];
  const title = (p: string) => byId.get(`us/${p}`)?.title.replace(/: federal law$/, "") ?? p.toUpperCase();
  const days = boundaryDays(snapshots.map((s) => s.day));
  const point = new Map(snapshots.map((s) => [`${s.bundle_id}|${s.tier}|${s.day}`, s.done]));
  const lastRun = new Map<string, string>();
  for (const run of runs) {
    const key = `${run.bundle_id.slice(run.bundle_id.lastIndexOf("/") + 1)}|${run.tier}`;
    lastRun.set(key, newer(run.latest_run_at, lastRun.get(key) ?? null) as string);
  }

  return (["screener", "full"] as BundleTierId[]).map((tier, i) => {
    const rows = programs.map((program) => {
      const federal = byId.get(`us/${program}`)?.counts[tier];
      const states = bundles.filter((b) => b.program === program && b.jurisdiction !== "us" && b.counts[tier]);
      // A state's own layer: its bundle less the federal layer (never below zero while the collector writes).
      const own = (state: number, fed: number) => Math.max(0, state - fed);
      const tally: Tally = {
        total: federal?.provisions ?? 0,
        done: done(federal),
        blocked: notInCorpus(federal),
        weeks: null,
        lastRunAt: lastRun.get(`${program}|${tier}`) ?? null,
      };
      for (const state of states) {
        const counts = state.counts[tier];
        tally.total += own(counts?.provisions ?? 0, federal?.provisions ?? 0);
        tally.done += own(done(counts), done(federal));
        tally.blocked += own(notInCorpus(counts), notInCorpus(federal));
      }
      // The federal layer's history is the smallest state bundle's, once the current counts prove a state with nothing of its own.
      const federalKnown = states.length > 0 && Math.min(...states.map((s) => done(s.counts[tier]))) === done(federal);
      if (federalKnown && days.length > 1) {
        const series = states
          .map((s) => days.map((day) => point.get(`${s.id}|${tier}|${day}`)))
          .filter((values): values is number[] => values.every((v) => v != null));
        if (series.length) {
          const fed = days.map((_, d) => Math.min(...series.map((values) => values[d])));
          // days run newest first: week k is from days[k + 1] to days[k]; stored oldest first.
          tally.weeks = days
            .slice(1)
            .map((_, k) => {
              let landed = Math.max(0, fed[k] - fed[k + 1]);
              for (const values of series) landed += Math.max(0, values[k] - fed[k] - (values[k + 1] - fed[k + 1]));
              return landed;
            })
            .reverse();
        }
      }
      return finishOf(tally, title(program), program, days, now);
    });
    const known = rows.filter((r) => r.weeks);
    const all: Tally = {
      total: rows.reduce((sum, r) => sum + r.total, 0),
      done: rows.reduce((sum, r) => sum + r.done, 0),
      blocked: rows.reduce((sum, r) => sum + r.blocked, 0),
      // Every program must have a history: a tier's pace over some programs only would understate it.
      weeks:
        rows.length && known.length === rows.length
          ? (known[0].weeks as number[]).map((_, w) => known.reduce((sum, r) => sum + (r.weeks as number[])[w], 0))
          : null,
      lastRunAt: rows.reduce<string | null>((latest, r) => newer(r.lastRunAt, latest), null),
    };
    return {
      tier,
      index: i + 1,
      all: finishOf(all, "All programs", "all", days, now),
      // The programs the line lands fastest first, then by name.
      programs: rows.sort((a, b) => (b.pace ?? 0) - (a.pace ?? 0) || a.label.localeCompare(b.label)),
    };
  });
}

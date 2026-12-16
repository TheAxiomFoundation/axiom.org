/**
 * One program by state: for each state's own documents (the full bundle's
 * state layer), what the corpus holds, what landed, what a run refused and
 * what no run tried, how many documents are whole, and the state's
 * comparison with the reference model. Then one projection: states finished
 * per week at the trailing landed pace, and the pace a target date needs.
 *
 * Everything comes from the bundle tables: a state's own layer is its
 * bundle's stored counts less the federal bundle's, its landings by week come
 * from the snapshots (tier-projections.ts), and the comparison is the
 * bundle's parity. A document is whole when the collector counts it complete
 * or unvalidated: every provision of it encoded. A state is finished when it
 * has documents, each is whole, and it has a comparison.
 */
import type { TierCounts } from "./program-bundles";
import type { ScreenerParity } from "./screener-parity";
import {
  freshDays,
  done,
  layerWeeks,
  pacePerWeek,
  PACE_WEEKS,
  type ProjectionBundle,
  type SnapshotPoint,
} from "./tier-projections";

const WEEK_MS = 7 * 86_400_000;

/** A state's comparison with the reference model, as its bundle stores it. */
export type StateComparison = Pick<ScreenerParity, "generated_at" | "households" | "households_matching" | "report_url">;

export interface StateRow {
  /** The bundle: us-vt/snap. */
  id: string;
  jurisdiction: string;
  label: string;
  /** The state's own in-scope documents, those the corpus holds, and those whole. */
  documents: number;
  held: number;
  whole: number;
  /** The provisions of the documents the corpus holds, by state. */
  provisions: number;
  landed: number;
  refused: number;
  notTried: number;
  /** Deferred by a module, partly encoded, or in a run now. */
  other: number;
  /** Landed per week over the trailing weeks; null without history. */
  pace: number | null;
  comparison: StateComparison | null;
  finished: boolean;
}

export interface StatesProjection {
  program: string;
  rows: StateRow[];
  finished: number;
  /** States not finished whose documents the corpus all holds, and their provisions not landed. */
  open: number;
  left: number;
  /** States with a document the corpus does not hold: they cannot finish at any pace. */
  noText: number;
  /** State-layer provisions landed per week, every state together; null without history. */
  pace: number | null;
  /** States finished per week at that pace: the pace over an open state's mean provisions left. */
  statesPerWeek: number | null;
}

const minus = (a: number | undefined, b: number | undefined) => Math.max(0, (a ?? 0) - (b ?? 0));

/** One program's states in the full bundle, each state's own layer only. */
export function programStates(
  bundles: ProjectionBundle[],
  snapshots: SnapshotPoint[],
  comparisons: Map<string, StateComparison>,
  program: string,
  now: number
): StatesProjection {
  const tier = "full" as const;
  const federal = bundles.find((b) => b.id === `us/${program}`)?.counts[tier];
  const states = bundles.filter((b) => b.program === program && b.jurisdiction !== "us" && b.counts[tier]);
  const days = freshDays(snapshots, now);
  const point = new Map(snapshots.map((s) => [`${s.bundle_id}|${s.tier}|${s.day}`, s.done]));
  const weeks = layerWeeks(states, federal, tier, days, point);
  const programTitle = bundles.find((b) => b.id === `us/${program}`)?.title.replace(/: federal law$/, "");

  const rows = states.map((bundle): StateRow => {
    const counts = bundle.counts[tier] as TierCounts;
    const status = (key: keyof TierCounts["byStatus"]) => minus(counts.byStatus[key], federal?.byStatus[key]);
    const state = (key: keyof TierCounts["byProvisionState"]) =>
      minus(counts.byProvisionState[key], federal?.byProvisionState[key]);
    const documents = minus(counts.documents, federal?.documents);
    const held = Math.max(0, documents - status("not_in_corpus"));
    const whole = status("complete") + status("unvalidated");
    const landed = minus(done(counts), done(federal));
    const refused = state("failed");
    const notTried = state("not_started");
    const other = state("deferred") + state("partly") + state("in_progress");
    const comparison = comparisons.get(bundle.id) ?? null;
    return {
      id: bundle.id,
      jurisdiction: bundle.jurisdiction,
      label:
        programTitle && bundle.title.endsWith(` ${programTitle}`)
          ? bundle.title.slice(0, -programTitle.length - 1)
          : bundle.title,
      documents,
      held,
      whole,
      provisions: landed + refused + notTried + other,
      landed,
      refused,
      notTried,
      other,
      pace: pacePerWeek(weeks?.own.get(bundle.id) ?? null, days, PACE_WEEKS),
      comparison,
      finished: documents > 0 && whole === documents && comparison != null,
    };
  });
  // Finished first, then the states furthest along, then by name.
  const share = (r: StateRow) => (r.provisions ? r.landed / r.provisions : 0);
  rows.sort((a, b) => Number(b.finished) - Number(a.finished) || share(b) - share(a) || a.label.localeCompare(b.label));

  // Only a state whose documents the corpus all holds can finish: the projection is over those.
  const open = rows.filter((r) => !r.finished && r.documents > 0 && r.held === r.documents);
  const left = open.reduce((sum, r) => sum + (r.provisions - r.landed), 0);
  const own = weeks ? [...weeks.own.values()] : [];
  const pace = weeks
    ? pacePerWeek(
        own[0].map((_, w) => own.reduce((sum, state) => sum + state[w], 0)),
        days,
        PACE_WEEKS
      )
    : null;
  return {
    program,
    rows,
    finished: rows.filter((r) => r.finished).length,
    open: open.length,
    left,
    noText: rows.filter((r) => r.held < r.documents).length,
    pace,
    statesPerWeek: pace != null && left > 0 ? pace / (left / open.length) : null,
  };
}

/** What a target date needs: provisions and states per week from now to the date. Null for a date not after now. */
export function neededPace(projection: Pick<StatesProjection, "open" | "left">, target: number, now: number) {
  const weeks = (target - now) / WEEK_MS;
  if (!(weeks > 0)) return null;
  return { weeks, provisions: projection.left / weeks, states: projection.open / weeks };
}

/** A target date from the address: YYYY-MM-DD, at the end of that day in UTC. */
export function parseTarget(value: string | null | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const at = Date.parse(`${value}T23:59:59Z`);
  // A day the month does not have (02-30) parses as a later day: not the date asked for.
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value) ? at : null;
}

import { getSupabaseRestConfig, readSupabaseRows } from "@/lib/corpus-status";
import type { BundleTierId } from "./program-bundles";
import { programStates, type StateComparison, type StatesProjection } from "./program-states";
import {
  boundaryDays,
  tierProjections,
  type LatestRun,
  type ProjectionBundle,
  type SnapshotPoint,
  type TierProjection,
} from "./tier-projections";

const PAGE_SIZE = 1000;
/** Pages read per snapshot day (676 bundles in two tiers fit in two) and for the newest runs. */
const MAX_PAGES = 4;
/** How many days of one bundle's snapshots name the days there are: the pace window and some days more. */
const DAYS_BACK = 45;

interface SnapshotRead {
  bundle_id: string;
  tier: BundleTierId;
  day: string;
  encoded: number | null;
  unvalidated: number | null;
}

/** The program the by-state table shows. */
export const STATES_PROGRAM = "snap";

export interface TierProjectionData {
  tiers: TierProjection[];
  /** One program by state; null when there is nothing to project. */
  states: StatesProjection | null;
  error: string | null;
}

const NONE: TierProjectionData = { tiers: [], states: null, error: null };

/**
 * Each tier's projection and one program by state, from the bundle tables. The bundles are the ones
 * the Program coverage tab already read. Snapshots of past days do not
 * change, so those reads may come from the Data Cache; the newest day's, the
 * runs' and the comparisons' are fresh. A newest day the collector wrote only
 * in part (fewer rows than state bundles in two tiers) is left out. Empty when the tables are not there.
 */
export async function getTierProjections(bundles: ProjectionBundle[], now = Date.now()): Promise<TierProjectionData> {
  const config = getSupabaseRestConfig();
  const anyState = bundles.find((b) => b.jurisdiction !== "us");
  if (!config || !anyState) return NONE;
  try {
    // One bundle's days stand for every bundle's: the collector writes them all in one pass.
    const dayRows = await readSupabaseRows<{ day: string }>(
      config,
      "encodings",
      "program_bundle_snapshots",
      { select: "day", bundle_id: `eq.${anyState.id}`, tier: "eq.full", order: "day.desc", limit: String(DAYS_BACK) },
      { fresh: true }
    );
    const paged = async <T>(table: string, query: Record<string, string>, fresh: boolean): Promise<T[]> => {
      const out: T[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const rows = await readSupabaseRows<T>(
          config,
          "encodings",
          table,
          { ...query, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) },
          { fresh }
        );
        out.push(...rows);
        if (rows.length < PAGE_SIZE) break;
      }
      return out;
    };
    const snapshotQuery = (day: string) => ({
      select:
        "bundle_id,tier,day,encoded:counts->byProvisionState->encoded,unvalidated:counts->byProvisionState->unvalidated",
      day: `eq.${day}`,
      order: "bundle_id.asc,tier.asc",
    });
    let available = dayRows.map((r) => r.day);
    if (!available.length) return NONE;
    let newest = await paged<SnapshotRead>("program_bundle_snapshots", snapshotQuery(available[0]), true);
    const expected = bundles.filter((b) => b.jurisdiction !== "us").length * 2;
    if (newest.length < expected && available.length > 1) {
      available = available.slice(1);
      newest = await paged<SnapshotRead>("program_bundle_snapshots", snapshotQuery(available[0]), true);
    }
    const days = boundaryDays(available);
    const [earlier, runs, parities] = await Promise.all([
      Promise.all(days.slice(1).map((day) => paged<SnapshotRead>("program_bundle_snapshots", snapshotQuery(day), false))),
      paged<LatestRun>(
        "program_bundle_documents",
        {
          select: "bundle_id,tier,latest_run_at",
          scope: "eq.in",
          latest_run_at: "not.is.null",
          order: "latest_run_at.desc,bundle_id.asc,tier.asc,key.asc",
        },
        true
      ),
      // The comparisons are one column of the by-state table: without them the rest still shows.
      readSupabaseRows<StateComparison & { id: string }>(
        config,
        "encodings",
        "program_bundles",
        {
          select:
            "id,generated_at:parity->>generated_at,households:parity->households,households_matching:parity->households_matching,report_url:parity->>report_url",
          program: `eq.${STATES_PROGRAM}`,
          parity: "not.is.null",
          limit: "100",
        },
        { fresh: true }
      ).catch(() => []),
    ]);
    const snapshotDays = [newest, ...earlier];
    const snapshots: SnapshotPoint[] = snapshotDays.flat().map((r) => ({
      bundle_id: r.bundle_id,
      tier: r.tier,
      day: r.day,
      done: (r.encoded ?? 0) + (r.unvalidated ?? 0),
    }));
    const comparisons = new Map(parities.map(({ id, ...comparison }): [string, StateComparison] => [id, comparison]));
    const states = bundles.some((b) => b.id === `us/${STATES_PROGRAM}`)
      ? programStates(bundles, snapshots, comparisons, STATES_PROGRAM, now)
      : null;
    return { tiers: tierProjections(bundles, snapshots, runs, now), states, error: null };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    // PostgREST answers 404 for a table it does not know: no projections yet.
    return { ...NONE, error: /returned 404/.test(text) ? null : text };
  }
}

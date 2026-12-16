import { getSupabaseRestConfig, readSupabaseRows } from "@/lib/corpus-status";
import type { BundleTierId } from "./program-bundles";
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

export interface TierProjectionData {
  tiers: TierProjection[];
  error: string | null;
}

/**
 * Each tier's projection, from the bundle tables. The bundles are the ones
 * the Program coverage tab already read. Snapshots of past days do not
 * change, so those reads stay in the Data Cache; the newest day's and the
 * runs' are fresh. Empty when the tables are not there.
 */
export async function getTierProjections(bundles: ProjectionBundle[], now = Date.now()): Promise<TierProjectionData> {
  const config = getSupabaseRestConfig();
  const anyState = bundles.find((b) => b.jurisdiction !== "us");
  if (!config || !anyState) return { tiers: [], error: null };
  try {
    // One bundle's days stand for every bundle's: the collector writes them all in one pass.
    const dayRows = await readSupabaseRows<{ day: string }>(
      config,
      "encodings",
      "program_bundle_snapshots",
      { select: "day", bundle_id: `eq.${anyState.id}`, tier: "eq.full", order: "day.desc", limit: String(DAYS_BACK) },
      { fresh: true }
    );
    const days = boundaryDays(dayRows.map((r) => r.day));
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
    const [snapshotDays, runs] = await Promise.all([
      Promise.all(
        days.map((day, i) =>
          paged<SnapshotRead>(
            "program_bundle_snapshots",
            {
              select:
                "bundle_id,tier,day,encoded:counts->byProvisionState->encoded,unvalidated:counts->byProvisionState->unvalidated",
              day: `eq.${day}`,
              order: "bundle_id.asc,tier.asc",
            },
            i === 0
          )
        )
      ),
      paged<LatestRun>(
        "program_bundle_documents",
        {
          select: "bundle_id,tier,latest_run_at",
          scope: "eq.in",
          latest_run_at: "not.is.null",
          order: "latest_run_at.desc",
        },
        true
      ),
    ]);
    const snapshots: SnapshotPoint[] = snapshotDays.flat().map((r) => ({
      bundle_id: r.bundle_id,
      tier: r.tier,
      day: r.day,
      done: (r.encoded ?? 0) + (r.unvalidated ?? 0),
    }));
    return { tiers: tierProjections(bundles, snapshots, runs, now), error: null };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    // PostgREST answers 404 for a table it does not know: no projections yet.
    return { tiers: [], error: /returned 404/.test(text) ? null : text };
  }
}

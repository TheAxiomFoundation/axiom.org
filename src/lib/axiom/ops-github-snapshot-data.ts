/**
 * Reads the GitHub snapshot rows (ops-github-snapshot.ts) for the /ops
 * loaders. One Supabase read per data set; no GitHub call on any path.
 *
 * A row that cannot be read (the table is not there yet, the database does
 * not answer) gives the last good copy this server instance holds, with its
 * time; with none, the loader shows the GitHub parts as not read. There is
 * no fallback to GitHub. That empty answer is cached like a full one by the
 * loaders' Data Cache entries (5 or 15 minutes), so after a short database
 * outage on a fresh instance the GitHub parts can stay empty that long.
 */

import { getSupabaseRestConfig, readSupabaseRows } from "@/lib/corpus-status";
import {
  OPS_GITHUB_SNAPSHOT_ENV,
  OPS_GITHUB_SNAPSHOT_TABLE,
  snapshotFromRow,
  snapshotTime,
  type OpsGithubDataset,
  type OpsGithubPayloads,
  type SnapshotRead,
} from "./ops-github-snapshot";

/** Whether the /ops loaders read the snapshot instead of GitHub (default: no, they read GitHub as before). */
export function opsGithubSnapshotOn(): boolean {
  return ["1", "true", "on"].includes((process.env[OPS_GITHUB_SNAPSHOT_ENV] ?? "").trim().toLowerCase());
}

interface LastGood {
  row: unknown;
}

const lastGood = new Map<OpsGithubDataset, LastGood>();

/** Tests: forget the last good rows. */
export function resetOpsGithubSnapshot(): void {
  lastGood.clear();
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type SnapshotReader = <D extends OpsGithubDataset>(dataset: D, now?: number) => Promise<SnapshotRead<OpsGithubPayloads[D]>>;

/** One data set's snapshot. Never throws. */
export const readOpsGithubSnapshot: SnapshotReader = async (dataset, now = Date.now()) => {
  const config = getSupabaseRestConfig();
  let row: unknown;
  try {
    if (!config) throw new Error("Supabase is not configured");
    const rows = await readSupabaseRows<Record<string, unknown>>(
      config,
      "encodings",
      OPS_GITHUB_SNAPSHOT_TABLE,
      { select: "dataset,schema_version,generated_at,payload", dataset: `eq.${dataset}`, limit: "1" },
      { fresh: true }
    );
    row = rows[0];
  } catch (error) {
    const saved = lastGood.get(dataset);
    if (saved) {
      const read = snapshotFromRow(dataset, saved.row, now);
      // The saved copy is shown with its time even while it is young.
      if (read.generatedAt === null) return read;
      return { ...read, note: read.note ?? `GitHub data as of ${snapshotTime(read.generatedAt)}` };
    }
    return { payload: null, generatedAt: null, stale: true, note: `GitHub snapshot not read: ${message(error)}` };
  }
  const read = snapshotFromRow(dataset, row, now);
  if (read.generatedAt !== null) lastGood.set(dataset, { row });
  return read;
};

/**
 * The GitHub part of three /ops data sets, collected out of band.
 *
 * Three /ops loaders read GitHub: the Program coverage tab's corpus panel
 * (corpus-releases.ts), the Pipeline tab's ingest stations
 * (pipeline-ingest-data.ts) and the workflow alerts of `/api/ops/flow`
 * (workflow-health-data.ts). `scripts/collect-ops-github.mjs` reads those
 * GitHub parts in the collector workflow, on the repository's own Actions
 * token, and writes one row per data set to `encodings.ops_github_snapshots`
 * (migration 20261219120000). With `AXIOM_OPS_GITHUB_SNAPSHOT=1` the loaders
 * read that row instead of GitHub: a page view then makes no GitHub call.
 * The database parts (release tables, activations) are still read live.
 *
 * A row holds only what the loader would have read from GitHub, in the
 * loader's own types, so the loader's output is computed by the same code
 * from the same inputs. `SCHEMA_VERSION` changes with any change to a
 * payload's shape; the site ignores a row of another version.
 *
 * This module is pure (no Next, no network): the collector imports it too.
 */

import type { CorpusView, EncoderPin } from "./corpus-releases";
import type { CorpusPr, PinRecord, PublishRun } from "./pipeline-ingest";
import type { WorkflowRead } from "./workflow-health";

export const OPS_GITHUB_SNAPSHOT_TABLE = "ops_github_snapshots";
export const OPS_GITHUB_SNAPSHOT_SCHEMA = 1;
/** The Vercel environment variable that switches the loaders to the snapshot. */
export const OPS_GITHUB_SNAPSHOT_ENV = "AXIOM_OPS_GITHUB_SNAPSHOT";
/** A snapshot older than this shows its time (the collector runs every 30 minutes). */
export const OPS_GITHUB_STALE_AFTER_MS = 2 * 60 * 60 * 1000;

export const OPS_GITHUB_DATASETS = ["corpus_view", "ingest_events", "workflow_health"] as const;
export type OpsGithubDataset = (typeof OPS_GITHUB_DATASETS)[number];

/** The corpus panel's GitHub inputs (corpus-releases.ts). */
export interface CorpusGithubPayload {
  /** Jurisdictions with a live rulespec repo (the known list when the search failed). */
  repos: string[];
  /**
   * Each repo's toolchain pin, by jurisdiction; a repo whose file could not
   * be read has none. `manifest` is set for a pin that named no registered
   * release at collection time.
   */
  pins: Record<string, EncoderPin>;
  openPrs: CorpusView["openPrs"];
  lastPublish: CorpusView["lastPublish"];
  /** What could not be read (for the collector's log; the panel leaves those parts empty). */
  errors: string[];
}

/** The ingest stations' GitHub inputs (pipeline-ingest-data.ts). */
export interface IngestGithubPayload {
  /** axiom-corpus's finished publish runs of the last 120 days. */
  runs: PublishRun[];
  /** axiom-corpus PRs that the runs' commits name, by number. */
  prs: Record<string, CorpusPr>;
  /** When each repo first pinned each release; null when no history could be read. */
  pins: PinRecord[] | null;
  /** GitHub reads that failed this pass, as the live loader names them. */
  errors: string[];
}

/** The workflow alerts' GitHub inputs (workflow-health.ts), one per watched workflow. */
export interface WorkflowHealthPayload {
  workflows: Array<{ repo: string; file: string; branch?: string; read: WorkflowRead | null }>;
}

export interface OpsGithubPayloads {
  corpus_view: CorpusGithubPayload;
  ingest_events: IngestGithubPayload;
  workflow_health: WorkflowHealthPayload;
}

/** A table row as written. `state` is the collector's own memory (ETags, pin history); the site never reads it. */
export interface OpsGithubSnapshotRow<D extends OpsGithubDataset = OpsGithubDataset> {
  dataset: D;
  schema_version: number;
  generated_at: string;
  payload: OpsGithubPayloads[D];
  state?: unknown;
  /** GitHub requests of the pass that wrote it. */
  calls?: unknown;
}

/** What a loader gets: the payload and its time, or why there is none. */
export type SnapshotRead<T> =
  | { payload: T; generatedAt: string; stale: boolean; note: string | null }
  | { payload: null; generatedAt: null; stale: true; note: string };

/* ── Validation: the contract between the collector and the site ── */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";
const isStringOrNull = (v: unknown) => v === null || isString(v);
const isTime = (v: unknown): v is string => isString(v) && Number.isFinite(Date.parse(v));

function isPin(v: unknown): v is EncoderPin {
  return isObject(v) && isStringOrNull(v.release) && (v.manifest === undefined || typeof v.manifest === "boolean");
}

function isOpenPrs(v: unknown): boolean {
  return (
    v === null ||
    (isObject(v) &&
      typeof v.count === "number" &&
      (v.draft === null || typeof v.draft === "number") &&
      isStringOrNull(v.oldestAt) &&
      isString(v.url))
  );
}

function isLastPublish(v: unknown): boolean {
  return v === null || (isObject(v) && isString(v.conclusion) && isString(v.at) && isString(v.url));
}

function isPublishRun(v: unknown): v is PublishRun {
  return (
    isObject(v) &&
    typeof v.id === "number" &&
    isString(v.url) &&
    isString(v.headSha) &&
    isStringOrNull(v.commitAt) &&
    isStringOrNull(v.commitMessage) &&
    isString(v.createdAt) &&
    isString(v.updatedAt) &&
    isStringOrNull(v.conclusion)
  );
}

function isCorpusPr(v: unknown): v is CorpusPr {
  return isObject(v) && typeof v.number === "number" && isString(v.url) && isString(v.createdAt) && isStringOrNull(v.mergedAt);
}

function isPinRecord(v: unknown): v is PinRecord {
  return isObject(v) && isString(v.repo) && isString(v.release) && isString(v.at) && isStringOrNull(v.ref_url);
}

function isRunRef(v: unknown): boolean {
  return isObject(v) && isString(v.conclusion) && isString(v.at) && isString(v.url);
}

function isWorkflowRead(v: unknown): v is WorkflowRead {
  if (!isObject(v) || !isString(v.state)) return false;
  if (v.last !== null && !isRunRef(v.last)) return false;
  if (v.running !== null && !(isRunRef(v.running) && typeof (v.running as Record<string, unknown>).waiting === "boolean")) return false;
  const week = v.week;
  return week === null || (isObject(week) && [week.runs, week.failed, week.cancelled].every((n) => typeof n === "number"));
}

const PAYLOAD_CHECKS: { [D in OpsGithubDataset]: (v: unknown) => v is OpsGithubPayloads[D] } = {
  corpus_view: (v): v is CorpusGithubPayload =>
    isObject(v) &&
    Array.isArray(v.repos) &&
    v.repos.every(isString) &&
    isObject(v.pins) &&
    Object.values(v.pins).every(isPin) &&
    isOpenPrs(v.openPrs) &&
    isLastPublish(v.lastPublish) &&
    Array.isArray(v.errors) &&
    v.errors.every(isString),
  ingest_events: (v): v is IngestGithubPayload =>
    isObject(v) &&
    Array.isArray(v.runs) &&
    v.runs.every(isPublishRun) &&
    isObject(v.prs) &&
    Object.values(v.prs).every(isCorpusPr) &&
    (v.pins === null || (Array.isArray(v.pins) && v.pins.every(isPinRecord))) &&
    Array.isArray(v.errors) &&
    v.errors.every(isString),
  workflow_health: (v): v is WorkflowHealthPayload =>
    isObject(v) &&
    Array.isArray(v.workflows) &&
    v.workflows.every(
      (w) =>
        isObject(w) &&
        isString(w.repo) &&
        isString(w.file) &&
        (w.branch === undefined || isString(w.branch)) &&
        (w.read === null || isWorkflowRead(w.read))
    ),
};

/** Whether `payload` has the shape the site reads for `dataset`. */
export function isSnapshotPayload<D extends OpsGithubDataset>(dataset: D, payload: unknown): payload is OpsGithubPayloads[D] {
  return PAYLOAD_CHECKS[dataset](payload);
}

/** A time for the stamp, in the operators' zone: "Dec 19, 7:53 PM EST". */
export function snapshotTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * A table row as the site reads it: the payload when the row is of this
 * schema version and well formed, with an "as of" stamp once it is older
 * than OPS_GITHUB_STALE_AFTER_MS; else why there is none.
 */
export function snapshotFromRow<D extends OpsGithubDataset>(
  dataset: D,
  row: unknown,
  now = Date.now()
): SnapshotRead<OpsGithubPayloads[D]> {
  if (!isObject(row)) return { payload: null, generatedAt: null, stale: true, note: "no GitHub snapshot yet" };
  if (row.schema_version !== OPS_GITHUB_SNAPSHOT_SCHEMA) {
    return {
      payload: null,
      generatedAt: null,
      stale: true,
      note: `GitHub snapshot has schema ${String(row.schema_version)}, the site reads ${OPS_GITHUB_SNAPSHOT_SCHEMA}`,
    };
  }
  if (!isTime(row.generated_at) || !isSnapshotPayload(dataset, row.payload)) {
    return { payload: null, generatedAt: null, stale: true, note: "GitHub snapshot is malformed" };
  }
  const stale = now - Date.parse(row.generated_at) > OPS_GITHUB_STALE_AFTER_MS;
  return {
    payload: row.payload,
    generatedAt: row.generated_at,
    stale,
    note: stale ? `GitHub data as of ${snapshotTime(row.generated_at)}` : null,
  };
}

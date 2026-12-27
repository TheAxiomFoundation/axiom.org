/**
 * The workflow strip's loader: every watched workflow's read, cached.
 *
 * Default: each workflow is read from GitHub at most every
 * REVALIDATE_SECONDS (workflow-health.ts). With AXIOM_OPS_GITHUB_SNAPSHOT=1
 * the reads come from the collector's snapshot row and no GitHub call is
 * made; a workflow the snapshot lacks is unknown.
 */

import { unstable_cache } from "next/cache";
import { readOpsGithubSnapshot, opsGithubSnapshotOn, type SnapshotReader } from "./ops-github-snapshot-data";
import { readWorkflow, runsPageUrl, WORKFLOWS, type WorkflowHealth, type WorkflowRead, type WorkflowSpec } from "./workflow-health";

const REVALIDATE_SECONDS = 300;

const cachedWorkflow = unstable_cache((spec: WorkflowSpec) => readWorkflow(spec), ["ops-workflow-health-v1"], {
  revalidate: REVALIDATE_SECONDS,
});

const sameWorkflow = (a: Pick<WorkflowSpec, "repo" | "file" | "branch">, b: Pick<WorkflowSpec, "repo" | "file" | "branch">) =>
  a.repo === b.repo && a.file === b.file && (a.branch ?? null) === (b.branch ?? null);

/** Every spec's read from the snapshot row; null for a workflow it lacks. Never throws. */
export async function workflowHealthFromSnapshot(
  specs: WorkflowSpec[],
  snapshot: SnapshotReader = readOpsGithubSnapshot
): Promise<WorkflowHealth[]> {
  const read = await snapshot("workflow_health");
  const listed = read.payload?.workflows ?? [];
  return specs.map((spec) => ({
    ...spec,
    url: runsPageUrl(spec),
    read: listed.find((w) => sameWorkflow(w, spec))?.read ?? null,
    snapshotNote: read.note,
  }));
}

/**
 * Every workflow in `specs`, in order; a workflow that cannot be read has a
 * null read. `read` replaces the source (tests).
 */
export async function getWorkflowHealth(
  specs: WorkflowSpec[] = WORKFLOWS,
  read?: (spec: WorkflowSpec) => Promise<WorkflowRead>
): Promise<WorkflowHealth[]> {
  if (!read && opsGithubSnapshotOn()) return workflowHealthFromSnapshot(specs);
  const source = read ?? cachedWorkflow;
  return Promise.all(
    specs.map(async (spec) => ({
      ...spec,
      url: runsPageUrl(spec),
      read: await source(spec).catch(() => null),
    }))
  );
}

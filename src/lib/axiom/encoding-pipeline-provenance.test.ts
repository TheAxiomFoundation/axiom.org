/**
 * The collector's provenance steps: one row per landed module when a merge
 * train lands a promotion-lane candidate (GitHub marks the candidate PR
 * merged at the train's own commit, rulespec-us#2651 and #2580), and the
 * manifest checks it keeps, schedules and records.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mergedAttempt, outsideAttempt, pipelineAttempt } from "@/test/pipeline-attempt";
import {
  applyProvenance,
  carryProvenance,
  dispatchLandings,
  outsideModules,
  provenanceLookups,
  provenanceQuery,
  provenanceReads,
  type ManifestPr,
  type MergedPr,
} from "./encoding-pipeline-collect";
import type { PipelineAttempt } from "./encoding-pipeline";
import type { ModuleRead } from "./module-provenance";

const TRAIN_COMMIT = "2f6a0ace";
const GA = "us-ga/policies/dfcs/snap/3375/block-6.yaml";
const IA = "us-ia/policies/hhs/em/7-a/page-14.yaml";

function mergedPr(overrides: Partial<MergedPr> = {}): MergedPr {
  return {
    repo: "rulespec-us",
    number: 2651,
    url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/2651",
    title: "SNAP merge train: 2 reviewed and signed modules",
    author: "someone",
    createdAt: "2026-11-27T16:47:48Z",
    mergedAt: "2026-11-28T06:01:01Z",
    baseRefName: "main",
    defaultBranch: "main",
    mergeCommit: TRAIN_COMMIT,
    files: [GA, GA.replace(".yaml", ".test.yaml"), `.axiom/encoding-manifests/${GA.replace(".yaml", ".json")}`, IA, IA.replace(".yaml", ".test.yaml")],
    ...overrides,
  };
}

/** The promotion lane's signed PR into the candidate's branch, merged there; the candidate PR is its side branch's PR. */
function signedPr(overrides: Partial<ManifestPr> = {}): ManifestPr {
  return {
    repo: "rulespec-us",
    number: 2624,
    url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/2624",
    title: "Add signed encoding manifest for us-ga/manual/dfcs/snap/3375/block-6",
    body: "Axiom Encode run: https://github.com/TheAxiomFoundation/axiom-encode/actions/runs/46027357011\n",
    isDraft: false,
    state: "MERGED",
    createdAt: "2026-11-27T16:20:00Z",
    mergedAt: "2026-11-27T16:24:59Z",
    closedAt: null,
    baseRefName: "claude/ga-snap-3375-block-6",
    defaultBranch: "main",
    checks: "SUCCESS",
    reviewDecision: null,
    files: [`.axiom/encoding-manifests/${GA.replace(".yaml", ".json")}`],
    mergeCommit: "8ef8198b",
    // The candidate PR, marked merged a second after the train, at the train's commit.
    via: { number: 2580, url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/2580", state: "MERGED", isDraft: false, createdAt: "2026-11-26T00:00:00Z", mergedAt: "2026-11-28T06:01:02Z", mergeCommit: TRAIN_COMMIT },
    ...overrides,
  };
}

describe("a merge train that lands promotion-lane candidates", () => {
  it("names each dispatch's landing by repo, commit and module", () => {
    expect([...dispatchLandings([signedPr()])]).toEqual([`rulespec-us@${TRAIN_COMMIT}:${GA}`]);
    // A signed PR merged straight into the default branch lands at its own commit.
    expect([...dispatchLandings([signedPr({ baseRefName: "main", via: null, files: ["us/statutes/7/2015/f.yaml"], mergeCommit: "m1347" })])]).toEqual([
      "rulespec-us@m1347:us/statutes/7/2015/f.yaml",
    ]);
    // Not landed yet: no landing.
    expect([...dispatchLandings([signedPr({ via: { ...signedPr().via!, state: "OPEN", mergeCommit: null } })])]).toEqual([]);
    // An open signed PR whose side branch merged has not landed: the train keeps its own row for the module.
    expect([...dispatchLandings([signedPr({ state: "OPEN", mergedAt: null })])]).toEqual([]);
    // Closed, and carried by a train: the train's commit.
    expect([...dispatchLandings([signedPr({ state: "CLOSED", mergedAt: null })])]).toEqual([`rulespec-us@${TRAIN_COMMIT}:${GA}`]);
  });

  it("keeps one row per module: the signing run's, not the train's as well", () => {
    const candidate = mergedPr({ number: 2580, mergedAt: "2026-11-28T06:01:02Z", files: [GA, GA.replace(".yaml", ".test.yaml"), "review-records/ga.yaml"] });
    const modules = outsideModules([mergedPr(), candidate], new Map(), [signedPr()], []);
    // The GA module is the dispatch's landing; the IA module has no signed PR in the log and stays a PR row.
    expect(modules.map((m) => [m.pr.number, m.path])).toEqual([[2651, IA]]);
    // Without the landing (an older pass), the train counted GA a second time.
    const before = outsideModules([mergedPr()], new Map(), [], []);
    expect(before.map((m) => m.path)).toEqual([GA, IA]);
  });

  it("keeps the train's row for a module merged at another commit", () => {
    const modules = outsideModules([mergedPr({ mergeCommit: "other" })], new Map(), [signedPr()], []);
    expect(modules.map((m) => m.path)).toEqual([GA, IA]);
  });
});

describe("manifest checks", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const record = (commit: string) => ({ commit, checked_at: "2026-12-01T00:00:00Z", modules: { [GA]: { class: "local_promoted" as const, tool: "axiom-encode promote-reviewed-candidate", run_id: "1", reason: "" } } });
  const outside = (n: number, merged: string, commit: string, extra: Partial<PipelineAttempt> = {}) =>
    outsideAttempt({ id: `pr:rulespec-us#${n}:${GA}`, module_paths: [GA], pr_merged_at: merged, pr_merge_commit: commit, ...extra });

  it("keeps a stored check while the row still lands at the commit it read", () => {
    const same = outside(1, "2026-11-28T06:01:01Z", TRAIN_COMMIT);
    const moved = outside(2, "2026-11-28T06:01:01Z", "newer");
    const previous = new Map<string, Partial<PipelineAttempt>>([
      [same.id, { id: same.id, provenance: record(TRAIN_COMMIT) }],
      [moved.id, { id: moved.id, provenance: record(TRAIN_COMMIT) }],
    ]);
    carryProvenance([same, moved], previous);
    expect(same.provenance?.commit).toBe(TRAIN_COMMIT);
    expect(moved.provenance).toBeUndefined();
  });

  it("schedules landed rows with no check, newest landing first, up to the limit", () => {
    const rows = [
      outside(1, "2026-11-20T00:00:00Z", "c1"),
      outside(2, "2026-11-28T00:00:00Z", "c2"),
      outside(3, "2026-11-25T00:00:00Z", "c3", { provenance: record("c3") }),
      // A dispatch carried to main by its side branch's PR: read at that PR's merge commit.
      mergedAttempt({ id: "77", module_paths: [GA], pr_targets_default: false, pr_via_state: "merged", pr_via_merged_at: "2026-11-27T00:00:00Z", pr_via_merge_commit: "c4" }),
      // Not on the default branch yet.
      pipelineAttempt({ id: "78", module_paths: [GA] }),
    ];
    expect(provenanceLookups(rows, 10)).toEqual([
      { id: `pr:rulespec-us#2:${GA}`, repo: "rulespec-us", commit: "c2", paths: [GA] },
      { id: "77", repo: "rulespec-us", commit: "c4", paths: [GA] },
      { id: `pr:rulespec-us#1:${GA}`, repo: "rulespec-us", commit: "c1", paths: [GA] },
    ]);
    expect(provenanceLookups(rows, 1).map((l) => l.id)).toEqual([`pr:rulespec-us#2:${GA}`]);
  });

  it("records what was read, and leaves a row with no read for the next pass", () => {
    const a = outside(1, "2026-11-28T00:00:00Z", "c1");
    const b = outside(2, "2026-11-28T00:00:00Z", "c2");
    const lookups = provenanceLookups([a, b], 10);
    const manifest = {
      tool: "axiom-encode promote-reviewed-candidate",
      run_id: "46027357011",
      applied_files: [{ path: GA, sha256: sha("rule") }],
      signature: { value: "c2ln" },
    };
    const reads = new Map([[a.id, new Map<string, ModuleRead>([[GA, { sha256: sha("rule"), manifests: [manifest] }]])]]);
    expect(applyProvenance([a, b], reads, lookups, "2026-12-02T15:00:00Z")).toBe(1);
    expect(a.provenance).toEqual({
      commit: "c1",
      checked_at: "2026-12-02T15:00:00Z",
      modules: { [GA]: { class: "local_promoted", tool: "axiom-encode promote-reviewed-candidate", run_id: "46027357011", reason: "signed manifest (axiom-encode promote-reviewed-candidate)" } },
    });
    expect(b.provenance).toBeUndefined();
  });
});

describe("the GraphQL read", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");

  it("asks for each module and both places its manifest may sit, at the landing commit", () => {
    const { query, objects } = provenanceQuery(
      [
        { id: "a", repo: "rulespec-us", commit: "c1", paths: [GA] },
        { id: "b", repo: "rulespec-de", commit: "c2", paths: ["statutes/x.yaml"] },
      ],
      "TheAxiomFoundation"
    );
    expect(objects).toEqual([
      { id: "a", path: GA, repo: "r0", module: "o0", manifests: ["o1", "o2"] },
      { id: "b", path: "statutes/x.yaml", repo: "r1", module: "o3", manifests: ["o4", "o5"] },
    ]);
    expect(query).toContain('r0: repository(owner: "TheAxiomFoundation", name: "rulespec-us")');
    expect(query).toContain(`o0: object(expression: "c1:${GA}")`);
    expect(query).toContain('o1: object(expression: "c1:.axiom/encoding-manifests/us-ga/policies/dfcs/snap/3375/block-6.json")');
    expect(query).toContain('o2: object(expression: "c1:us-ga/.axiom/encoding-manifests/policies/dfcs/snap/3375/block-6.json")');
  });

  it("hashes the module, takes the first manifest found, and skips a blob it cannot hash", () => {
    const objects = [
      { id: "a", path: "a.yaml", repo: "r0", module: "o0", manifests: ["o1", "o2"] },
      { id: "b", path: "b.yaml", repo: "r0", module: "o3", manifests: ["o4", "o5"] },
      { id: "c", path: "c.yaml", repo: "r0", module: "o6", manifests: ["o7", "o8"] },
      { id: "d", path: "d.yaml", repo: "r0", module: "o9", manifests: ["o10", "o11"] },
    ];
    const data = {
      r0: {
        o0: { text: "rule", isTruncated: false, isBinary: false },
        o1: null,
        o2: { text: '{"tool":"t"}', isTruncated: false, isBinary: false },
        // Not at the commit.
        o3: null,
        o4: null,
        o5: null,
        // Too big for GraphQL to return whole.
        o6: { text: null, isTruncated: true, isBinary: false },
        o9: { text: "rule", isTruncated: false, isBinary: false },
        o10: { text: "{not json", isTruncated: false, isBinary: false },
      },
    };
    const reads = provenanceReads(data, objects, sha);
    expect(reads.get("a")?.get("a.yaml")).toEqual({ sha256: sha("rule"), manifests: [{ tool: "t" }] });
    expect(reads.get("b")?.get("b.yaml")).toEqual({ sha256: null, manifests: [] });
    expect(reads.has("c")).toBe(false);
    expect(reads.get("d")?.get("d.yaml")).toEqual({ sha256: sha("rule"), manifests: ["unreadable"] });
  });

  it("leaves every row an error touched for the next pass, not recorded as 'no module'", () => {
    const objects = [
      { id: "a", path: "a.yaml", repo: "r0", module: "o0", manifests: ["o1", "o2"] },
      { id: "b", path: "b.yaml", repo: "r1", module: "o3", manifests: ["o4", "o5"] },
      { id: "c", path: "c.yaml", repo: "r1", module: "o6", manifests: ["o7", "o8"] },
    ];
    const data = { r0: null, r1: { o3: { text: "rule", isTruncated: false, isBinary: false }, o4: null, o5: null, o6: null, o7: null, o8: null } };
    const reads = provenanceReads(data, objects, sha, [{ path: ["r0"] }, { path: ["r1", "o6"] }]);
    expect([...reads.keys()]).toEqual(["b"]);
  });

  it("leaves a row out whole when one of its modules cannot be hashed", () => {
    const objects = [
      { id: "a", path: "a.yaml", repo: "r0", module: "o0", manifests: ["o1", "o2"] },
      { id: "a", path: "b.yaml", repo: "r0", module: "o3", manifests: ["o4", "o5"] },
    ];
    const data = { r0: { o0: { text: "rule", isTruncated: false, isBinary: false }, o3: { text: null, isTruncated: true, isBinary: false } } };
    expect(provenanceReads(data, objects, sha).size).toBe(0);
  });
});

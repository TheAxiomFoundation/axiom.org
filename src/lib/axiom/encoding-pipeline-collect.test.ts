import { describe, expect, it } from "vitest";
import {
  activeWaivers,
  pendingOracleModules,
  TRY_CHECKS_MAX,
  bookkeepingCause,
  buildAttempts,
  indexLiveRuns,
  liveRunExit,
  encodeWindow,
  mainMerge,
  carrierFileLookups,
  carrierIndex,
  carrierPrFor,
  prGate,
  matchEncoderRuns,
  sideBranchLookups,
  viaPrFor,
  type BranchPr,
  type RunDetail,
  conceptModuleKeys,
  containmentQueries,
  containsKey,
  encoderLoop,
  encoderTries,
  firstSyncAfter,
  jobPhases,
  mergeValidationKey,
  mergeValidationLookups,
  syncWindowStart,
  oracleVerdicts,
  parseRunJobs,
  parseDispatchTag,
  stepChecks,
  stepCheckId,
  runDetailFields,
  runDetailLookups,
  buildCompileIndex,
  buildMirrorIndex,
  checkErrorFromLog,
  checkErrorLookups,
  needsLogRead,
  needsStepRead,
  parseVersion,
  versionLookups,
  errorRule,
  failureLookups,
  hostedEncoderRows,
  indexEncoderRows,
  jurisdictionOf,
  linkPrsToRuns,
  matchEncoderRun,
  oldestUnsyncedMerge,
  parseDiagnostics,
  parseRunTitle,
  prCitation,
  prRunId,
  rulespecModulePaths,
  truncateError,
  type CollectInputs,
  type EncoderRunRow,
  type ManifestPr,
  type PrGateNode,
  type LiveRunRow,
  type MirrorRow,
  type ShardResult,
  type WorkflowRun,
} from "./encoding-pipeline-collect";
import { mergedAttempt, pipelineAttempt } from "@/test/pipeline-attempt";
import { attemptStage, citationStates, pipelineItem } from "./encoding-pipeline";
import { runRow, runTimeline } from "./encoding-pipeline-runs";

const NOW = Date.parse("2026-09-30T12:00:00Z");
const CITATION = "us/regulation/42/457/800";

function run(overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 501,
    display_title: `Targeted signed RuleSpec re-encode [adhoc:adhoc:adhoc] ${CITATION}`,
    status: "completed",
    conclusion: "failure",
    created_at: "2026-09-29T18:00:00Z",
    run_started_at: "2026-09-29T18:00:10Z",
    updated_at: "2026-09-29T18:30:00Z",
    html_url: "https://github.com/TheAxiomFoundation/axiom-encode/actions/runs/501",
    run_attempt: 1,
    ...overrides,
  };
}

function encoderRow(overrides: Partial<EncoderRunRow> = {}): EncoderRunRow {
  return {
    id: "eab51e8d",
    timestamp: "2026-09-29T18:25:00Z",
    citation: CITATION,
    status: "apply_blocked_validation",
    apply_error: "regulations/42-cfr/457/800.yaml: ci: [complete-source-unit:structure] Source branch (a)",
    note: null,
    generation_attempt_count: 4,
    estimated_cost_usd: 0.13,
    ...overrides,
  };
}

function pr(overrides: Partial<ManifestPr> = {}): ManifestPr {
  return {
    repo: "rulespec-us",
    number: 1500,
    url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/1500",
    title: `Add signed encoding manifest for ${CITATION}`,
    body: "Axiom Encode run: https://github.com/TheAxiomFoundation/axiom-encode/actions/runs/501\n",
    isDraft: true,
    state: "OPEN",
    createdAt: "2026-09-29T18:29:00Z",
    mergedAt: null,
    closedAt: null,
    baseRefName: "main",
    defaultBranch: "main",
    checks: "SUCCESS",
    reviewDecision: null,
    files: [
      ".axiom/encoding-manifests/us/regulations/42-cfr/457/800.json",
      "us/regulations/42-cfr/457/800.test.yaml",
      "us/regulations/42-cfr/457/800.yaml",
    ],
    ...overrides,
  };
}

function mirrorRow(overrides: Partial<MirrorRow> = {}): MirrorRow {
  return {
    repo: "rulespec-us",
    jurisdiction: "us",
    file_path: "regulations/42-cfr/457/800.yaml",
    citation_path: "us/regulation/42-cfr/457/800",
    synced_at: "2026-09-30T06:17:00Z",
    raw_yaml_sha256: "sha-now",
    ...overrides,
  };
}

function inputs(overrides: Partial<CollectInputs> = {}): CollectInputs {
  return {
    runs: [run()],
    prs: [],
    encoderRuns: [],
    mirror: [],
    compile: null,
    failureDetails: new Map(),
    previous: new Map(),
    nowMs: NOW,
    ...overrides,
  };
}

describe("parsing", () => {
  it("reads the queue tag and citation from a run name", () => {
    expect(parseRunTitle(run().display_title)).toEqual({ queueRef: "adhoc:adhoc:adhoc", citation: CITATION });
    expect(parseRunTitle("Targeted signed RuleSpec re-encode")).toBeNull();
  });

  it("reads a PR's citation and run", () => {
    expect(prCitation(pr().title)).toBe(CITATION);
    expect(prCitation("Add signed encoding manifest for ")).toBeNull();
    expect(prCitation("Bump engine pin")).toBeNull();
    expect(prRunId(pr().body)).toBe("501");
    expect(prRunId("Axiom Encode run: <https://github.com/o/r/actions/runs/77>")).toBe("77");
    expect(prRunId(null)).toBeNull();
  });

  it("reads validator rules without mistaking an index for one", () => {
    expect(errorRule(encoderRow().apply_error)).toBe("complete-source-unit:structure");
    expect(errorRule("[existing-target-oracle-contract] mismatch")).toBe("existing-target-oracle-contract");
    expect(errorRule("versions[0].formula is missing")).toBeNull();
    expect(errorRule("[source unit] plain words")).toBeNull();
    expect(errorRule(undefined)).toBeNull();
  });

  it("truncates long errors and drops blank ones", () => {
    expect(truncateError("  ")).toBeNull();
    expect(truncateError(null)).toBeNull();
    const long = truncateError("x".repeat(1200))!;
    expect(long).toHaveLength(1000);
    expect(long.endsWith("…")).toBe(true);
  });

  it("takes the jurisdiction from the citation's first segment", () => {
    expect(jurisdictionOf("us-az/manual/des/faa5")).toBe("us-az");
    expect(jurisdictionOf("Title 7/x")).toBeNull();
  });

  it("keeps RuleSpec modules, not tests or manifests", () => {
    expect(rulespecModulePaths(pr().files)).toEqual(["us/regulations/42-cfr/457/800.yaml"]);
    expect(rulespecModulePaths(["us/a/.hidden/b.yml", "us/b.yml", "README.md"])).toEqual(["us/b.yml"]);
  });

  it("leaves out the repo-root ledgers a PR also touches", () => {
    // rulespec-us#1470 and rulespec-ca#21 changed these with their modules;
    // the index never carries them, so they read as missing from it.
    expect(
      rulespecModulePaths([
        "known-validation-gaps.yaml",
        "known-missing-money-atoms.yaml",
        "oracle-coverage-pending.yaml",
        "us/policies/usda/snap/fy-2024-cola/income-eligibility-standards.yaml",
        "policies/cra/td1-2026/provincial-territorial-personal-credits.yaml",
      ])
    ).toEqual([
      "policies/cra/td1-2026/provincial-territorial-personal-credits.yaml",
      "us/policies/usda/snap/fy-2024-cola/income-eligibility-standards.yaml",
    ]);
  });

  it("reads a diagnostics bundle", () => {
    expect(
      parseDiagnostics(
        { failed_steps: ["encode_apply", 3], citation: CITATION },
        { issues: ["a.yaml: ci: [complete-source-unit:tests] Companion tests", 7] }
      )
    ).toEqual({
      source: "diagnostics",
      citation: CITATION,
      failed_step: "encode_apply",
      error: "a.yaml: ci: [complete-source-unit:tests] Companion tests",
      rule: "complete-source-unit:tests",
    });
    expect(parseDiagnostics(null, null)).toEqual({
      source: "diagnostics",
      citation: null,
      failed_step: null,
      error: null,
      rule: null,
    });
  });
});

describe("indexes", () => {
  it("finds index rows by either repo layout and tracks sync times", () => {
    const index = buildMirrorIndex([
      mirrorRow(),
      mirrorRow({ repo: "rulespec-ca", jurisdiction: "ca", file_path: "statutes/x.yaml", synced_at: "2026-09-30T00:17:00Z" }),
    ]);
    expect(index.byPath.get("rulespec-us:us/regulations/42-cfr/457/800.yaml")).toBeDefined();
    expect(index.byPath.get("rulespec-ca:statutes/x.yaml")).toBeDefined();
    expect(index.repoSyncedAt.get("rulespec-ca")).toBe("2026-09-30T00:17:00Z");
    expect(index.lastSyncedAt).toBe("2026-09-30T06:17:00Z");
    expect(buildCompileIndex(null).size).toBe(0);
  });

  it("leaves local batch records out of every dispatch join", () => {
    const local = encoderRow({ id: "local-745d8f2a-356f2642", timestamp: "2026-09-29T18:35:00Z", data_source: "local_batch" });
    const hosted = encoderRow({ id: "hosted", timestamp: "2026-09-29T18:05:00Z", data_source: "reviewer_agent" });
    const unlabelled = encoderRow({ id: "unlabelled", timestamp: "2026-09-29T18:04:00Z" });
    // Unfiltered, the later local record of the same citation would be the run's own.
    expect(matchEncoderRun(run(), CITATION, indexEncoderRows([local, hosted]), NOW)?.id).toBe(local.id);
    const rows = hostedEncoderRows([local, hosted, unlabelled]);
    expect(rows.map((row) => row.id)).toEqual(["hosted", "unlabelled"]);
    expect(matchEncoderRun(run(), CITATION, indexEncoderRows(rows), NOW)?.id).toBe("hosted");
  });

  it("matches the encoder record inside the run's window", () => {
    const index = indexEncoderRows([
      encoderRow({ id: "before", timestamp: "2026-09-29T17:00:00Z" }),
      encoderRow({ id: "early", timestamp: "2026-09-29T18:05:00Z" }),
      encoderRow({ id: "late", timestamp: "2026-09-29T18:35:00Z" }),
      encoderRow({ id: "no-citation", citation: null }),
    ]);
    expect(matchEncoderRun(run(), CITATION, index, NOW)?.id).toBe("late");
    expect(matchEncoderRun(run(), "other", index, NOW)).toBeNull();
    // A running dispatch's window stays open until now.
    const running = run({ status: "in_progress", run_started_at: null, updated_at: "2026-09-29T18:01:00Z" });
    const later = indexEncoderRows([encoderRow({ timestamp: "2026-09-30T11:00:00Z" })]);
    expect(matchEncoderRun(running, CITATION, later, NOW)).not.toBeNull();
  });

  it("prefers the record stamped with the run's id, and never borrows another run's", () => {
    const index = indexEncoderRows([
      encoderRow({ id: "window", timestamp: "2026-09-29T18:20:00Z" }),
      encoderRow({ id: "stamped", timestamp: "2026-09-29T18:10:00Z", github_run_id: "501" }),
      encoderRow({ id: "other-run", timestamp: "2026-09-29T18:25:00Z", github_run_id: "999" }),
    ]);
    expect(matchEncoderRun(run(), CITATION, index, NOW)?.id).toBe("stamped");
    expect(matchEncoderRun(run({ id: 502 }), CITATION, index, NOW)?.id).toBe("window");
  });
});

describe("linkPrsToRuns", () => {
  it("links by the body's run URL, then by citation and time, and keeps the rest as orphans", () => {
    const other = run({ id: 502, created_at: "2026-09-29T20:00:00Z", updated_at: "2026-09-29T20:30:00Z" });
    const { byRun, orphans } = linkPrsToRuns([run(), other], [
      pr(),
      pr({ number: 1501, body: "", createdAt: "2026-09-29T20:20:00Z" }),
      pr({ number: 1502, body: "", createdAt: "2026-01-01T00:00:00Z" }),
      pr({ number: 1503, body: "", title: "Unrelated" }),
    ]);
    expect(byRun.get("501")?.number).toBe(1500);
    expect(byRun.get("502")?.number).toBe(1501);
    expect(orphans.map((p) => p.number)).toEqual([1502, 1503]);
  });

  it("keeps the newer PR when two claim one run", () => {
    const { byRun, orphans } = linkPrsToRuns([run()], [
      pr({ number: 1, createdAt: "2026-09-29T18:10:00Z" }),
      pr({ number: 2, createdAt: "2026-09-29T18:20:00Z" }),
      pr({ number: 3, createdAt: "2026-09-29T18:15:00Z" }),
    ]);
    expect(byRun.get("501")?.number).toBe(2);
    expect(orphans.map((p) => p.number).sort()).toEqual([1, 3]);
  });

  it("ignores unnamed runs when linking by citation", () => {
    const { orphans } = linkPrsToRuns([run({ display_title: "Targeted signed RuleSpec re-encode" })], [pr({ body: "" })]);
    expect(orphans).toHaveLength(1);
  });
});

describe("buildAttempts", () => {
  it("records a failed dispatch with the encoder's reason", () => {
    const [attempt] = buildAttempts(inputs({ encoderRuns: [encoderRow()] }));
    expect(attempt).toMatchObject({
      id: "501",
      citation: CITATION,
      jurisdiction: "us",
      queue_ref: "adhoc:adhoc:adhoc",
      run_conclusion: "failure",
      encoder_run_id: "eab51e8d",
      encoder_status: "apply_blocked_validation",
      encoder_error_rule: "complete-source-unit:structure",
      failure_source: "encoder_run",
      generation_attempts: 4,
      cost_usd: 0.13,
      collected_at: "2026-09-30T12:00:00.000Z",
    });
  });

  it("uses the encoder's note when a failed status has no apply error", () => {
    const [attempt] = buildAttempts(
      inputs({ encoderRuns: [encoderRow({ apply_error: null, note: "status=apply_blocked_generation; [gen-rule:x] boom" })] })
    );
    expect(attempt.encoder_error_rule).toBe("gen-rule:x");
    const [applied] = buildAttempts(
      inputs({ runs: [run({ conclusion: "success" })], encoderRuns: [encoderRow({ status: "apply_applied", apply_error: null, note: "ok" })] })
    );
    expect(applied.failure_source).toBeNull();
    expect(applied.encoder_error).toBeNull();
  });

  it("gives a failed step its registry check when its error names no typed id", () => {
    const registry = {
      schema: "axiom-encode/check-registry/v1",
      checks: [
        { id: "infra:require-corpus-read-credentials", gate: "workflow", site: ".github/workflows/targeted-signed-reencode.yml:Require corpus read credentials before the signing gate" },
        { id: "infra:build-axiom-rules-engine", gate: "workflow", site: ".github/workflows/targeted-signed-reencode.yml:Build Axiom rules engine" },
        { id: "infra:other-workflow", site: ".github/workflows/other.yml:Build Axiom rules engine" },
        { id: "complete-source-unit:structure/branch-unencoded", site: "src/axiom_encode/harness/validator_pipeline.py" },
        { id: 7, site: ".github/workflows/targeted-signed-reencode.yml:Bad id" },
        null,
      ],
    };
    const checks = stepChecks(registry);
    expect([...checks]).toEqual([
      ["Require corpus read credentials before the signing gate", "infra:require-corpus-read-credentials"],
      ["Build Axiom rules engine", "infra:build-axiom-rules-engine"],
    ]);
    expect(stepChecks(null).size).toBe(0);
    expect(stepChecks({ checks: "nope" }).size).toBe(0);
    expect(stepCheckId("Queue protected signed RuleSpec re-encode / Build Axiom rules engine", checks)).toBe("infra:build-axiom-rules-engine");
    expect(stepCheckId("Build Axiom rules engine", checks)).toBe("infra:build-axiom-rules-engine");
    expect(stepCheckId("encode_apply", checks)).toBeNull();
    expect(stepCheckId(null, checks)).toBeNull();

    const step = "Queue protected signed RuleSpec re-encode / Require corpus read credentials before the signing gate";
    const jobs = { source: "jobs" as const, failed_step: step, error: null, rule: null };
    const build = (overrides: Partial<CollectInputs>) => buildAttempts(inputs({ stepChecks: checks, ...overrides }))[0];
    // The step's check, also for a cause carried from an earlier pass.
    expect(build({ failureDetails: new Map([["501", jobs]]) }).encoder_error_rule).toBe("infra:require-corpus-read-credentials");
    expect(build({ previous: new Map([["501", { failure_source: "jobs", failed_step: step }]]) }).encoder_error_rule).toBe("infra:require-corpus-read-credentials");
    // A typed id in the error text is more specific and wins.
    const typed = { source: "log" as const, failed_step: step, error: "[infra:corpus-credentials/missing] no key", rule: "infra:corpus-credentials/missing" };
    expect(build({ failureDetails: new Map([["501", typed]]) }).encoder_error_rule).toBe("infra:corpus-credentials/missing");
    // No registry read, a step it does not declare, or a run that did not fail: as before.
    expect(buildAttempts(inputs({ failureDetails: new Map([["501", jobs]]) }))[0].encoder_error_rule).toBeNull();
    expect(build({ failureDetails: new Map([["501", { ...jobs, failed_step: "Queue protected signed RuleSpec re-encode / Some new step" }]]) }).encoder_error_rule).toBeNull();
    expect(build({ runs: [run({ conclusion: "success" })] }).encoder_error_rule).toBeNull();
    // The step's check names the step, not what it printed: the log is still worth a read.
    expect(needsLogRead({ failure_source: "jobs", failed_step: step, encoder_error_rule: "infra:require-corpus-read-credentials" })).toBe(true);
    expect(needsLogRead({ failure_source: "jobs", failed_step: step, encoder_error: "e", encoder_error_rule: "infra:require-corpus-read-credentials" })).toBe(false);
  });

  it("falls back to a looked-up detail, then to the previous collection", () => {
    const detail = { source: "diagnostics" as const, failed_step: "encode_apply", error: "e", rule: "r-x" };
    const [fresh] = buildAttempts(inputs({ failureDetails: new Map([["501", detail]]) }));
    expect(fresh).toMatchObject({ failure_source: "diagnostics", failed_step: "encode_apply", encoder_error_rule: "r-x" });
    const [kept] = buildAttempts(
      inputs({ previous: new Map([["501", { failure_source: "jobs", failed_step: "Build / step" }]]) })
    );
    expect(kept).toMatchObject({ failure_source: "jobs", failed_step: "Build / step", encoder_error: null });
    const [none] = buildAttempts(inputs());
    expect(none.failure_source).toBeNull();
  });

  it("names an unnamed early run from its PR, its bundle, or the previous collection", () => {
    const unnamed = run({ display_title: "Targeted signed RuleSpec re-encode" });
    expect(buildAttempts(inputs({ runs: [unnamed], prs: [pr()] }))[0].citation).toBe(CITATION);
    expect(
      buildAttempts(inputs({ runs: [unnamed], failureDetails: new Map([["501", { source: "diagnostics", citation: "us/x", failed_step: null, error: null, rule: null }]]) }))[0]
        .citation
    ).toBe("us/x");
    expect(buildAttempts(inputs({ runs: [unnamed], previous: new Map([["501", { citation: "us/y" }]]) }))[0].citation).toBe("us/y");
    expect(buildAttempts(inputs({ runs: [unnamed] }))).toEqual([]);
  });

  it("records an in-progress run without a finish", () => {
    const [attempt] = buildAttempts(inputs({ runs: [run({ status: "in_progress", conclusion: null, run_started_at: undefined })] }));
    expect(attempt).toMatchObject({ run_status: "in_progress", finished_at: null, run_conclusion: null, started_at: null });
  });

  it("carries the PR's state, checks, review, and modules", () => {
    const [draft] = buildAttempts(inputs({ runs: [run({ conclusion: "success" })], prs: [pr()] }));
    expect(draft).toMatchObject({
      pr_state: "draft",
      pr_checks: "success",
      pr_review: "none",
      pr_targets_default: true,
      module_paths: ["us/regulations/42-cfr/457/800.yaml"],
      pr_closed_at: null,
    });
    const variants: Array<[Partial<ManifestPr>, Record<string, unknown>]> = [
      [{ isDraft: false, checks: "FAILURE", reviewDecision: "APPROVED" }, { pr_state: "open", pr_checks: "failure", pr_review: "approved" }],
      [{ checks: "ERROR", reviewDecision: "CHANGES_REQUESTED" }, { pr_checks: "failure", pr_review: "changes_requested" }],
      [{ checks: "PENDING", reviewDecision: "REVIEW_REQUIRED" }, { pr_checks: "pending", pr_review: "review_required" }],
      [{ checks: "EXPECTED" }, { pr_checks: "pending" }],
      [{ checks: null }, { pr_checks: "none" }],
      [{ state: "CLOSED", closedAt: "2026-09-30T00:00:00Z" }, { pr_state: "closed", pr_closed_at: "2026-09-30T00:00:00Z" }],
      [{ defaultBranch: null }, { pr_targets_default: null }],
    ];
    for (const [override, expected] of variants) {
      expect(buildAttempts(inputs({ prs: [pr(override)] }))[0]).toMatchObject(expected);
    }
  });

  const merged = (override: Partial<ManifestPr> = {}) =>
    pr({ state: "MERGED", isDraft: false, mergedAt: "2026-09-30T01:00:00Z", ...override });

  it("marks a merge off the default branch without looking at the index", () => {
    const [attempt] = buildAttempts(inputs({ prs: [merged({ baseRefName: "codex/x" })], mirror: [mirrorRow()] }));
    expect(attempt).toMatchObject({ pr_state: "merged", pr_targets_default: false, synced_at: null, index_status: null });
  });

  it("indexes a merge once a later sync shows every module", () => {
    const [attempt] = buildAttempts(inputs({ prs: [merged()], mirror: [mirrorRow()] }));
    expect(attempt).toMatchObject({ synced_at: "2026-09-30T06:17:00Z", index_status: "indexed", compile_status: null });
  });

  it("waits for a sync that has not run since the merge", () => {
    const [attempt] = buildAttempts(inputs({ prs: [merged({ mergedAt: "2026-09-30T08:00:00Z" })], mirror: [mirrorRow()] }));
    expect(attempt).toMatchObject({ synced_at: null, index_status: null });
  });

  it("flags modules a later sync left out, including a repo absent from the index", () => {
    const [missing] = buildAttempts(inputs({ prs: [merged()], mirror: [mirrorRow({ file_path: "other.yaml" })] }));
    expect(missing).toMatchObject({ synced_at: null, index_status: "missing" });
    const [absentRepo] = buildAttempts(inputs({ prs: [merged({ repo: "rulespec-de" })], mirror: [mirrorRow()] }));
    expect(absentRepo.index_status).toBe("missing");
  });

  it("keeps the first sync time from the previous collection", () => {
    const [attempt] = buildAttempts(
      inputs({ prs: [merged()], mirror: [mirrorRow()], previous: new Map([["501", { synced_at: "2026-09-30T02:17:00Z" }]]) })
    );
    expect(attempt.synced_at).toBe("2026-09-30T02:17:00Z");
  });

  it("indexes a merge that changed no module, with nothing to compile", () => {
    const [attempt] = buildAttempts(inputs({ prs: [merged({ files: ["README.md"] })], mirror: [mirrorRow()] }));
    expect(attempt).toMatchObject({ index_status: "indexed", compile_status: "skipped", compile_checked_at: null });
  });

  it("takes the compile sweep's verdict only for the module version in the index", () => {
    const sweep = (status: string, sha = "sha-now", error: string | null = null) => ({
      generated_at: "2026-09-30T07:41:00Z",
      rows: [{ repo: "rulespec-us", file_path: "regulations/42-cfr/457/800.yaml", citation_path: "us/regulation/42-cfr/457/800", raw_yaml_sha256: sha, status, error }],
    });
    const verdict = (compile: CollectInputs["compile"]) =>
      buildAttempts(inputs({ prs: [merged()], mirror: [mirrorRow()], compile }))[0];
    expect(verdict(sweep("ok"))).toMatchObject({ compile_status: "ok", compile_checked_at: "2026-09-30T07:41:00Z" });
    expect(verdict(sweep("compile_error", "sha-now", "unknown import"))).toMatchObject({
      compile_status: "compile_error",
      compile_error: "unknown import",
    });
    expect(verdict(sweep("skipped"))).toMatchObject({ compile_status: "skipped" });
    expect(verdict(sweep("ok", "sha-old"))).toMatchObject({ compile_status: null, compile_checked_at: null });
  });

  it("aggregates the verdict over several modules", () => {
    const rows = [
      mirrorRow(),
      mirrorRow({ file_path: "regulations/42-cfr/457/801.yaml", citation_path: "us/regulation/42-cfr/457/801" }),
    ];
    const files = ["us/regulations/42-cfr/457/800.yaml", "us/regulations/42-cfr/457/801.yaml"];
    const compile = {
      generated_at: "2026-09-30T07:41:00Z",
      rows: [
        { repo: "rulespec-us", file_path: "", citation_path: "us/regulation/42-cfr/457/800", raw_yaml_sha256: "sha-now", status: "skipped", error: null },
        { repo: "rulespec-us", file_path: "", citation_path: "us/regulation/42-cfr/457/801", raw_yaml_sha256: "sha-now", status: "ok", error: null },
      ],
    };
    expect(buildAttempts(inputs({ prs: [merged({ files })], mirror: rows, compile }))[0].compile_status).toBe("ok");
    const partial = { ...compile, rows: [compile.rows[1]] };
    expect(buildAttempts(inputs({ prs: [merged({ files })], mirror: rows, compile: partial }))[0].compile_status).toBeNull();
  });

  it("keeps a PR whose dispatch is gone as its own attempt", () => {
    const attempts = buildAttempts(inputs({ runs: [], prs: [pr({ body: "", createdAt: "2026-07-01T00:00:00Z" })] }));
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ id: "pr:rulespec-us#1500", run_conclusion: "success", pr_state: "draft" });
    expect(buildAttempts(inputs({ runs: [], prs: [pr({ body: "", title: "Add signed encoding manifest for " })] }))).toEqual([]);
  });
});

describe("failureLookups", () => {
  it("picks failed runs no encoder record or earlier lookup explains, newest first", () => {
    const runs = [
      run({ id: 1, created_at: "2026-09-01T00:00:00Z", run_started_at: null, updated_at: "2026-09-01T00:30:00Z" }),
      run({ id: 2, created_at: "2026-09-02T00:00:00Z", run_started_at: null, updated_at: "2026-09-02T00:30:00Z" }),
      run({ id: 3, conclusion: "success" }),
      run({ id: 4, created_at: "2026-09-04T00:00:00Z", run_started_at: null, updated_at: "2026-09-04T00:30:00Z" }),
      run({ id: 5, display_title: "Targeted signed RuleSpec re-encode", created_at: "2026-09-05T00:00:00Z" }),
      run({ id: 6, status: "in_progress", conclusion: null }),
    ];
    const encoder = [encoderRow({ timestamp: "2026-09-04T00:20:00Z" })];
    const previous = new Map([["2", { failure_source: "log", failed_step: "job / Verify immutable checkout identities" }]]);
    expect(failureLookups(runs, encoder, previous, NOW, 10).map((r) => r.id)).toEqual([5, 1]);
    expect(failureLookups(runs, encoder, previous, NOW, 1).map((r) => r.id)).toEqual([5]);
    // A failure its log explains without the step it failed in is read again, for the step.
    const stepless = new Map([["2", { failure_source: "log", encoder_error: "jq: error: syntax error" }]]);
    expect(needsStepRead(stepless.get("2")!)).toBe(true);
    expect(failureLookups(runs, encoder, stepless, NOW, 10).map((r) => r.id)).toEqual([5, 2, 1]);
  });

  it("looks up each citation's latest failure first and never a cancelled run", () => {
    const at = (day: string) => ({ created_at: `2026-09-${day}T00:00:00Z`, run_started_at: null, updated_at: `2026-09-${day}T00:30:00Z` });
    const titled = (citation: string) => `Targeted signed RuleSpec re-encode [adhoc:adhoc:adhoc] ${citation}`;
    const runs = [
      run({ id: 10, display_title: titled("us/a"), ...at("20") }),
      run({ id: 11, display_title: titled("us/a"), ...at("25") }),
      run({ id: 12, display_title: titled("us/b"), ...at("02") }),
      run({ id: 13, display_title: titled("us/c"), ...at("26"), conclusion: "cancelled" }),
      run({ id: 14, display_title: "Targeted signed RuleSpec re-encode", ...at("27") }),
    ];
    // us/b's only run is old but latest for its citation; us/a's older run waits.
    expect(failureLookups(runs, [], new Map(), NOW, 10).map((r) => r.id)).toEqual([11, 12, 14, 10]);
    // An unnamed run named by an earlier collection counts as that citation's.
    const named = new Map([["14", { citation: "us/d" }]]);
    expect(failureLookups(runs, [], named, NOW, 10).map((r) => r.id)).toEqual([14, 11, 12, 10]);
  });
});

describe("oldestUnsyncedMerge", () => {
  it("finds the oldest default-branch merge still waiting for the index", () => {
    expect(
      oldestUnsyncedMerge(
        [
          mergedAttempt({ pr_merged_at: "2026-09-30T11:58:00Z" }),
          mergedAttempt({ pr_merged_at: "2026-09-30T10:00:00Z" }),
          mergedAttempt({ pr_merged_at: "2026-09-30T09:00:00Z" }),
          mergedAttempt({ pr_merged_at: "2026-09-30T08:00:00Z", synced_at: "2026-09-30T08:17:00Z" }),
          mergedAttempt({ pr_merged_at: "2026-09-29T00:00:00Z", pr_targets_default: false }),
          mergedAttempt({ pr_merged_at: "2026-09-29T00:00:00Z", index_status: "missing" }),
          mergedAttempt({ pr_merged_at: null }),
          pipelineAttempt(),
        ],
        NOW
      )
    ).toBe("2026-09-30T09:00:00Z");
    expect(oldestUnsyncedMerge([], NOW)).toBeNull();
  });
});

describe("stage joins", () => {
  const MERGE = "m1";
  const INDEX = "i1";
  const HEAD = "h1";
  const REPORT_SHA = "r1";
  const merged = (override: Partial<ManifestPr> = {}) =>
    pr({ state: "MERGED", isDraft: false, mergedAt: "2026-09-30T01:00:00Z", mergeCommit: MERGE, ...override });
  const shard = (conclusion: ShardResult["conclusion"], headSha = HEAD): ShardResult => ({
    conclusion,
    headSha,
    runUrl: "https://github.com/x/runs/1",
    completedAt: "2026-09-30T10:00:00Z",
  });
  const mirrorWithCommit = [mirrorRow({ commit_sha: INDEX })];
  const contains = (pairs: Array<[string, string, boolean]>) =>
    new Map(pairs.map(([a, d, v]) => [containsKey("rulespec-us", a, d), v]));

  it("carries a PR's failing checks, cancellations, reviewers, and merge commit", () => {
    const [attempt] = buildAttempts(
      inputs({
        prs: [pr({ failedChecks: ["validate / validate (us)"], cancelledChecks: 3, requestedReviewers: ["MaxGhenis"], mergeCommit: null })],
      })
    );
    expect(attempt).toMatchObject({
      pr_failed_checks: ["validate / validate (us)"],
      pr_cancelled_checks: 3,
      pr_requested_reviewers: ["MaxGhenis"],
      pr_merge_commit: null,
    });
    const [bare] = buildAttempts(inputs({ prs: [pr()] }));
    expect(bare).not.toHaveProperty("pr_failed_checks");
  });

  it("counts a sync only when the commit it read contains the merge", () => {
    const sync = (pairs: Array<[string, string, boolean]>) =>
      buildAttempts(inputs({ prs: [merged()], mirror: mirrorWithCommit, contains: contains(pairs) }))[0];
    expect(sync([[MERGE, INDEX, true]]).index_status).toBe("indexed");
    // Synced after the merge by the clock, but read an older commit.
    expect(sync([[MERGE, INDEX, false]])).toMatchObject({ synced_at: null, index_status: null });
    // Unknown ancestry falls back to the clock.
    expect(sync([]).index_status).toBe("indexed");
    expect(buildMirrorIndex(mirrorWithCommit).repoCommit.get("rulespec-us")).toBe(INDEX);
  });

  it("times the merge's first index sync from the sync runs, keeping a stored one", () => {
    const syncs = [
      { created_at: "2026-09-30T00:30:00Z", updated_at: "2026-09-30T00:40:00Z" },
      { created_at: "2026-09-30T06:00:00Z", updated_at: "2026-09-30T06:17:00Z" },
      { created_at: "2026-09-30T02:00:00Z", updated_at: "2026-09-30T02:12:00Z" },
    ];
    expect(firstSyncAfter(syncs, "2026-09-30T01:00:00Z")).toBe("2026-09-30T02:12:00Z");
    expect(firstSyncAfter(syncs, "2026-09-30T07:00:00Z")).toBeNull();
    // Sync runs are listed from the oldest indexed (or recent) merge with no first sync recorded.
    const prs = [
      merged({ number: 1, mergedAt: "2026-09-01T00:00:00Z" }),
      merged({ number: 2, mergedAt: "2026-09-02T00:00:00Z" }),
      merged({ number: 3, mergedAt: "2026-08-01T00:00:00Z", baseRefName: "codex/x" }),
      merged({ number: 4, mergedAt: "2026-09-28T00:00:00Z" }),
      merged({ number: 5, mergedAt: "2026-08-15T00:00:00Z" }),
    ];
    const previous = new Map([
      ["a", { pr_repo: "rulespec-us", pr_number: 1, synced_at: "S", indexed_at: "I" }],
      ["b", { pr_repo: "rulespec-us", pr_number: 2, synced_at: "S" }],
    ]);
    expect(syncWindowStart(prs, previous, NOW)).toBe("2026-09-02T00:00:00Z");
    // Never indexed and not recent (number 5): it does not hold the window open.
    expect(syncWindowStart(prs, new Map(), NOW)).toBe("2026-09-28T00:00:00Z");
    expect(syncWindowStart([pr()], new Map(), NOW)).toBeNull();
    const build = (override: Partial<CollectInputs>) =>
      buildAttempts(inputs({ prs: [merged()], mirror: [mirrorRow()], ...override }))[0];
    expect(build({ syncRuns: syncs })).toMatchObject({ synced_at: "2026-09-30T06:17:00Z", indexed_at: "2026-09-30T02:12:00Z" });
    expect(build({ syncRuns: syncs, previous: new Map([["501", { synced_at: "S", indexed_at: "I" }]]) }).indexed_at).toBe("I");
    // No sync runs read: nothing to time it by.
    expect(build({})).not.toHaveProperty("indexed_at");
    // Not indexed: no first sync either.
    expect(build({ syncRuns: syncs, mirror: [] })).not.toHaveProperty("indexed_at");
  });

  it("records the merge's first tests on main from its merge commit's shard: start, end, and result", () => {
    const shardRun = (completedAt: string, conclusion: "success" | "failure" = "success", startedAt: string | null = "2026-09-30T01:05:00Z") => ({
      startedAt,
      completedAt,
      conclusion,
    });
    const atMerge = (shards: Array<[string, ReturnType<typeof shardRun>]>) =>
      new Map([[mergeValidationKey("rulespec-us", MERGE), new Map(shards)]]);
    const build = (override: Partial<CollectInputs>) => buildAttempts(inputs({ prs: [merged()], ...override }))[0];
    expect(build({ mergeValidation: atMerge([["us", shardRun("2026-09-30T01:20:00Z")], ["us-az", shardRun("X")]]) })).toMatchObject({
      tests_first_at: "2026-09-30T01:20:00Z",
      tests_first_started_at: "2026-09-30T01:05:00Z",
      tests_first_status: "pass",
    });
    expect(build({ mergeValidation: atMerge([["", shardRun("2026-09-30T01:25:00Z", "failure", null)]]) })).toMatchObject({
      tests_first_at: "2026-09-30T01:25:00Z",
      tests_first_started_at: null,
      tests_first_status: "fail",
    });
    // A sharded repo whose shard for the module did not finish at the merge.
    expect(build({ mergeValidation: atMerge([["", shardRun("A")], ["us-az", shardRun("X")]]) })).not.toHaveProperty("tests_first_at");
    // A full record is kept; one from before the start and result were kept waits for them.
    expect(build({ previous: new Map([["501", { tests_first_at: "T", tests_first_started_at: "S", tests_first_status: "fail" as const }]]) }))
      .toMatchObject({ tests_first_at: "T", tests_first_started_at: "S", tests_first_status: "fail" });
    const early = build({ previous: new Map([["501", { tests_first_at: "T" }]]) });
    expect(early.tests_first_at).toBe("T");
    expect(early).not.toHaveProperty("tests_first_status");
    expect(buildAttempts(inputs({ prs: [merged({ baseRefName: "codex/x" })], mergeValidation: atMerge([["us", shardRun("Y")]]) }))[0])
      .not.toHaveProperty("tests_first_at");
  });

  it("looks up each default-branch merge's own validation until it is recorded, newest first", () => {
    const prs = [
      merged({ number: 1, mergeCommit: "a", mergedAt: "2026-09-01T00:00:00Z" }),
      merged({ number: 2, mergeCommit: "b", mergedAt: "2026-09-03T00:00:00Z" }),
      merged({ number: 3, mergeCommit: "c", mergedAt: "2026-09-02T00:00:00Z" }),
      merged({ number: 4, mergeCommit: "d", baseRefName: "codex/x" }),
      merged({ number: 5, mergeCommit: null }),
      pr({ number: 6 }),
    ];
    const previous = new Map([["7", { pr_repo: "rulespec-us", pr_merge_commit: "c", tests_first_at: "T" }]]);
    expect(mergeValidationLookups(prs, previous, 10)).toEqual([
      { repo: "rulespec-us", commit: "b" },
      { repo: "rulespec-us", commit: "a" },
    ]);
    expect(mergeValidationLookups(prs, previous, 1)).toHaveLength(1);
    // Once start and result are kept, a merge recorded without them is read once more.
    expect(mergeValidationLookups(prs, previous, 10, { detail: true }).map((l) => l.commit)).toEqual(["b", "c", "a"]);
    const full = new Map([["7", { pr_repo: "rulespec-us", pr_merge_commit: "c", tests_first_at: "T", tests_first_status: "pass" as const }]]);
    expect(mergeValidationLookups(prs, full, 10, { detail: true }).map((l) => l.commit)).toEqual(["b", "a"]);
  });

  it("takes tests from the module's jurisdiction shard on a commit with the merge", () => {
    const tests = (
      shards: Array<[string, ShardResult]>,
      pairs: Array<[string, string, boolean]>,
      waivers?: Map<string, Set<string>>
    ) =>
      buildAttempts(
        inputs({
          prs: [merged()],
          mirror: mirrorWithCommit,
          contains: contains([[MERGE, INDEX, true], ...pairs]),
          validation: new Map([["rulespec-us", new Map(shards)]]),
          waivers,
        })
      )[0];
    expect(tests([["us", shard("success")]], [[MERGE, HEAD, true]])).toMatchObject({
      tests_status: "pass",
      tests_run_url: "https://github.com/x/runs/1",
      tests_checked_at: "2026-09-30T10:00:00Z",
    });
    expect(tests([["us", shard("failure")]], [[MERGE, HEAD, true]]).tests_status).toBe("fail");
    expect(tests([["us", shard("success")]], [[MERGE, HEAD, false]]).tests_status).toBeUndefined();
    // An unsharded repo's single validate job stands in; a sharded repo's aggregate never does.
    expect(tests([["", shard("success")]], [[MERGE, HEAD, true]]).tests_status).toBe("pass");
    expect(tests([["", shard("success")], ["us-az", shard("success")]], [[MERGE, HEAD, true]]).tests_status).toBeUndefined();
    const waived = new Map([["rulespec-us", new Set(["us/regulations/42-cfr/457/800.yaml"])]]);
    expect(tests([["us", shard("success")]], [[MERGE, HEAD, true]], waived).tests_status).toBe("waived");
  });

  it("keeps an oracle verdict current only if its report compared the merge", () => {
    const verdicts = oracleVerdicts([
      {
        name: "axiom-policyengine-us-x.json",
        report: {
          aggregates: [{ concept: "us:regulations/42-cfr/457/800#out", mismatch_count: 0 }],
          provenance: { generated_at: "2026-09-20T00:00:00Z", rulespecs: [{ sha: REPORT_SHA }] },
        },
      },
    ]);
    const oracle = (pairs: Array<[string, string, boolean]>, previous = new Map()) =>
      buildAttempts(
        inputs({
          prs: [merged()],
          mirror: mirrorWithCommit,
          contains: contains([[MERGE, INDEX, true], ...pairs]),
          oracle: pairs.length ? verdicts : undefined,
          previous,
        })
      )[0];
    expect(oracle([[MERGE, REPORT_SHA, true]])).toMatchObject({
      oracle_status: "match",
      oracle_engine: "policyengine",
      oracle_report: "axiom-policyengine-us-x.json",
      oracle_checked_at: "2026-09-20T00:00:00Z",
    });
    expect(oracle([[MERGE, REPORT_SHA, false]]).oracle_status).toBe("stale");
    // A report without a recorded commit (EUROMOD/UKMOD) is current when generated after the merge.
    const unpinned = (generatedAt: string) =>
      buildAttempts(
        inputs({
          prs: [merged()],
          mirror: mirrorWithCommit,
          contains: contains([[MERGE, INDEX, true]]),
          oracle: oracleVerdicts([
            {
              name: "axiom-euromod-uk-x.json",
              report: {
                aggregates: [{ concept: "us:regulations/42-cfr/457/800#out", mismatch_count: 0 }],
                provenance: { generated_at: generatedAt, rulespecs: [{}] },
              },
            },
          ]),
        })
      )[0];
    expect(unpinned("2026-09-30T02:00:00Z")).toMatchObject({ oracle_status: "match", oracle_engine: "euromod" });
    expect(unpinned("2026-09-29T00:00:00Z").oracle_status).toBe("stale");
    // A re-emission is stale however recent its stamp or commit.
    const reemitted = buildAttempts(
      inputs({
        prs: [merged()],
        mirror: mirrorWithCommit,
        contains: contains([[MERGE, INDEX, true], [MERGE, REPORT_SHA, true]]),
        oracle: oracleVerdicts([
          {
            name: "axiom-euromod-uk-x.json",
            report: {
              aggregates: [{ concept: "us:regulations/42-cfr/457/800#out", mismatch_count: 0 }],
              provenance: { generated_at: "2026-09-30T02:00:00Z", rulespecs: [{ sha: REPORT_SHA }], reemitted_report: true },
            },
          },
        ]),
      })
    )[0];
    expect(reemitted.oracle_status).toBe("stale");
    // Between refreshes the previous verdict stays.
    const kept = oracle([], new Map([["501", { oracle_status: "disagree" as const, oracle_engine: "taxsim" }]]));
    expect(kept).toMatchObject({ oracle_status: "disagree", oracle_engine: "taxsim", oracle_report: null });
    expect(oracle([]).oracle_status).toBeUndefined();
  });

  it("reads the modules a pending ledger lists, in both repo layouts", () => {
    const pending = pendingOracleModules({
      version: 1,
      ceiling: 3,
      entries: [
        { legal_id: "us:regulations/42-cfr/457/800#out", source: "bulk", since: "2026-11-01" },
        { legal_id: "us:regulations/42-cfr/457/800#other", source: "manual", since: "2026-11-01" },
        { legal_id: "us-hi:policies/income_tax/x#y", source: "bulk", since: "2026-11-01" },
        { legal_id: 7 },
        "not an entry",
      ],
    });
    expect([...pending].sort()).toEqual([
      "policies/income_tax/x.yaml",
      "regulations/42-cfr/457/800.yaml",
      "us-hi/policies/income_tax/x.yaml",
      "us/regulations/42-cfr/457/800.yaml",
    ]);
    expect(pendingOracleModules(null).size).toBe(0);
    expect(pendingOracleModules({ entries: "nope" }).size).toBe(0);
  });

  it("marks a merged module pending when no report compares it and its repo's ledger lists it", () => {
    const listed = new Map([["rulespec-us", new Set(["us/regulations/42-cfr/457/800.yaml"])]]);
    const empty = new Map([["rulespec-us", new Set<string>()]]);
    const verdicts = oracleVerdicts([
      {
        name: "axiom-policyengine-us-x.json",
        report: {
          aggregates: [{ concept: "us:regulations/42-cfr/457/800#out", mismatch_count: 0 }],
          provenance: { generated_at: "2026-09-20T00:00:00Z", rulespecs: [{ sha: REPORT_SHA }] },
        },
      },
    ]);
    const build = (overrides: Partial<CollectInputs>) =>
      buildAttempts(
        inputs({ prs: [merged()], mirror: mirrorWithCommit, contains: contains([[MERGE, INDEX, true], [MERGE, REPORT_SHA, true]]), ...overrides })
      )[0];
    // Between oracle refreshes, and at one with no report on the module.
    expect(build({ oraclePending: listed })).toMatchObject({ oracle_status: "pending" });
    expect(build({ oraclePending: listed }).oracle_report).toBeUndefined();
    expect(build({ oraclePending: listed, oracle: new Map() }).oracle_status).toBe("pending");
    // A report on the module wins over the ledger, read this pass or carried.
    expect(build({ oraclePending: listed, oracle: verdicts }).oracle_status).toBe("match");
    expect(
      build({ oraclePending: listed, previous: new Map([["501", { oracle_status: "disagree" as const, oracle_engine: "taxsim" }]]) }).oracle_status
    ).toBe("disagree");
    // A ledger that no longer lists the module clears a stored pending; a ledger not read keeps it.
    const stored = new Map([["501", { oracle_status: "pending" as const }]]);
    expect(build({ oraclePending: empty, previous: stored }).oracle_status).toBeUndefined();
    expect(build({ previous: stored }).oracle_status).toBe("pending");
    expect(build({}).oracle_status).toBeUndefined();
    // An open PR has no oracle state.
    expect(buildAttempts(inputs({ prs: [pr()], oraclePending: listed }))[0].oracle_status).toBeUndefined();
  });

  it("lists the ancestry checks the joins need", () => {
    const queries = containmentQueries(
      [
        merged(),
        merged({ number: 2, mergeCommit: null }),
        merged({ number: 3, baseRefName: "codex/x" }),
        pr({ number: 4 }),
      ],
      mirrorWithCommit,
      new Map([["rulespec-us", new Map([["us", shard("success")]])]]),
      oracleVerdicts([
        {
          name: "axiom-policyengine-us-x.json",
          report: {
            aggregates: [{ concept: "us:regulations/42-cfr/457/800#out" }],
            provenance: { rulespecs: [{ sha: REPORT_SHA }] },
          },
        },
      ])
    );
    expect(queries.map((q) => q.descendant).sort()).toEqual([HEAD, INDEX, REPORT_SHA]);
    expect(queries.every((q) => q.ancestor === MERGE)).toBe(true);
    expect(containmentQueries([merged({ title: "Unrelated" })], [], new Map())).toEqual([]);
  });
});

describe("waivers and oracle reports", () => {
  it("reads active validation waivers", () => {
    expect(
      [...activeWaivers({
        validate_failures: {
          "us/a.yaml": { active: { fingerprint: "x" } },
          "us/b.yaml": { pending: { fingerprint: "y" } },
          "us/c.yaml": null,
        },
      })]
    ).toEqual(["us/a.yaml"]);
    expect(activeWaivers(null).size).toBe(0);
    expect(activeWaivers({ validate_failures: "nope" }).size).toBe(0);
  });

  it("maps an oracle concept to its module in either repo layout", () => {
    expect(conceptModuleKeys("us-az:policies/des/faa5/x#out")).toEqual([
      "rulespec-us:us-az/policies/des/faa5/x.yaml",
      "rulespec-us:policies/des/faa5/x.yaml",
    ]);
    expect(conceptModuleKeys("ca:statutes/1")).toEqual(["rulespec-ca:ca/statutes/1.yaml", "rulespec-ca:statutes/1.yaml"]);
    expect(conceptModuleKeys("not a concept")).toEqual([]);
  });

  it("keeps each module's worst verdict across reports", () => {
    const verdicts = oracleVerdicts([
      {
        name: "axiom-policyengine-az-snap.json",
        report: {
          aggregates: [{ concept: "us:statutes/7/2014/u#snap_benefit" }, { concept: "us:statutes/7/2014/o#snap_eligible" }],
          summary: {
            mismatches_by_concept: [{ value: "us:statutes/7/2014/u#snap_benefit", count: 3 }, { value: "us:statutes/7/2015/f#x", count: 1 }],
            dispositioned: { counts: { axiom_encoding_gap: 0, unexplained: 0, upstream_engine_gap: 4 } },
          },
          provenance: { rulespecs: [{ sha: "a" }], generated_at: "G" },
        },
      },
      {
        name: "axiom-taxsim-us-tax.json",
        report: {
          aggregates: [{ concept: "us:statutes/7/2014/o#snap_eligible", mismatch_count: 2 }],
          summary: { dispositioned: { counts: { unexplained: 2 } } },
        },
      },
      { name: "weird.json", report: { aggregates: [{ concept: "us:statutes/9#x", mismatch_count: 1 }, {}] } },
    ]);
    expect(verdicts.get("rulespec-us:us/statutes/7/2014/u.yaml")).toMatchObject({ status: "explained", engine: "policyengine", rulespecSha: "a", generatedAt: "G" });
    expect(verdicts.get("rulespec-us:us/statutes/7/2014/o.yaml")).toMatchObject({ status: "disagree", engine: "taxsim", rulespecSha: null });
    expect(verdicts.get("rulespec-us:us/statutes/7/2015/f.yaml")?.status).toBe("explained");
    // No dispositions recorded: a mismatch is unexplained.
    expect(verdicts.get("rulespec-us:us/statutes/9.yaml")).toMatchObject({ status: "disagree", engine: "oracle" });
    expect(verdicts.get("rulespec-us:us/statutes/9.yaml")?.reemitted).toBe(false);
  });

  it("prefers a real run over a re-emission, whatever their verdicts", () => {
    const report = (name: string, mismatch: number, reemitted: boolean) => ({
      name,
      report: {
        aggregates: [{ concept: "us:statutes/1#x", mismatch_count: mismatch }],
        provenance: { reemitted_report: reemitted },
      },
    });
    const key = "rulespec-us:us/statutes/1.yaml";
    expect(oracleVerdicts([report("axiom-a-real.json", 0, false), report("axiom-b-re.json", 5, true)]).get(key))
      .toMatchObject({ report: "axiom-a-real.json", status: "match" });
    expect(oracleVerdicts([report("axiom-b-re.json", 5, true), report("axiom-a-real.json", 0, false)]).get(key))
      .toMatchObject({ report: "axiom-a-real.json", status: "match" });
  });
});

describe("run details", () => {
  const encodeJob = (steps: Array<{ conclusion: string | null; started_at?: string }>) => ({
    name: "Queue protected signed RuleSpec re-encode",
    steps,
  });
  const budget = { name: "Enforce failed-attempt budget", steps: [{ conclusion: "success", started_at: "2026-09-30T00:00:10Z" }] };

  it("reads when encoding started and how far a cancelled run got", () => {
    const none = { setup: null, encode: null, publish: null };
    expect(parseRunJobs([budget, encodeJob([{ conclusion: "success", started_at: "2026-09-30T01:00:00Z" }, { conclusion: "skipped" }])], "success"))
      .toMatchObject({ encodeStartedAt: "2026-09-30T01:00:00Z", cancelStage: null });
    expect(parseRunJobs([budget, encodeJob([])], "cancelled")).toEqual({ encodeStartedAt: null, cancelStage: "approval", phases: none, prRequested: null });
    expect(parseRunJobs([budget, encodeJob([{ conclusion: "cancelled", started_at: "2026-09-30T01:00:00Z" }])], "cancelled"))
      .toMatchObject({ encodeStartedAt: "2026-09-30T01:00:00Z", cancelStage: "running" });
    expect(parseRunJobs([budget], "cancelled")).toEqual({ encodeStartedAt: null, cancelStage: "before_job", phases: none, prRequested: null });
    expect(parseRunJobs([{ name: "build", steps: null }], "failure")).toEqual({ encodeStartedAt: null, cancelStage: null, phases: none, prRequested: null });
  });

  const recordJob = (tag: string | null, conclusion = "success") => ({
    name: "Record dispatch",
    conclusion,
    steps: [
      { name: "Checkout axiom-encode for the dispatch record", conclusion: "success", started_at: "2026-09-30T00:00:05Z" },
      { name: "Write dispatch record", conclusion: "success", started_at: "2026-09-30T00:00:06Z" },
      ...(tag === null ? [] : [{ name: `Upload dispatch record: ${tag}`, conclusion: "success", started_at: "2026-09-30T00:00:07Z" }]),
    ],
  });

  it("reads what the dispatch asked for from the record job's step name", () => {
    expect(parseDispatchTag("kind=repair open_pr=true pr_base_branch=main repair_run_id=35160240952")).toEqual({
      kind: "repair",
      open_pr: true,
      pr_base_branch: "main",
      repair_run_id: "35160240952",
    });
    expect(parseDispatchTag("kind=adhoc open_pr=false pr_base_branch=release/2026.11 repair_run_id=none")).toEqual({
      kind: "adhoc",
      open_pr: false,
      pr_base_branch: "release/2026.11",
      repair_run_id: null,
    });
    // A value the record marks invalid, or a kind this reader does not know, is null; so is a later field.
    expect(parseDispatchTag("kind=other open_pr=invalid pr_base_branch=invalid repair_run_id=abc new_field=1")).toBeNull();
    expect(parseDispatchTag("kind=queue")).toEqual({ kind: "queue", open_pr: null, pr_base_branch: null, repair_run_id: null });
    // The record step failed: the name carries no tag.
    expect(parseDispatchTag("")).toBeNull();

    const ran = encodeJob([{ conclusion: "success", started_at: "2026-09-30T01:00:00Z" }]);
    const detail = parseRunJobs([budget, recordJob("kind=queue open_pr=true pr_base_branch=main repair_run_id=none"), ran], "success");
    expect(detail.dispatch).toEqual({ kind: "queue", open_pr: true, pr_base_branch: "main", repair_run_id: null });
    expect(detail.encodeStartedAt).toBe("2026-09-30T01:00:00Z");
    expect(runDetailFields(detail, "2026-09-30T02:00:00Z")).toMatchObject({ dispatch_record: { kind: "queue" } });
    // A run before the record job, and one whose tag is empty: no record, and no field written.
    expect(parseRunJobs([budget, ran], "success")).not.toHaveProperty("dispatch");
    expect(parseRunJobs([budget, recordJob(""), ran], "success")).not.toHaveProperty("dispatch");
    expect(parseRunJobs([budget, recordJob(null), ran], "success")).not.toHaveProperty("dispatch");
    expect(runDetailFields(parseRunJobs([budget, ran], "success"), "2026-09-30T02:00:00Z")).not.toHaveProperty("dispatch_record");
  });

  it("never takes the record job for the encode job", () => {
    const tag = "kind=adhoc open_pr=true pr_base_branch=main repair_run_id=none";
    const none = { setup: null, encode: null, publish: null };
    // Cancelled before the encode job existed: the record job ran its steps, the run did not.
    expect(parseRunJobs([recordJob(tag), budget], "cancelled")).toMatchObject({ encodeStartedAt: null, cancelStage: "before_job", phases: none });
    expect(parseRunJobs([recordJob(tag)], "failure")).toMatchObject({ encodeStartedAt: null, phases: none });
    // An encode job under another name is still found after it.
    expect(parseRunJobs([recordJob(tag), { name: "encode", steps: [{ conclusion: "success", started_at: "2026-09-30T01:00:00Z" }] }], "failure").encodeStartedAt).toBe(
      "2026-09-30T01:00:00Z"
    );
  });

  it("reads a run whose protected jobs both skipped as skipped, though its record job makes the run pass", () => {
    const tag = "kind=adhoc open_pr=true pr_base_branch=main repair_run_id=none";
    const skippedJob = (name: string) => ({ name, conclusion: "skipped", steps: [] });
    const both = [skippedJob("Enforce failed-attempt budget"), recordJob(tag), skippedJob("Queue protected signed RuleSpec re-encode")];
    const detail = parseRunJobs(both, "success");
    expect(detail).toMatchObject({ skipped: true, prRequested: null, encodeStartedAt: null, dispatch: { kind: "adhoc" } });
    expect(parseRunJobs([recordJob(tag)], "success")).toMatchObject({ skipped: true, prRequested: null });
    // A run that encoded, and a run from before the record job, are not skipped.
    const ran = encodeJob([{ conclusion: "success", started_at: "2026-09-30T01:00:00Z" }]);
    expect(parseRunJobs([budget, recordJob(tag), ran], "success")).not.toHaveProperty("skipped");
    expect(parseRunJobs([budget, ran], "success")).toMatchObject({ prRequested: true });
    expect(parseRunJobs([], "success")).not.toHaveProperty("skipped");

    // The attempt reads skipped, not "passed with no PR", this pass and the ones after it.
    const passed = run({ conclusion: "success" });
    const [fresh] = buildAttempts(inputs({ runs: [passed], runDetails: new Map([["501", detail]]) }));
    expect(fresh).toMatchObject({ run_conclusion: "skipped", dispatch_record: { kind: "adhoc", open_pr: true } });
    expect(fresh.pr_requested).toBeNull();
    const stored = new Map([["501", { jobs_checked_at: fresh.jobs_checked_at, run_conclusion: "skipped", dispatch_record: fresh.dispatch_record }]]);
    const [later] = buildAttempts(inputs({ runs: [passed], previous: stored }));
    expect(later).toMatchObject({ run_conclusion: "skipped", dispatch_record: { kind: "adhoc" } });
    // Its jobs are not read again to learn whether it asked for a PR: it has no answer.
    expect(runDetailLookups([passed], stored, 10, { prRequest: true })).toEqual([]);
    expect(runDetailLookups([passed], new Map([["501", { jobs_checked_at: fresh.jobs_checked_at, run_conclusion: "success" }]]), 10, { prRequest: true })).toHaveLength(1);
    // A run that passed keeps its conclusion.
    const [kept] = buildAttempts(inputs({ runs: [passed], previous: new Map([["501", { jobs_checked_at: fresh.jobs_checked_at, run_conclusion: "success" }]]) }));
    expect(kept.run_conclusion).toBe("success");
    expect(kept.dispatch_record).toBeUndefined();
  });

  it("splits the encode job into setup, the encode step, and publishing", () => {
    const step = (name: string, from: string, to: string, conclusion = "success") => ({
      name,
      conclusion,
      started_at: `2026-10-01T21:${from}Z`,
      completed_at: `2026-10-01T21:${to}Z`,
    });
    const setup = [step("Set up job", "20:27", "20:29"), step("Checkout axiom-corpus", "20:50", "27:08")];
    const encode = step("Encode, review, validate, and apply", "29:04", "50:19");
    const publish = [
      step("Summarize model spend", "50:19", "50:19"),
      step("Verify generated provenance", "50:19", "50:37"),
      step("Push lane branch and open draft pull request", "50:48", "50:52"),
      step("Package failed re-encode diagnostics", "50:52", "50:52", "skipped"),
      step("Post Checkout axiom-corpus", "50:58", "50:59"),
      step("Complete job", "50:59", "51:30"),
    ];
    expect(jobPhases([...setup, encode, ...publish])).toEqual({ setup: 517, encode: 1275, publish: 33 });
    // A failed encode step: its failure bundle is not publishing.
    expect(
      jobPhases([
        ...setup,
        { ...encode, conclusion: "failure" },
        step("Package failed re-encode diagnostics", "50:20", "50:40"),
        step("Upload failed re-encode diagnostics", "50:40", "50:45"),
      ])
    ).toEqual({ setup: 517, encode: 1275, publish: null });
    // Stopped in setup: the time it ran, and nothing after.
    expect(jobPhases([step("Set up job", "20:27", "20:29"), step("Verify immutable checkout identities", "20:29", "20:31", "failure")]))
      .toEqual({ setup: 4, encode: null, publish: null });
    expect(jobPhases([{ name: "Set up job", conclusion: "skipped" }])).toEqual({ setup: null, encode: null, publish: null });
    // From encoder 0.2.2218 the lanes run the encode loop after the encode step.
    expect(
      jobPhases([
        ...setup,
        step("Encode, review, validate, and apply", "29:04", "29:12"),
        step("Apply prepared signature 1", "29:12", "41:10"),
        step("Apply prepared signature 2", "41:10", "41:10", "skipped"),
        step("Verify generated provenance", "41:10", "41:30"),
        step("Push lane branch and open draft pull request", "41:40", "41:44"),
      ])
    ).toEqual({ setup: 517, encode: 726, publish: 34 });
  });

  it("reads each finished run's jobs once, cancelled runs first", () => {
    const runs = [
      run({ id: 1, conclusion: "success", created_at: "2026-09-29T00:00:00Z" }),
      run({ id: 2, conclusion: "cancelled", created_at: "2026-09-01T00:00:00Z" }),
      run({ id: 3, conclusion: "failure", created_at: "2026-09-30T00:00:00Z" }),
      run({ id: 4, status: "waiting", conclusion: null }),
      run({ id: 5, conclusion: "cancelled" }),
    ];
    const previous = new Map([["5", { jobs_checked_at: "2026-09-30T00:00:00Z" }]]);
    expect(runDetailLookups(runs, previous, 10).map((r) => r.id)).toEqual([2, 3, 1]);
    expect(runDetailLookups(runs, previous, 1).map((r) => r.id)).toEqual([2]);
    // Once step times are recorded, runs read before them are read once more, last.
    expect(runDetailLookups(runs, previous, 10, { steps: true }).map((r) => r.id)).toEqual([2, 3, 1, 5]);
    const stepsRead = new Map([["5", { jobs_checked_at: "T", steps_read_at: "T" }]]);
    expect(runDetailLookups(runs, stepsRead, 10, { steps: true }).map((r) => r.id)).toEqual([2, 3, 1]);
    // An early run named after no citation is read only once a collection has stored it.
    const unnamed = run({ id: 6, conclusion: "cancelled", display_title: "Targeted signed RuleSpec re-encode" });
    expect(runDetailLookups([unnamed, ...runs], previous, 10).map((r) => r.id)).toEqual([2, 3, 1]);
    expect(runDetailLookups([unnamed], new Map([["6", { citation: "us/x" }]]), 10).map((r) => r.id)).toEqual([6]);
  });

  it("records the dispatcher and run detail, fresh or carried from the previous collection", () => {
    const [fresh] = buildAttempts(
      inputs({
        runs: [run({ conclusion: "cancelled", triggering_actor: "PavelMakarchuk" })],
        runDetails: new Map([
          ["501", { encodeStartedAt: null, cancelStage: "approval" as const, phases: { setup: 240, encode: 600, publish: null } }],
        ]),
      })
    );
    expect(fresh).toMatchObject({
      dispatched_by: "PavelMakarchuk",
      cancel_stage: "approval",
      encode_started_at: null,
      jobs_checked_at: "2026-09-30T12:00:00.000Z",
      setup_seconds: 240,
      encode_seconds: 600,
      publish_seconds: null,
      steps_read_at: "2026-09-30T12:00:00.000Z",
    });
    const [carried] = buildAttempts(
      inputs({
        previous: new Map([
          ["501", { jobs_checked_at: "T", cancel_stage: "running" as const, encode_started_at: "S", steps_read_at: "T", setup_seconds: 5, encode_seconds: 6, publish_seconds: 7 }],
        ]),
      })
    );
    expect(carried).toMatchObject({
      cancel_stage: "running",
      encode_started_at: "S",
      jobs_checked_at: "T",
      dispatched_by: null,
      setup_seconds: 5,
      encode_seconds: 6,
      publish_seconds: 7,
      steps_read_at: "T",
    });
    // Read before step times were recorded: none to carry.
    const [early] = buildAttempts(inputs({ previous: new Map([["501", { jobs_checked_at: "T" }]]) }));
    expect(early).not.toHaveProperty("steps_read_at");
    const [unread] = buildAttempts(inputs());
    expect(unread).not.toHaveProperty("jobs_checked_at");
  });
});

describe("encoder versions", () => {
  it("records the encoder commit and its version, reading each commit once", () => {
    const previous = new Map([["400", { encoder_sha: "aaa", encoder_version: "0.2.2079" }]]);
    const runs = [run({ id: 501, head_sha: "aaa" }), run({ id: 502, head_sha: "bbb" }), run({ id: 503 })];
    expect(versionLookups(runs, previous)).toEqual(["bbb"]);
    const attempts = buildAttempts(
      inputs({ runs, previous, encoderVersions: new Map([["bbb", "0.2.2080"]]) })
    );
    expect(attempts.map((a) => [a.id, a.encoder_sha, a.encoder_version])).toEqual([
      ["501", "aaa", "0.2.2079"],
      ["502", "bbb", "0.2.2080"],
      ["503", undefined, undefined],
    ]);
    // A run listing without the commit keeps the stored one.
    const kept = buildAttempts(
      inputs({ runs: [run({ id: 400 })], previous, encoderVersions: new Map() })
    );
    expect(kept[0]).toMatchObject({ encoder_sha: "aaa", encoder_version: "0.2.2079" });
    const unknown = buildAttempts(inputs({ runs: [run({ id: 504, head_sha: "ccc" })] }));
    expect(unknown[0]).toMatchObject({ encoder_sha: "ccc", encoder_version: null });
  });

  it("reads the package version from pyproject.toml", () => {
    expect(parseVersion('[project]\nname = "axiom-encode"\nversion = "0.2.2080"\n')).toBe("0.2.2080");
    expect(parseVersion("[project]\nname = \"x\"")).toBeNull();
  });
});

describe("PR check errors", () => {
  const log = (...lines: string[]) =>
    lines.map((line, i) => `2026-08-31T11:10:${String(i).padStart(2, "0")}.0000000Z ${line}`).join("\n");

  it("quotes an explicit error annotation", () => {
    expect(
      checkErrorFromLog(log("##[group]Run tests", "##[endgroup]", "##[error]\u001b[31mschema check failed: bad field\u001b[0m", "##[error]Process completed with exit code 1."))
    ).toBe("schema check failed: bad field");
  });

  it("otherwise quotes what the failing step printed before Actions' exit line", () => {
    expect(
      checkErrorFromLog(
        log(
          "##[group]Run set -euo pipefail",
          "  CARGO_HOME: /home/runner/.cargo",
          "##[endgroup]",
          "Manual RuleSpec changes are not allowed.",
          "- a/b.json validation_execution.axiom_encode does not match the running pinned encoder",
          "",
          "##[error]Process completed with exit code 1."
        )
      )
    ).toBe(
      "Manual RuleSpec changes are not allowed. - a/b.json validation_execution.axiom_encode does not match the running pinned encoder"
    );
    const long = log("##[endgroup]", "one", "two", "three", "four", "five: the cause", "##[error]Process completed with exit code 2.");
    expect(checkErrorFromLog(long)).toBe("four five: the cause");
    expect(checkErrorFromLog(log("##[endgroup]", "x".repeat(1500), "##[error]Process completed with exit code 1."))).toHaveLength(1000);
  });

  it("names a cancelled job, a step that printed nothing, and a log with no failure", () => {
    expect(checkErrorFromLog(log("##[error]The operation was canceled."))).toBe(
      "Cancelled before it finished (a timeout or a newer run)"
    );
    expect(checkErrorFromLog(log("##[endgroup]", "##[error]Process completed with exit code 3."))).toBe(
      "Process completed with exit code 3."
    );
    expect(checkErrorFromLog(log("all good"))).toBeNull();
  });

  it("reads each open PR's first failing job once, newest PR first", () => {
    const failing = (number: number, id: number, createdAt: string, state: ManifestPr["state"] = "OPEN") =>
      pr({ number, createdAt, state, failedJobs: [{ name: "validate / validate (dk)", id }] });
    const previous = new Map([
      ["x", { pr_check_job_id: 10, pr_check_error: "read before" }],
      ["y", { pr_check_job_id: 11, pr_check_error: null }],
    ]);
    const prs = [
      failing(1, 10, "2026-09-01T00:00:00Z"),
      failing(2, 11, "2026-09-02T00:00:00Z"),
      failing(3, 12, "2026-09-03T00:00:00Z"),
      failing(4, 12, "2026-09-04T00:00:00Z"),
      failing(5, 13, "2026-09-05T00:00:00Z", "MERGED"),
      pr({ number: 6, failedJobs: [] }),
      pr({ number: 7 }),
    ];
    expect(checkErrorLookups(prs, previous, 10)).toEqual([
      { repo: "rulespec-us", jobId: 12 },
      { repo: "rulespec-us", jobId: 11 },
    ]);
    expect(checkErrorLookups(prs, previous, 1)).toHaveLength(1);
  });

  it("stores the error with its job, keeps it while the job is the same, and clears it once the PR is done", () => {
    const failingPr = pr({ failedJobs: [{ name: "validate / validate (us)", id: 77 }] });
    const read = buildAttempts(
      inputs({ prs: [failingPr], checkErrors: new Map([["77", "schema is invalid"]]) })
    );
    expect(read[0]).toMatchObject({ pr_check_job_id: 77, pr_check_error: "schema is invalid" });
    const previous = new Map([["501", { pr_check_job_id: 77, pr_check_error: "schema is invalid" }]]);
    expect(buildAttempts(inputs({ prs: [failingPr], previous }))[0]).toMatchObject({
      pr_check_error: "schema is invalid",
    });
    const rerun = pr({ failedJobs: [{ name: "validate / validate (us)", id: 78 }] });
    expect(buildAttempts(inputs({ prs: [rerun], previous }))[0]).toMatchObject({
      pr_check_job_id: 78,
      pr_check_error: null,
    });
    const merged = pr({ state: "MERGED", mergedAt: "2026-09-30T00:00:00Z", failedJobs: [{ name: "x", id: 79 }] });
    expect(buildAttempts(inputs({ prs: [merged] }))[0]).toMatchObject({ pr_check_job_id: null, pr_check_error: null });
    expect(buildAttempts(inputs({ prs: [pr()] }))[0]).not.toHaveProperty("pr_check_job_id");
  });
});

describe("causes from the failing job's log", () => {
  const log = (...lines: string[]) => lines.map((line) => `2026-09-29T18:04:19.0000000Z ${line}`).join("\n");

  it("quotes the exception a traceback ends in, not the shutdown lines after it", () => {
    expect(
      checkErrorFromLog(
        log(
          "##[endgroup]",
          "Traceback (most recent call last):",
          '  File "x.py", line 1, in <module>',
          "axiom_encode.corpus_resolver.InvalidActiveCorpusSourceError: Active corpus source 'us-ok/statute/68-2355' is repealed",
          "axiom-apply-signer event=shutdown scope=apply_ed25519 signatures=0",
          "##[error]Process completed with exit code 1."
        )
      )
    ).toBe(
      "axiom_encode.corpus_resolver.InvalidActiveCorpusSourceError: Active corpus source 'us-ok/statute/68-2355' is repealed"
    );
  });

  it("re-reads a failure its bundle explained only by the step", () => {
    expect(needsLogRead({ failure_source: "diagnostics", failed_step: "encode_apply" })).toBe(true);
    expect(needsLogRead({ failure_source: "jobs", failed_step: "x / y" })).toBe(true);
    expect(needsLogRead({ failure_source: "diagnostics", encoder_error_rule: "complete-source-unit:tests" })).toBe(false);
    expect(needsLogRead({ failure_source: "diagnostics", encoder_error: "a.yaml: ci: [x-y] z" })).toBe(false);
    expect(needsLogRead({ failure_source: "log", failed_step: "encode_apply" })).toBe(false);
    expect(needsLogRead({ failure_source: "encoder_run" })).toBe(false);
    const previous = new Map([
      ["501", { citation: CITATION, failure_source: "diagnostics", failed_step: "encode_apply" }],
      ["502", { citation: CITATION, failure_source: "log", failed_step: "encode_apply" }],
    ]);
    const runs = [run({ id: 501 }), run({ id: 502, created_at: "2026-09-29T19:00:00Z" })];
    expect(failureLookups(runs, [], previous, NOW, 10).map((r) => r.id)).toEqual([501]);
  });

  it("stores a cause read from the log, and keeps it", () => {
    const detail = {
      source: "log" as const,
      failed_step: "encode_apply",
      error: "ValueError: No local corpus source text found for 'us-ga/x'",
      rule: null,
    };
    const [attempt] = buildAttempts(inputs({ failureDetails: new Map([["501", detail]]) }));
    expect(attempt).toMatchObject({
      failure_source: "log",
      failed_step: "encode_apply",
      encoder_error: "ValueError: No local corpus source text found for 'us-ga/x'",
      encoder_error_rule: null,
    });
    const [kept] = buildAttempts(inputs({ previous: new Map([["501", attempt]]) }));
    expect(kept).toMatchObject({ failure_source: "log", encoder_error: attempt.encoder_error });
  });
});

describe("encoder tries", () => {
  it("keeps each try's model, time, cost, outcome, and first error from the encoder's record", () => {
    const iterations = [
      {
        attempt: 1,
        model: "gpt-6-luna",
        success: false,
        duration_ms: 18226,
        estimated_cost_usd: 0.0096,
        errors: [{ message: "statutes/42/402/q.yaml: ci: Embedded scalar literal: 5", error_type: "validation" }],
      },
      { attempt: 2, model: "gpt-6-sol", success: true, duration_ms: 41164, estimated_cost_usd: 0.25, errors: [] },
      "not a try",
    ];
    expect(encoderTries(encoderRow({ iterations }))).toEqual([
      { attempt: 1, model: "gpt-6-luna", ms: 18226, cost: 0.0096, ok: false, error: "statutes/42/402/q.yaml: ci: Embedded scalar literal: 5" },
      { attempt: 2, model: "gpt-6-sol", ms: 41164, cost: 0.25, ok: true, error: null },
    ]);
    expect(encoderTries(encoderRow({ iterations: null }))).toBeNull();
    expect(encoderTries(encoderRow({ iterations: [] }))).toBeNull();
    // A record with no attempt numbers counts its tries in order.
    expect(encoderTries(encoderRow({ iterations: [{ model: "m" }] }))?.[0]).toMatchObject({ attempt: 1, ms: null, ok: false });
  });

  it("keeps a try's typed checks with their gates, most findings first and bounded", () => {
    const issue = (check: string | null, gate: string) => ({ check, gate, cause: "encoder_output", fingerprint: "f" });
    const iterations = [
      {
        attempt: 1,
        model: "m",
        success: false,
        errors: [
          {
            message: "x.yaml: ci: [complete-source-unit:structure] Source branch (b) is not encoded",
            issue_document: {
              total: 4,
              issues: [
                issue("proof:source-evidence/not-found", "validation"),
                issue("complete-source-unit:structure/branch-unencoded", "ci"),
                issue("complete-source-unit:structure/branch-unencoded", "ci"),
                issue(null, "validation"),
                "not an issue",
              ],
            },
          },
          { message: "second error", issue_document: { issues: [issue("compile:rules-engine/failed", "compile")] } },
          { message: "no document" },
        ],
      },
      { attempt: 2, model: "m", success: true, errors: [] },
    ];
    const tries = encoderTries(encoderRow({ iterations }))!;
    expect(tries[0].checks).toEqual([
      { id: "complete-source-unit:structure/branch-unencoded", gate: "ci", n: 2 },
      { id: "compile:rules-engine/failed", gate: "compile", n: 1 },
      { id: "proof:source-evidence/not-found", gate: "validation", n: 1 },
    ]);
    expect(tries[0].checksMore).toBeUndefined();
    expect(tries[0].error).toContain("[complete-source-unit:structure]");
    // A try with no typed check keeps no list.
    expect(tries[1]).not.toHaveProperty("checks");
    // More checks than the limit: the list stops there and says how many it left out.
    const many = Array.from({ length: TRY_CHECKS_MAX + 3 }, (_, index) => issue(`family:rule/site-${String(index).padStart(2, "0")}`, "ci"));
    const bounded = encoderTries(encoderRow({ iterations: [{ success: false, errors: [{ message: "m", issue_document: { issues: many } }] }] }))![0];
    expect(bounded.checks).toHaveLength(TRY_CHECKS_MAX);
    expect(bounded.checksMore).toBe(3);
  });

  it("puts the matched encoder record's tries on the attempt", () => {
    const [attempt] = buildAttempts(
      inputs({ encoderRuns: [encoderRow({ iterations: [{ attempt: 1, model: "m", duration_ms: 5 }] })] })
    );
    expect(attempt.tries).toEqual([{ attempt: 1, model: "m", ms: 5, cost: null, ok: false, error: null }]);
    // Written as null, so a run that loses a wrongly joined record loses its tries too.
    const [unmatched] = buildAttempts(inputs());
    expect(unmatched.tries).toBeNull();
  });

  it("keeps a timed try's start, whole time, and phases, with a check phase's time by tool", () => {
    const iterations = [
      {
        attempt: 1,
        model: "m",
        duration_ms: 40_000,
        started_at: "2026-10-07T15:21:07.200Z",
        finished_at: "2026-10-07T15:23:47.200Z",
        wall_duration_ms: 160_000,
        phases: [
          { name: "prepare", started_at: "2026-10-07T15:21:07.200Z", duration_ms: 5_000 },
          { name: "model_call", duration_ms: 40_000 },
          {
            name: "candidate_validation",
            duration_ms: 100_000,
            breakdown_ms: { ci_test_cases: 70_000, rules_engine_compile: 20_000, other: 10_000, broken: "x" },
          },
          { name: "retry_handoff", duration_ms: 15_000 },
          { duration_ms: 3 },
        ],
      },
    ];
    expect(encoderTries(encoderRow({ iterations }))).toEqual([
      {
        attempt: 1,
        model: "m",
        ms: 40_000,
        cost: null,
        ok: false,
        error: null,
        startedAt: "2026-10-07T15:21:07.200Z",
        wallMs: 160_000,
        phases: [
          { name: "prepare", ms: 5_000 },
          { name: "model_call", ms: 40_000 },
          { name: "candidate_validation", ms: 100_000, tools: { ci_test_cases: 70_000, rules_engine_compile: 20_000, other: 10_000 } },
          { name: "retry_handoff", ms: 15_000 },
        ],
      },
    ]);
    // A try without its start or whole time keeps the model time only, as older records do.
    const untimed = encoderTries(encoderRow({ iterations: [{ ...iterations[0], started_at: undefined }] }));
    expect(untimed?.[0]).not.toHaveProperty("phases");
  });

  it("reads the encoder record's loop clock, and none from an older record", () => {
    const loop_timing = {
      schema: "axiom-encode/encode-loop-timing/v1",
      started_at: "2026-10-07T15:20:00.000Z",
      finished_at: "2026-10-07T15:23:20.000Z",
      wall_duration_ms: 200_000,
      setup_ms: 20_000,
      tries_ms: 160_000,
      between_tries_ms: 0,
      finalize_ms: 20_000,
      try_count: 1,
    };
    expect(encoderLoop(encoderRow({ loop_timing }))).toEqual({
      startedAt: "2026-10-07T15:20:00.000Z",
      wallMs: 200_000,
      setupMs: 20_000,
      triesMs: 160_000,
      betweenMs: 0,
      finalizeMs: 20_000,
    });
    expect(encoderLoop(encoderRow())).toBeNull();
    expect(encoderLoop(encoderRow({ loop_timing: { setup_ms: 1 } }))).toBeNull();
    const [attempt] = buildAttempts(inputs({ encoderRuns: [encoderRow({ loop_timing })] }));
    expect(attempt.encode_loop).toMatchObject({ wallMs: 200_000, setupMs: 20_000 });
    const [older] = buildAttempts(inputs({ encoderRuns: [encoderRow()] }));
    expect(older.encode_loop).toBeNull();
  });
});

describe("how an encode with no encoder record ended", () => {
  // The encode step ran (18:04-18:24) and the encoder wrote no record.
  const reached = {
    jobs_checked_at: "R",
    steps_read_at: "R",
    encode_started_at: "2026-09-29T18:02:00Z",
    setup_seconds: 120,
    encode_seconds: 1200,
    cancel_stage: null,
  };
  const live = (overrides: Partial<LiveRunRow> = {}): LiveRunRow => ({
    id: "live-aaaaaaaa",
    citation: CITATION,
    status: "failed",
    phase: "resolve",
    started_at: "2026-09-29T18:04:10Z",
    github_run_id: "501",
    github_run_attempt: "1",
    outcome_status: "exited",
    error_rule: "exit:1",
    ...overrides,
  });
  const exitOf = (overrides: Partial<CollectInputs>) => {
    const [attempt] = buildAttempts(inputs({ previous: new Map([["501", reached]]), ...overrides }));
    return [attempt.encode_exit_status, attempt.encode_exit_rule, attempt.encode_last_phase];
  };

  it("joins the live row that names the run: outcome, typed rule and last phase", () => {
    expect(exitOf({ liveRuns: [live()] })).toEqual(["exited", "exit:1", "resolve"]);
    // A live row of another run, or with no run id (every row before axiom-encode #1750), is not the run's.
    expect(exitOf({ liveRuns: [live({ github_run_id: "777" })] })).toEqual([null, null, null]);
    expect(exitOf({ liveRuns: [live({ github_run_id: null })] })).toEqual([null, null, null]);
    expect(exitOf({ liveRuns: [] })).toEqual([null, null, null]);
  });

  it("matches the run attempt, and takes a row that names none", () => {
    expect(exitOf({ liveRuns: [live({ github_run_attempt: "2" })] })).toEqual([null, null, null]);
    expect(exitOf({ runs: [run({ run_attempt: 2 })], liveRuns: [live({ github_run_attempt: 2 })] })).toEqual(["exited", "exit:1", "resolve"]);
    expect(exitOf({ liveRuns: [live({ github_run_attempt: null })] })).toEqual(["exited", "exit:1", "resolve"]);
  });

  it("takes the run's own citation first, then the latest invocation", () => {
    const source = live({ id: "live-bbbbbbbb", citation: "us/statute/42/1396", started_at: "2026-09-29T18:20:00Z", outcome_status: "standalone_validated", error_rule: null, phase: "apply" });
    const retry = live({ id: "live-cccccccc", started_at: "2026-09-29T18:10:00Z", outcome_status: "aborted", error_rule: "exception:TimeoutError", phase: "generate" });
    expect(exitOf({ liveRuns: [live(), source, retry] })).toEqual(["aborted", "exception:TimeoutError", "generate"]);
    expect(liveRunExit(run(), "us/other", indexLiveRuns([live(), source]))).toMatchObject({ encode_exit_status: "standalone_validated", encode_last_phase: "apply" });
  });

  it("drops an earlier attempt's stored end when the run was re-run", () => {
    // Attempt 1 ended "exited · exit:1"; the run id is the row id, so the stored row is attempt 1's.
    const stored = new Map([["501", { ...reached, run_attempt: 1, encode_exit_status: "exited", encode_exit_rule: "exit:1", encode_last_phase: "resolve" }]]);
    const rerun = [run({ run_attempt: 2 })];
    // Attempt 2 reached the encode step and opened no live row: nothing is on record for it.
    expect(exitOf({ runs: rerun, previous: stored, liveRuns: [] })).toEqual([null, null, null]);
    // Only attempt 1's live row is in the table, or the live rows were not read this pass.
    expect(exitOf({ runs: rerun, previous: stored, liveRuns: [live({ github_run_attempt: "1" })] })).toEqual([null, null, null]);
    expect(exitOf({ runs: rerun, previous: stored })).toEqual([null, null, null]);
    // Attempt 2's own live row is its end.
    expect(exitOf({ runs: rerun, previous: stored, liveRuns: [live({ github_run_attempt: "2", outcome_status: "aborted", error_rule: "exception:OSError", phase: "generate" })] })).toEqual(["aborted", "exception:OSError", "generate"]);
  });

  it("reads rows from before the outcome columns exist: the last phase alone", () => {
    const { outcome_status: _status, error_rule: _rule, ...before } = live();
    expect(exitOf({ liveRuns: [before] })).toEqual([null, null, "resolve"]);
    // A row still running when the step died never finished: its phase is where it stopped.
    expect(exitOf({ liveRuns: [live({ status: "running", outcome_status: null, error_rule: null, phase: "validate" })] })).toEqual([null, null, "validate"]);
  });

  it("keeps only bounded machine tokens, and no self-reported row", () => {
    expect(exitOf({ liveRuns: [live({ outcome_status: "it broke", error_rule: "x".repeat(161), phase: "<b>" })] })).toEqual([null, null, null]);
    expect(exitOf({ liveRuns: [live({ outcome_status: "x".repeat(65) })] })).toEqual([null, "exit:1", "resolve"]);
    expect(exitOf({ liveRuns: [live({ reported_via: "public_ingest" })] })).toEqual([null, null, null]);
  });

  it("leaves a run with an encoder record, an unfinished run, or one whose encode step never ran as it is", () => {
    expect(exitOf({ liveRuns: [live()], encoderRuns: [encoderRow({ timestamp: "2026-09-29T18:20:00Z" })] })).toEqual([null, null, null]);
    expect(exitOf({ liveRuns: [live()], runs: [run({ status: "in_progress", conclusion: null })] })).toEqual([null, null, null]);
    expect(exitOf({ liveRuns: [live()], previous: new Map([["501", { ...reached, encode_seconds: null }]]) })).toEqual([null, null, null]);
    expect(exitOf({ liveRuns: [live()], previous: new Map([["501", { jobs_checked_at: "R", cancel_stage: "approval" as const }]]) })).toEqual([null, null, null]);
  });

  it("keeps what an earlier pass stored when the live rows are gone or were not read", () => {
    const end = { encode_exit_status: "exited", encode_exit_rule: "exit:1", encode_last_phase: "resolve" };
    const stored = new Map([["501", { ...reached, ...end, run_attempt: 1 }]]);
    expect(exitOf({ previous: stored })).toEqual(["exited", "exit:1", "resolve"]);
    expect(exitOf({ previous: stored, liveRuns: [] })).toEqual(["exited", "exit:1", "resolve"]);
    // A stored end with no attempt on record is not known to be this attempt's.
    expect(exitOf({ previous: new Map([["501", { ...reached, ...end }]]) })).toEqual([null, null, null]);
    // A record that arrives later replaces the stored end.
    expect(exitOf({ previous: stored, encoderRuns: [encoderRow({ timestamp: "2026-09-29T18:20:00Z" })] })).toEqual([null, null, null]);
  });
});

describe("encoder records join one run each", () => {
  // Two dispatches of one citation that overlap, each with its encode step read.
  const first = run({ id: 601 });
  const second = run({
    id: 602,
    created_at: "2026-09-29T18:20:00Z",
    run_started_at: "2026-09-29T18:20:05Z",
    updated_at: "2026-09-29T18:50:00Z",
  });
  const steps = (encodeStartedAt: string, setup: number, encode: number | null) => ({
    jobs_checked_at: "R",
    steps_read_at: "R",
    encode_started_at: encodeStartedAt,
    setup_seconds: setup,
    encode_seconds: encode,
    cancel_stage: null,
  });
  // Encode steps 18:04-18:24 and 18:25-18:45.
  const known = new Map([
    ["601", steps("2026-09-29T18:02:00Z", 120, 1200)],
    ["602", steps("2026-09-29T18:22:00Z", 180, 1200)],
  ]);

  it("gives each record to the run whose encode step holds it, never to two", () => {
    const records = [
      encoderRow({ id: "a", timestamp: "2026-09-29T18:23:00Z" }),
      encoderRow({ id: "b", timestamp: "2026-09-29T18:38:00Z" }),
    ];
    const matched = matchEncoderRuns(
      [first, second].map((r) => ({ run: r, citation: CITATION, known: known.get(String(r.id)) })),
      indexEncoderRows(records),
      NOW
    );
    // By the runs' windows and slack alone, "b" fell inside both.
    expect([matched.get("601")?.id, matched.get("602")?.id]).toEqual(["a", "b"]);
    const attempts = buildAttempts(inputs({ runs: [first, second], encoderRuns: records, previous: known }));
    expect(attempts.map((a) => a.encoder_run_id)).toEqual(["a", "b"]);
  });

  it("gives none to a run whose encode step never ran", () => {
    const index = indexEncoderRows([encoderRow({ timestamp: "2026-09-29T18:20:00Z" })]);
    const one = (k?: Parameters<typeof encodeWindow>[1]) =>
      matchEncoderRuns([{ run: run(), citation: CITATION, known: k }], index, NOW).get("501")?.id ?? null;
    // Jobs not read yet: the run's own window.
    expect(one()).toBe("eab51e8d");
    expect(one({ cancel_stage: "approval" })).toBeNull();
    expect(one({ cancel_stage: "before_job" })).toBeNull();
    // The encode job ran no step, or stopped in setup before the encode step.
    expect(one({ jobs_checked_at: "R", encode_started_at: null })).toBeNull();
    expect(one(steps("2026-09-29T18:01:00Z", 150, null))).toBeNull();
    expect(encodeWindow(run(), steps("2026-09-29T18:01:00Z", 60, 600), NOW)).toEqual({
      start: Date.parse("2026-09-29T18:02:00Z"),
      end: Date.parse("2026-09-29T18:12:00Z"),
    });
  });

  it("else gives it to the run that ended last before it, within the clock slack", () => {
    const one = (timestamp: string) =>
      matchEncoderRuns(
        [{ run: first, citation: CITATION, known: known.get("601") }],
        indexEncoderRows([encoderRow({ timestamp })]),
        NOW
      ).get("601")?.id ?? null;
    expect(one("2026-09-29T18:30:00Z")).toBe("eab51e8d");
    expect(one("2026-09-29T18:40:00Z")).toBeNull();
    // Before its encode step started: an earlier run's.
    expect(one("2026-09-29T18:03:00Z")).toBeNull();
  });

  it("drops a record an earlier pass joined to a run that never encoded, with its tries, cost, and cause", () => {
    const cancelled = run({ conclusion: "cancelled" });
    const stale = { failure_source: "encoder_run", encoder_error: "old", encoder_error_rule: "x-y" };
    const atApproval = new Map([
      ["501", { jobs_checked_at: "R", cancel_stage: "approval" as const, encode_started_at: null, ...stale }],
    ]);
    const records = [encoderRow({ iterations: [{ attempt: 1, model: "m" }] })];
    expect(buildAttempts(inputs({ runs: [cancelled], encoderRuns: records, previous: atApproval }))[0]).toMatchObject({
      cancel_stage: "approval",
      encoder_run_id: null,
      generation_attempts: null,
      cost_usd: null,
      tries: null,
      failure_source: null,
      encoder_error: null,
    });
    // A run that failed in setup: its stale cause is not carried, and its failure is looked up again.
    const inSetup = new Map([["501", { ...steps("2026-09-29T18:01:00Z", 150, null), ...stale }]]);
    expect(buildAttempts(inputs({ encoderRuns: records, previous: inSetup }))[0]).toMatchObject({
      encoder_run_id: null,
      failure_source: null,
      encoder_error: null,
    });
    expect(failureLookups([run()], records, inSetup, NOW, 10).map((r) => r.id)).toEqual([501]);
    // The jobs read this pass decide too.
    const setupFailure: RunDetail = {
      encodeStartedAt: "2026-09-29T18:01:00Z",
      cancelStage: null,
      phases: { setup: 150, encode: null, publish: null },
    };
    expect(failureLookups([run()], records, new Map(), NOW, 10).map((r) => r.id)).toEqual([]);
    expect(
      failureLookups([run()], records, new Map(), NOW, 10, new Map([["501", setupFailure]])).map((r) => r.id)
    ).toEqual([501]);
  });
});

describe("causes from the encoder's log", () => {
  const encoderLog = (...lines: string[]) =>
    [
      "##[group]Run set -euo pipefail",
      "  CARGO_HOME: /home/runner/.cargo",
      "##[endgroup]",
      ...lines,
      "##[error]Process completed with exit code 1.",
    ]
      .map((line) => `2026-09-02T10:59:06.7130890Z ${line}`)
      .join("\n");
  const result = (...lines: string[]) => [
    "Output root: /home/runner/work/_temp/generated/target",
    "Corpus release: us-rulespec-2026-08-08-obbb-alien-snap (0d69a0cd)",
    "Runner: openai:gpt-5.6-terra",
    "Mode: repo-augmented",
    "",
    "us/regulation/7/273/4 [openai-gpt-5.6-terra]",
    "  standalone_success=False duration_ms=31071 cost_est=$0.2721",
    "  tokens in=205203 out=2162 cache_read=91231 cache_write=0 reasoning_out=1388",
    "  compile=yes ci=no",
    "  error=Generated RuleSpec failed CI validation",
    "  file=/home/runner/work/_temp/generated/target/openai-gpt-5.6-terra/regulations/7-cfr/273/4.yaml",
    "  run_id=57480cb2",
    ...lines,
  ];
  const applied = result(
    "  apply=/home/runner/work/axiom-encode/axiom-encode/rulespec-us/us/regulations/7-cfr/273/4.yaml",
    "  outcome=apply_applied final_success=True",
    "  supabase_sync=skipped",
    "axiom-apply-signer event=shutdown scope=apply_ed25519 signatures=1 ts=2026-09-02T09:49:43Z"
  );
  const SHUTDOWN = "axiom-apply-signer event=shutdown scope=apply_ed25519 signatures=0 ts=2026-09-02T10:59:06Z";

  it("quotes the final result's blocked apply, not the signer's shutdown line (run 33613765722)", () => {
    const log = encoderLog(
      "WARNING: run 3dc1da0f (us/regulation/7/273/4) was NOT synced to Supabase; it will not appear on the ops dashboard.",
      ...applied,
      "retired manifest inventory unchanged",
      ...result(
        "  apply=blocked_manifest:Refusing to shrink existing apply manifest coverage; dropped files: us/policies/usda/snap/state-plan-composition.test.yaml.",
        "  outcome=apply_blocked_manifest final_success=False",
        "  repair_manifest=/home/runner/work/_temp/generated/target/openai-gpt-5.6-terra/regulations/7-cfr/273/4.repair.json",
        "  supabase_sync=skipped",
        SHUTDOWN
      )
    );
    expect(checkErrorFromLog(log)).toBe(
      "Refusing to shrink existing apply manifest coverage; dropped files: us/policies/usda/snap/state-plan-composition.test.yaml."
    );
  });

  it("skips the note that a session was too private to upload", () => {
    // A failed attempt with no `error=` line: the upload note must not become its cause.
    const log = encoderLog(
      "compiling the module",
      "source hash does not match the corpus release",
      "Synced session 57480cb2 (12 events)",
      "WARNING: refused session 3dc1da0f: api_key, home_path",
      "  supabase_sync=skipped",
      SHUTDOWN
    );
    const cause = checkErrorFromLog(log);
    expect(cause).toContain("source hash does not match the corpus release");
    expect(cause).not.toContain("refused session");
  });

  it("quotes a blocked validation with its rule, the encoder's own error, or a later tool error", () => {
    const blocked = checkErrorFromLog(
      encoderLog(
        ...result(
          "  apply=blocked_validation:regulations/7-cfr/273/4.yaml: ci: [complete-source-unit:structure] Source branch (E) is neither encoded nor precisely deferred.",
          "  outcome=apply_blocked_validation final_success=False",
          SHUTDOWN
        )
      )
    );
    expect(blocked).toBe(
      "regulations/7-cfr/273/4.yaml: ci: [complete-source-unit:structure] Source branch (E) is neither encoded nor precisely deferred."
    );
    expect(errorRule(blocked)).toBe("complete-source-unit:structure");
    expect(
      checkErrorFromLog(encoderLog(...result("  outcome=apply_blocked_generation final_success=False", SHUTDOWN)))
    ).toBe("Generated RuleSpec failed CI validation");
    // An applied result's repaired errors do not explain what failed after it.
    expect(
      checkErrorFromLog(encoderLog(...applied, "error: retired manifest inventory lacks one canonical top-level assignment"))
    ).toBe("error: retired manifest inventory lacks one canonical top-level assignment");
    expect(
      checkErrorFromLog(encoderLog(...applied, "signing supervisor: private keys are forbidden in the signing supervisor"))
    ).toBe("signing supervisor: private keys are forbidden in the signing supervisor");
  });

  it("reads a guard's issues from the JSON result it printed", () => {
    const guard = [
      "##[endgroup]",
      "{",
      '  "repo": "/home/runner/work/axiom-encode/axiom-encode/rulespec-us",',
      '  "passed": false,',
      '  "issues": [',
      '    ".axiom/encoding-manifests/us-az/x.json validation_execution.policy_pre_apply waiver identity is not current",',
      '    ".axiom/encoding-manifests/us-az/x.json validation_waiver_set_sha256 does not match the RuleSpec toolchain-bound waiver set"',
      "  ]",
      "}",
      "##[error]Process completed with exit code 1.",
    ];
    expect(checkErrorFromLog(guard.join("\n"))).toBe(
      ".axiom/encoding-manifests/us-az/x.json validation_execution.policy_pre_apply waiver identity is not current; " +
        ".axiom/encoding-manifests/us-az/x.json validation_waiver_set_sha256 does not match the RuleSpec toolchain-bound waiver set"
    );
    // A block that is not JSON is read as printed lines.
    expect(checkErrorFromLog(["##[endgroup]", "{", "not json", "}", "##[error]Process completed with exit code 1."].join("\n"))).toBe(
      "{ not json }"
    );
  });

  it("reads a stored signer bookkeeping cause once more", () => {
    const stored = `supabase_sync=skipped ${SHUTDOWN}`;
    expect(bookkeepingCause(stored)).toBe(true);
    expect(bookkeepingCause("repair_manifest=/tmp/4.repair.json axiom-apply-signer event=shutdown signatures=0")).toBe(true);
    expect(bookkeepingCause("error: rulespec ref is not the exact pull request base branch tip")).toBe(false);
    expect(bookkeepingCause(null)).toBe(false);
    // The last brackets of a guard's JSON result, read before the issues were.
    expect(bookkeepingCause("] }")).toBe(true);
    expect(needsLogRead({ failure_source: "log", failed_step: "encode_apply", encoder_error: stored })).toBe(true);
    expect(needsLogRead({ failure_source: "log", failed_step: "encode_apply", encoder_error: "Refusing to shrink" })).toBe(false);
    const previous = new Map([
      ["501", { citation: CITATION, failure_source: "log", failed_step: "encode_apply", encoder_error: stored }],
    ]);
    expect(failureLookups([run()], [], previous, NOW, 10).map((r) => r.id)).toEqual([501]);
  });
});

describe("merges into a side branch", () => {
  const SIDE = "fix/1248-snap-immigration-status";
  const sideMerged = (via?: BranchPr | null) =>
    pr({
      state: "MERGED",
      isDraft: false,
      createdAt: "2026-09-25T17:00:00Z",
      baseRefName: SIDE,
      mergedAt: "2026-09-25T17:31:05Z",
      mergeCommit: "side1",
      ...(via !== undefined ? { via } : {}),
    });
  const branchPr = (override: Partial<BranchPr> = {}): BranchPr => ({
    number: 1392,
    url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/1392",
    state: "MERGED",
    isDraft: false,
    createdAt: "2026-09-24T15:17:18Z",
    mergedAt: "2026-09-25T20:11:12Z",
    mergeCommit: "main1",
    ...override,
  });
  const unmerged = { mergedAt: null, mergeCommit: null };

  it("finds the side branch's own PR that carries a merge to main", () => {
    const intoMain = pr({ state: "MERGED", mergedAt: "2026-09-25T00:00:00Z" });
    expect(sideBranchLookups([sideMerged(), sideMerged(), intoMain, pr({ baseRefName: SIDE })])).toEqual([
      { repo: "rulespec-us", branch: SIDE, base: "main" },
    ]);
    const earlier = branchPr({ number: 1300, mergedAt: "2026-09-20T00:00:00Z", mergeCommit: "old" });
    const open = branchPr({ number: 1500, state: "OPEN", createdAt: "2026-09-26T00:00:00Z", ...unmerged });
    const closed = branchPr({ number: 1400, state: "CLOSED", ...unmerged });
    expect(viaPrFor(sideMerged(), [earlier, branchPr(), open])?.number).toBe(1392);
    // One that merged before the side-branch merge carried earlier work.
    expect(viaPrFor(sideMerged(), [earlier, open, closed])?.number).toBe(1500);
    expect(viaPrFor(sideMerged(), [earlier, closed])?.number).toBe(1400);
    expect(viaPrFor(sideMerged(), [])).toBeNull();
    expect(viaPrFor(intoMain, [branchPr()])).toBeNull();
  });

  it("counts it merged into main once that PR merged, at the commit main got (rulespec-us#1412 by #1392)", () => {
    const mirror = [mirrorRow({ commit_sha: "idx", synced_at: "2026-09-26T00:17:00Z" })];
    const contains = new Map([
      [containsKey("rulespec-us", "main1", "idx"), true],
      [containsKey("rulespec-us", "main1", "head"), true],
    ]);
    const latest: ShardResult = {
      conclusion: "success",
      headSha: "head",
      runUrl: "https://github.com/x/runs/latest",
      completedAt: "2026-09-27T00:00:00Z",
    };
    const validation = new Map([["rulespec-us", new Map([["us", latest]])]]);
    const firstRun = {
      startedAt: "2026-09-25T20:12:00Z",
      completedAt: "2026-09-25T20:40:00Z",
      conclusion: "success" as const,
      url: "https://github.com/x/runs/first",
    };
    const mergeValidation = new Map([[mergeValidationKey("rulespec-us", "main1"), new Map([["us", firstRun]])]]);
    const prs = [sideMerged(branchPr())];
    const [attempt] = buildAttempts(inputs({ prs, mirror, contains, validation, mergeValidation }));
    expect(attempt).toMatchObject({
      pr_base_branch: SIDE,
      pr_targets_default: false,
      pr_merged_at: "2026-09-25T17:31:05Z",
      pr_merge_commit: "side1",
      pr_via_number: 1392,
      pr_via_state: "merged",
      pr_via_merged_at: "2026-09-25T20:11:12Z",
      pr_via_merge_commit: "main1",
      index_status: "indexed",
      tests_status: "pass",
      tests_run_url: "https://github.com/x/runs/latest",
      tests_first_status: "pass",
      tests_first_run_url: "https://github.com/x/runs/first",
    });
    expect(attemptStage(attempt)).toBe("verified");
    expect(mainMerge(prs[0])).toEqual({ mergedAt: "2026-09-25T20:11:12Z", mergeCommit: "main1" });
    expect(containmentQueries(prs, mirror, validation)).toEqual([
      { repo: "rulespec-us", ancestor: "main1", descendant: "idx" },
      { repo: "rulespec-us", ancestor: "main1", descendant: "head" },
    ]);
    expect(mergeValidationLookups(prs, new Map(), 10)).toEqual([{ repo: "rulespec-us", commit: "main1" }]);
    expect(oldestUnsyncedMerge([{ ...attempt, synced_at: null, index_status: null }], NOW)).toBe(
      "2026-09-25T20:11:12Z"
    );
    const row = runRow(attempt);
    expect(row).toMatchObject({
      merged: "main",
      mainMergedAt: "2026-09-25T20:11:12Z",
      via: { label: "rulespec-us#1392", state: "merged" },
    });
    const steps = runTimeline(row, NOW).after;
    expect(steps.map((step) => step.key)).toEqual(["review", "side", "index", "tests"]);
    expect(steps[1]).toMatchObject({ state: "done", detail: "Into main by rulespec-us#1392" });
    expect(steps[1].ms).toBe(Date.parse("2026-09-25T20:11:12Z") - Date.parse("2026-09-25T17:31:05Z"));
    // The tests on main open the first run at the merge commit, which they time from main's merge.
    expect(steps[3].href).toBe("https://github.com/x/runs/first");
    expect(steps[3].ms).toBe(Date.parse("2026-09-25T20:40:00Z") - Date.parse("2026-09-25T20:11:12Z"));
  });

  it("keeps a merge whose side branch's PR is still open off main, waiting for that PR", () => {
    const open = branchPr({
      number: 911,
      state: "OPEN",
      url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/911",
      ...unmerged,
    });
    const [attempt] = buildAttempts(inputs({ prs: [sideMerged(open)], mirror: [mirrorRow()] }));
    expect(attempt).toMatchObject({
      pr_via_number: 911,
      pr_via_state: "open",
      pr_via_merged_at: null,
      pr_via_merge_commit: null,
      synced_at: null,
      index_status: null,
    });
    expect(attemptStage(attempt)).toBe("merged_off_main");
    const [state] = citationStates([attempt]);
    expect(pipelineItem(state, NOW).reason).toBe(`Merged into ${SIDE}; waits for rulespec-us#911`);
    expect(runTimeline(runRow(attempt), NOW).after.find((step) => step.key === "side")).toMatchObject({
      state: "waiting",
      detail: "Waits for rulespec-us#911 to merge into main",
      href: open.url,
    });
    // No PR from the branch: off main as before. Not looked up: no side-branch columns written.
    expect(buildAttempts(inputs({ prs: [sideMerged(null)] }))[0]).toMatchObject({ pr_via_number: null, pr_via_state: null });
    expect(buildAttempts(inputs({ prs: [sideMerged()] }))[0]).not.toHaveProperty("pr_via_number");
    expect(buildAttempts(inputs({ prs: [pr({ via: null })] }))[0]).toMatchObject({ pr_via_number: null });
  });
});

describe("first tests run's page", () => {
  const merged = pr({ state: "MERGED", isDraft: false, mergedAt: "2026-09-30T01:00:00Z", mergeCommit: "m1" });
  const stored = { tests_first_at: "C", tests_first_started_at: "S", tests_first_status: "pass" as const };

  it("records it from the merge commit's shard run, and keeps it", () => {
    const shards = new Map([
      ["us", { startedAt: "S", completedAt: "C", conclusion: "success" as const, url: "https://github.com/x/runs/first" }],
    ]);
    const atMerge = new Map([[mergeValidationKey("rulespec-us", "m1"), shards]]);
    // A merge recorded before pages were kept is read once more, and the read adds it.
    expect(
      buildAttempts(inputs({ prs: [merged], previous: new Map([["501", stored]]), mergeValidation: atMerge }))[0]
    ).toMatchObject({ ...stored, tests_first_run_url: "https://github.com/x/runs/first" });
    const kept = new Map([["501", { ...stored, tests_first_run_url: "U" }]]);
    expect(buildAttempts(inputs({ prs: [merged], previous: kept }))[0]).toMatchObject({
      tests_first_at: "C",
      tests_first_run_url: "U",
    });
    const previous = new Map([["x", { pr_repo: "rulespec-us", pr_merge_commit: "m1", ...stored }]]);
    expect(mergeValidationLookups([merged], previous, 10, { detail: true })).toEqual([]);
    expect(mergeValidationLookups([merged], previous, 10, { detail: true, url: true })).toEqual([
      { repo: "rulespec-us", commit: "m1" },
    ]);
  });
});

describe("what stands between a PR and its merge", () => {
  const check = (startedAt: string, completedAt: string | null) => ({
    __typename: "CheckRun",
    status: completedAt ? "COMPLETED" : "IN_PROGRESS",
    startedAt,
    completedAt,
  });
  const node = (contexts: unknown[], extra: Record<string, unknown> = {}): PrGateNode => ({
    state: "OPEN",
    headRefOid: "head2",
    mergeStateStatus: "BEHIND",
    commits: { totalCount: 3, nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts as never } } } }] },
    ...extra,
  });

  it("reads the head commit's CI window, the approval's commit and the merge state", () => {
    const gate = prGate(
      node([check("2026-11-10T10:00:00Z", "2026-11-10T13:00:00Z"), check("2026-11-10T10:05:00Z", "2026-11-10T16:30:00Z"), { __typename: "StatusContext" }, null], {
        reviews: {
          nodes: [
            { state: "APPROVED", submittedAt: "2026-11-10T09:00:00Z", commit: { oid: "head1" } },
            { state: "DISMISSED", submittedAt: "2026-11-09T09:00:00Z", commit: { oid: "head0" } },
            { state: "COMMENTED", submittedAt: "2026-11-10T09:30:00Z", commit: { oid: "head2" } },
          ],
        },
      })
    );
    expect(gate).toMatchObject({
      headSha: "head2",
      mergeState: "BEHIND",
      commitCount: 3,
      checksStartedAt: "2026-11-10T10:00:00Z",
      checksFinishedAt: "2026-11-10T16:30:00Z",
      approvedAt: "2026-11-10T09:00:00Z",
      approvalOnHead: false,
      approvalsDismissed: 1,
      crossRefs: [],
    });
  });

  it("has no finish while a check runs, no merge state once closed, and no approval when none was given", () => {
    const running = prGate(node([check("2026-11-10T10:00:00Z", "2026-11-10T13:00:00Z"), check("2026-11-10T10:05:00Z", null)]));
    expect(running).toMatchObject({ checksStartedAt: "2026-11-10T10:00:00Z", checksFinishedAt: null, approvedAt: null, approvalOnHead: null, approvalsDismissed: 0 });
    expect(prGate(node([], { state: "MERGED" }))).toMatchObject({ mergeState: null, checksStartedAt: null, checksFinishedAt: null });
    expect(prGate(node([], { mergeStateStatus: "UNKNOWN" })).mergeState).toBeNull();
    expect(prGate({})).toMatchObject({ headSha: null, mergeState: null, commitCount: null, crossRefs: [] });
  });

  it("lists the pull requests that mention it, once each", () => {
    const source = {
      __typename: "PullRequest",
      number: 2154,
      url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/2154",
      state: "MERGED",
      isDraft: false,
      createdAt: "2026-11-09T20:00:00Z",
      mergedAt: "2026-11-10T13:26:00Z",
      baseRefName: "main",
      mergeCommit: { oid: "train1" },
      repository: { name: "rulespec-us", defaultBranchRef: { name: "main" } },
    };
    const gate = prGate(node([], { timelineItems: { nodes: [{ source }, { source }, { source: { __typename: "Issue", number: 7 } }, null] } }));
    expect(gate.crossRefs).toEqual([
      {
        repo: "rulespec-us",
        number: 2154,
        url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/2154",
        state: "MERGED",
        isDraft: false,
        createdAt: "2026-11-09T20:00:00Z",
        mergedAt: "2026-11-10T13:26:00Z",
        mergeCommit: "train1",
        baseRefName: "main",
        defaultBranch: "main",
      },
    ]);
  });
});

describe("a merge train that replaces closed PRs", () => {
  const MODULE = "us/regulations/42-cfr/457/800.yaml";
  const MANIFEST = ".axiom/encoding-manifests/us/regulations/42-cfr/457/800.json";
  const train = (override: Record<string, unknown> = {}) => ({
    repo: "rulespec-us",
    number: 2154,
    url: "https://github.com/TheAxiomFoundation/rulespec-us/pull/2154",
    state: "MERGED" as const,
    isDraft: false,
    createdAt: "2026-09-29T20:00:00Z",
    mergedAt: "2026-09-30T02:00:00Z",
    mergeCommit: "train1",
    baseRefName: "main",
    defaultBranch: "main",
    ...override,
  });
  const closed = (override: Partial<ManifestPr> = {}) => pr({ state: "CLOSED", isDraft: false, closedAt: "2026-09-30T02:05:00Z", crossRefs: [train()], ...override });
  /** The train as read this pass: the closed PR's signed manifest and module, and another module. */
  const held = (files: string[]) => ({
    files: new Map([["rulespec-us#2154", new Set(files)]]),
    recorded: new Map<string, number>(),
    read: new Set(["rulespec-us#2154"]),
  });
  const holds = held([MANIFEST, MODULE, "us/other.yaml"]);

  it("links a closed PR to the merged PR that mentions it and holds its module", () => {
    expect(carrierPrFor(closed(), holds)).toMatchObject({ number: 2154, state: "MERGED", mergedAt: "2026-09-30T02:00:00Z", mergeCommit: "train1" });
    // A mention alone is not a replacement: the train must hold every module file.
    expect(carrierPrFor(closed(), held([MANIFEST, "us/other.yaml"]))).toBeNull();
    expect(carrierPrFor(closed(), { files: new Map(), recorded: new Map(), read: new Set() })).toBeNull();
    // Not an open PR, not a train that is still open, merged elsewhere, in another repo, or merged before the PR existed.
    expect(carrierPrFor(pr({ crossRefs: [train()] }), holds)).toBeNull();
    expect(carrierPrFor(closed({ crossRefs: [train({ state: "OPEN", mergedAt: null })] }), holds)).toBeNull();
    expect(carrierPrFor(closed({ crossRefs: [train({ baseRefName: "side" })] }), holds)).toBeNull();
    expect(carrierPrFor(closed({ crossRefs: [train({ repo: "rulespec-us-co" })] }), holds)).toBeNull();
    expect(carrierPrFor(closed({ crossRefs: [train({ mergedAt: "2026-09-01T00:00:00Z" })] }), holds)).toBeNull();
    expect(carrierPrFor(closed({ crossRefs: [] }), holds)).toBeNull();
  });

  it("knows a train's files from this pass's read, and keeps an earlier link; stored rows alone do not link a signed PR", () => {
    const merged = [
      { repo: "rulespec-us", number: 2154, url: "u", author: "x", createdAt: "2026-09-29T20:00:00Z", mergedAt: "2026-09-30T02:00:00Z", baseRefName: "main", defaultBranch: "main", mergeCommit: "train1", files: [MANIFEST, MODULE] },
    ];
    expect(carrierPrFor(closed(), carrierIndex(merged, new Map()))?.number).toBe(2154);
    // Read this pass, a train must hold the signed manifest too: the module alone may be an unsigned copy.
    expect(carrierPrFor(closed(), carrierIndex([{ ...merged[0], files: [MODULE] }], new Map()))).toBeNull();
    // Stored rows name modules only, so they cannot show the manifest: the collector reads the train's files.
    const stored = new Map([[`pr:rulespec-us#2154:${MODULE}`, { id: `pr:rulespec-us#2154:${MODULE}` }]]);
    expect(carrierPrFor(closed(), carrierIndex([], stored))).toBeNull();
    const lookups = carrierFileLookups([closed()], [], stored);
    expect(lookups).toEqual([{ repo: "rulespec-us", number: 2154 }]);
    expect(carrierPrFor(closed(), carrierIndex([], stored, [{ ...lookups[0], files: [MODULE] }]))).toBeNull();
    expect(carrierPrFor(closed(), carrierIndex([], stored, [{ ...lookups[0], files: [MANIFEST, MODULE] }]))?.number).toBe(2154);
    // A closed PR with no manifest has nothing signed to check: the stored module decides, as before.
    const unsigned = closed({ files: [MODULE] });
    expect(carrierFileLookups([unsigned], [], stored)).toEqual([]);
    expect(carrierPrFor(unsigned, carrierIndex([], stored))?.number).toBe(2154);
    // Once linked, the outside rows are gone: the recorded link keeps it.
    const linked = new Map([["501", { id: "501", pr_repo: "rulespec-us", pr_number: 1500, pr_via_number: 2154, pr_via_state: "merged" as const }]]);
    expect(carrierPrFor(closed(), carrierIndex([], linked))?.number).toBe(2154);
    expect(carrierPrFor(closed(), carrierIndex([], new Map()))).toBeNull();
  });

  it("counts the closed PR's module as merged into main by the train", () => {
    const via = carrierPrFor(closed(), holds);
    const carried = closed({ via });
    expect(mainMerge(carried)).toEqual({ mergedAt: "2026-09-30T02:00:00Z", mergeCommit: "train1" });
    expect(mainMerge(closed({ via: null }))).toBeNull();
    const [attempt] = buildAttempts(inputs({ runs: [run({ conclusion: "success" })], prs: [carried] }));
    expect(attempt).toMatchObject({
      pr_state: "closed",
      pr_via_number: 2154,
      pr_via_state: "merged",
      pr_via_merged_at: "2026-09-30T02:00:00Z",
      pr_via_merge_commit: "train1",
    });
    expect(attemptStage(attempt)).not.toBe("closed");
    const [plain] = buildAttempts(inputs({ runs: [run({ conclusion: "success" })], prs: [closed({ via: null })] }));
    expect(plain.pr_via_number ?? null).toBeNull();
  });
});

describe("PR gate columns and the open-PR request", () => {
  it("stores what prGate read, and nothing when the search did not read it", () => {
    const gated = pr({ headSha: "h", mergeState: "BEHIND", commitCount: 4, checksStartedAt: "2026-09-29T19:00:00Z", checksFinishedAt: "2026-09-29T23:00:00Z", approvedAt: null, approvalOnHead: null, approvalsDismissed: 0 });
    const [attempt] = buildAttempts(inputs({ runs: [run({ conclusion: "success" })], prs: [gated] }));
    expect(attempt).toMatchObject({ pr_head_sha: "h", pr_merge_state: "BEHIND", pr_commit_count: 4, pr_checks_finished_at: "2026-09-29T23:00:00Z", pr_approvals_dismissed: 0 });
    const [bare] = buildAttempts(inputs({ runs: [run({ conclusion: "success" })], prs: [pr()] }));
    expect("pr_head_sha" in bare).toBe(false);
    expect("pr_merge_state" in bare).toBe(false);
  });

  it("reads whether a passed run was asked to open a PR, and keeps the answer", () => {
    const job = (conclusion: string) => ({
      name: "Queue protected signed RuleSpec re-encode",
      steps: [
        { name: "Encode, review, validate, and apply", conclusion: "success", started_at: "2026-09-30T01:00:00Z" },
        { name: "Push lane branch and open draft pull request", conclusion },
      ],
    });
    expect(parseRunJobs([job("skipped")], "success").prRequested).toBe(false);
    expect(parseRunJobs([job("success")], "success").prRequested).toBe(true);
    expect(parseRunJobs([job("skipped")], "failure").prRequested).toBeNull();

    const passed = run({ id: 7, conclusion: "success" });
    const read = { jobs_checked_at: "T", steps_read_at: "T" };
    const previous = (row: Record<string, unknown>) => new Map([["7", { ...read, ...row }]]);
    expect(runDetailLookups([passed], previous({}), 10, { steps: true }).map((r) => r.id)).toEqual([]);
    expect(runDetailLookups([passed], previous({}), 10, { steps: true, prRequest: true }).map((r) => r.id)).toEqual([7]);
    expect(runDetailLookups([passed], previous({ pr_requested: false }), 10, { steps: true, prRequest: true })).toEqual([]);
    expect(runDetailLookups([passed], previous({ pr_number: 12 }), 10, { steps: true, prRequest: true })).toEqual([]);

    const kept = buildAttempts(inputs({ runs: [passed], previous: new Map([["7", { id: "7", jobs_checked_at: "2026-09-30T00:00:00Z", pr_requested: false }]]) }));
    expect(kept[0].pr_requested).toBe(false);
  });
});

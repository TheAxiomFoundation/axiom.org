/**
 * Data behind /verify.
 *
 * Every row here must be checkable by someone who does not work here. If a
 * claim has no `check`, it does not belong on this page — move it to /stack or
 * cut it. If a check is known to fail today, it goes in `openIssues` with the
 * error text, not into a softer adjective in the table above.
 *
 * The tier definitions live here and on /verify. The July 2026 rationale sits in
 * the archived launch repo (Launch-Scope.md), which is a record, not a source.
 */
import {
  API_CHECK,
  formatCount,
  HOUSEHOLD_AS_OF,
  LEDGER_AS_OF,
  OCTOBER_WAIVERS,
  PENDING_OUTPUTS,
  RULE_COVERAGE,
  snapQcAsOf,
  UNCITED_MONEY_VALUES,
  US_CONFORMANCE,
  VALIDATION_WAIVERS,
} from "./verification-evidence";

export type Tier = "verified" | "preview" | "demo" | "blocked";

export const tierLabel: Record<Tier, string> = {
  verified: "Verified",
  preview: "Developer preview",
  demo: "Demo",
  blocked: "Not yet executable",
};

export const tierNote: Record<Tier, string> = {
  verified:
    "You can check it without us. Download, recompute the hash, verify the attestation, run it.",
  preview:
    "Live and usable today. Interfaces and limits may change; there is no service commitment yet.",
  demo: "Shows what the layer enables within stated limits.",
  blocked:
    "Written, published, and currently failing. The error and the fix are below.",
};

export const launchScopeNote =
  "The corpus includes other jurisdictions, but this launch reports US verification only.";

export interface Surface {
  id: string;
  asOf?: string;
  name: string;
  tier: Tier;
  claim: string;
  check: string;
  expect: string;
  limit: string;
}

export const surfaces: Surface[] = [
  {
    id: "engine",
    name: "Rules engine v0.1.1",
    tier: "verified",
    claim:
      "The binary you download is the one our release workflow built, from the commit it says — and it executes the published program artifacts.",
    check:
      "gh attestation verify axiom-rules-engine-aarch64-apple-darwin.tar.xz \\\n  --repo TheAxiomFoundation/axiom-rules-engine\n./axiom-rules-engine run-compiled --artifact us-co-snap.compiled.json < request.json",
    expect:
      "Checksum and SLSA provenance verify on anonymous download; the engine loads the current artifact release and returns a determination with its citation trace.",
    limit:
      "v0.1.1 restores execution after v0.1.0 could not load any published artifact. It has no capabilities command. v0.2.1 and v0.2.2 do, and it prints the artifact format the binary loads, so you can compare that with the manifest before you run anything.",
  },
  {
    id: "artifacts",
    name: "Program artifacts",
    tier: "verified",
    claim:
      "Each published program is content-addressed, and the manifest declares the hash before you download it.",
    check:
      "shasum -a 256 us-co-snap.compiled.json\n# compare against manifest.json → programs[].artifact_sha256",
    // Program-artifacts releases roll several times a day, so this points at
    // the manifest rather than freezing a tag that goes stale by tomorrow.
    expect:
      "The two hashes match. Each program in the manifest carries its spec path, spec hash, artifact hash, and declared outputs.",
    limit:
      "Hash and attestation prove origin, not correctness. Correctness is the oracle row.",
  },
  {
    id: "corpus",
    asOf: UNCITED_MONEY_VALUES.asOf,
    name: "US corpus and RuleSpec encodings",
    tier: "verified",
    claim:
      "Encoded US values cite the provision they came from, and releases are pinned and publicly mirrored.",
    check:
      "Fetch a US corpus release from the public mirror and recompute its canonical sha256.",
    expect: "Recomputed hash matches the published manifest.",
    limit:
      `Coverage is per-program and partial. On ${UNCITED_MONEY_VALUES.date}, ${UNCITED_MONEY_VALUES.count} of ${formatCount(UNCITED_MONEY_VALUES.checked)} US monetary values had no citation of their own (known-missing-money-atoms.yaml in rulespec-us). CI waives validation, companion tests, and proof checks for modules on a public waiver list, counted under What is broken right now.`,
  },
  {
    id: "oracles",
    asOf: US_CONFORMANCE.asOf,
    name: "US validation against other calculators and USDA data",
    tier: "verified",
    claim:
      "Where a policy is covered, every disagreement with the reference calculator is classified with evidence: reconciled arithmetically, traced to a bug in the other engine, or attributed to the comparison harness itself (bridge artifacts).",
    check:
      "git clone https://github.com/TheAxiomFoundation/axiom-oracles\ncd axiom-oracles\nif [ -f scripts/oracle_data.py ]; then\n  python3 scripts/oracle_data.py materialize\nfi &&\ncat conformance/scoreboard.json &&\nuv run scripts/apply_dispositions.py --check",
    expect:
      `The scoreboard's own predicate: covered == in_scope, unexplained == 0, Axiom-attributed == 0, no invalid exclusions, and no report defects. For the US, unexplained and Axiom-attributed are ${US_CONFORMANCE.unexplained}, but live suites cover ${US_CONFORMANCE.covered} of ${US_CONFORMANCE.inScope} in-scope PolicyEngine policies, so the US row is not yet conformant. That count was 36 until October 10, 2026, when a policy stopped counting as covered unless its report shows that the comparison ran on the policy's own outputs. The dispositions check recomputes every classification's arithmetic from the committed evidence.`,
    limit:
      "Coverage is evidence-set specific. Agreement only shows two implementations agree; where both misread a provision the same way, it shows nothing.",
  },
  {
    id: "api",
    name: "Hosted API",
    tier: "preview",
    claim:
      "Mint a trial key with no signup and run a determination in one request.",
    check:
      "curl -s -X POST https://api.axiom.org/v1/keys/trial \\\n  -H 'content-type: application/json' -d '{\"label\":\"first key\"}'",
    expect: "A key, an expiry, and a compute-unit quota. Only its hash is stored.",
    limit:
      "Developer preview, not Launched. There is no service commitment, and the golden-household rounding divergence is tracked below.",
  },
  {
    id: "mcp",
    name: "MCP server",
    tier: "preview",
    claim: "Agent clients get search, read, and execute over the same rules.",
    check: "npx -y @axiom-foundation/mcp",
    expect: "Initializes over stdio and lists its tools.",
    limit: "Same preview terms as the API.",
  },
  {
    id: "playground",
    name: "Playground",
    tier: "demo",
    claim:
      "Compiler and evaluator run as WebAssembly in the page. Your inputs do not leave the tab.",
    check: "Open the network panel and run a determination.",
    expect: "No network requests after the engine loads.",
    limit:
      "Runs a small loaded program, not the full published artifact. What is loaded is named on the page.",
  },
];

/**
 * Conformance is a predicate, not a match rate:
 *
 *   conformant = covered == in_scope
 *             && unexplained_total == 0
 *             && axiom_attributed_open == 0
 *             && no invalid exclusions
 *             && no report defects
 *
 * (axiom-oracles axiom_oracles/conformance/scoreboard.py, `conformant = (`.)
 *
 * A raw match rate is the wrong number to publish, because it counts a residual
 * we have chased to a documented bug in the other engine the same as one we
 * cannot account for. Every mismatch is classified, with evidence, into one of
 * five kinds — and `axiom_encoding_gap` and `unexplained` never count as
 * explained.
 */
export const conformancePredicate = `conformant = covered == in_scope
          && unexplained == 0
          && axiom_attributed_open == 0
          && no invalid exclusions
          && no report defects`;

export interface UsEvidenceRow {
  id: string;
  asOf: string;
  check: string;
  reference: string;
  scale: string;
  result: string;
  href: string;
  linkLabel: string;
}

export const usEvidenceRows: UsEvidenceRow[] = [
  {
    id: "co-snap-conformance",
    check: "Colorado SNAP conformance",
    reference: "PolicyEngine",
    scale: "2,144 comparisons",
    result: "100% of mismatches explained under the conformance predicate.",
    asOf: "Run of July 26, 2026, on PolicyEngine-US 1.705.1, rulespec-us ca2d424 and the Enhanced CPS.",
    href: "https://github.com/TheAxiomFoundation/axiom-oracles",
    linkLabel: "Open conformance evidence",
  },
  {
    id: "co-snap-qc",
    asOf: snapQcAsOf("Colorado"),
    check: "Colorado SNAP QC benefit replay",
    reference: "USDA SNAP QC",
    scale: "856 real FY 2024 administrative cases",
    result:
      "All 856 match at zero tolerance on the benefit Mathematica computes for USDA from each case record and on four intermediate values in the file: gross income, the standard and excess-shelter deductions, and net income. The maximum allotment matches USDA's FY 2024 table in all 856. The file keeps only eligible households, so eligibility is untested.",
    href: "/reports/colorado-snap-qc-fy2024",
    linkLabel: "Read the QC report",
  },
  {
    id: "fiit",
    asOf: "Run of October 14, 2026, on PolicyEngine-US 1.729.0, rulespec-us 172bf04, rules engine 0.1.2 and the pinned populace-us 2024 dataset (f0af251).",
    check: "Federal income tax (fiit)",
    reference: "PolicyEngine",
    scale: "3,881,635 distinct comparisons",
    result: "A comparison count, not a match-rate claim.",
    href: "https://github.com/TheAxiomFoundation/axiom-oracles",
    linkLabel: "Open comparison evidence",
  },
];

export const goldenHousehold = {
  asOf: HOUSEHOLD_AS_OF,
  ledgerAsOf: LEDGER_AS_OF,
  reproducibility: "Stranger-path reproducible",
  tuple: [
    ["snap_eligible", "holds"],
    ["snap_allotment", "478"],
    ["snap_net_income", "226"],
  ] as const,
  certificate:
    "certified: 0 — the API's certified ledger is empty. A program certifies only when axiom-oracles computes all four premises (conformant, exercised, closed, executable) true with zero open defects; this program's certificate reads unavailable because no producer computes closed or executable yet.",
};

export const closurePredicate =
  "repo_closed = every section is encoded or excluded with a stated reason, and pending == 0";

export interface ClosureMetric {
  label: string;
  value: string;
}

export interface ClosureRoot {
  root: string;
  status: "Closed" | "Published debt";
  detail: string;
  metrics?: ClosureMetric[];
  placeholder?: string;
}

export const closureRoots: ClosureRoot[] = [
  {
    root: "10 CCR 2506-1",
    status: "Closed",
    detail:
      "Colorado's rule manual is closed. The ledger has one row for the manual itself and one for each of its 289 sections. The exclusions are the manual's row and eight headings with no text of their own, each with a stated reason.",
    metrics: [
      { label: "Ledger rows", value: "290" },
      { label: "Encoded", value: "281" },
      { label: "Excluded", value: "9" },
      { label: "Pending", value: "0" },
    ],
  },
  {
    root: "7 CFR 273",
    status: "Published debt",
    detail:
      "Content-level review counts a module as encoded only when it computes its section — seven modules declare deferred outputs and stay pending. Every pending provision is a named row.",
    metrics: [
      { label: "Ledger rows", value: "39" },
      { label: "Encoded", value: "2" },
      { label: "Excluded", value: "14" },
      { label: "Pending", value: "23" },
    ],
  },
  {
    root: "7 USC ch. 51",
    status: "Published debt",
    detail:
      "Most of chapter 51 is retailer, EBT, and state-plan administration, excluded with content-grounded reasons. Every pending provision is a named row.",
    metrics: [
      { label: "Ledger rows", value: "827" },
      { label: "Encoded", value: "16" },
      { label: "Excluded", value: "544" },
      { label: "Pending", value: "267" },
    ],
  },
];

export const closureMeaning = {
  asOf: "As of August 7, 2026: axiom-oracles 1093621, axiom-corpus bf97b17 and rulespec-us 1158ba5.",
  repo:
    "Repo closure is the completeness predicate for the law in a declared root. It is not program closure, and it does not claim that a composed program is complete.",
  program:
    "The composed Colorado SNAP program consults a subset of the declared roots and declares",
  declaration: "acknowledged_incomplete: snap_eligible",
  ledgerHref:
    "https://github.com/TheAxiomFoundation/axiom-oracles/tree/main/closure/universes/us-co-snap",
};

/** How we check classifications and coverage. */
export const enforcement = [
  "Evidence is mandatory. A disposition needs a stated mechanism plus arithmetic that reconciles or an upstream citation. Classifications must reconcile numerically, not assert.",
  "The arithmetic is checked. Expressions are evaluated in CI and must equal the claimed value within tolerance.",
  "Citations cannot dangle. Non-URL sources are repo paths and must exist.",
  "Dispositions expire with their sources. When a mismatch moves or disappears, its disposition stops applying rather than silently relabelling a new residual.",
  "The ratchet only turns one way. Covered may rise; unexplained and Axiom-attributed may only fall. CI refuses regressions. Changing the rule for what counts as covered can reset the floor: the latest reset, on October 10, 2026, took the US floor from 36 to 15.",
  {
    detail: `Coverage is tracked separately. CI fails an executable output unless it is mapped to an oracle concept, ruled not comparable, or listed in a public pending file (${formatCount(PENDING_OUTPUTS.count)} US outputs in ${PENDING_OUTPUTS.month}), and fails an output it classes as comparable that companion tests leave out. That check reads the test files without running them; the step that runs companion tests skips modules on the public waiver list below.`,
    asOf: PENDING_OUTPUTS.asOf,
  },
];

export interface OpenIssue {
  id: string;
  asOf: string;
  title: string;
  status: string;
  detail: string;
  evidence?: string;
  fix: string;
}

/**
 * This section is the point of the page. A claim we cannot currently back is
 * more useful to a reader than one we can — it tells them what our labels are
 * worth. Entries leave only when the check passes, not when the copy improves.
 */
export const openIssues: OpenIssue[] = [
  {
    // Counts and their sources: VALIDATION_WAIVERS and RULE_COVERAGE in
    // verification-evidence.ts. The October count and expiry are from
    // known-validation-gaps.yaml at 2066cef61.
    id: "validation-waivers",
    asOf: `${VALIDATION_WAIVERS.asOf} ${OCTOBER_WAIVERS}`,
    title:
      `CI waives validation, companion tests, and proof checks for ${formatCount(VALIDATION_WAIVERS.active)} US modules on a public waiver list`,
    status: `Open — counted ${VALIDATION_WAIVERS.source.date}`,
    detail:
      `rulespec-us keeps a waiver list, known-validation-gaps.yaml. Modules with an active waiver skip three steps of the shared validation workflow: RuleSpec validation, companion tests, and proof and claim checks. On ${VALIDATION_WAIVERS.date}, ${formatCount(VALIDATION_WAIVERS.active)} modules carried an active waiver, and they hold ${formatCount(VALIDATION_WAIVERS.rules)} of our ${formatCount(RULE_COVERAGE.totalRules)} US rules (counted against axiom-oracles' per-rule file of the same day). A separate step reruns validation and any companion tests for each of them, and fails if a module now passes or fails differently from what its waiver records. That day, all ${formatCount(VALIDATION_WAIVERS.active)} still failed validation and ${formatCount(VALIDATION_WAIVERS.companionFailures)} also failed their companion tests. Each waiver names an owner, an issue, and an expiry date: all ${formatCount(VALIDATION_WAIVERS.active)} expire on ${VALIDATION_WAIVERS.expires}, and ${formatCount(VALIDATION_WAIVERS.linkedToIssue782)} link to rulespec-us#782, which tracks the waiver list as a merge bypass. On October 2, 2026, the list had 1,940 active waivers due to expire on December 21, 2026, and we have since extended that date.`,
    evidence:
      `git clone https://github.com/TheAxiomFoundation/rulespec-us && cd rulespec-us\ngit show ${VALIDATION_WAIVERS.source.commit.slice(0, 9)}:known-validation-gaps.yaml | grep -c '^    active:'\n${VALIDATION_WAIVERS.active}`,
    fix: "Repair a waived module until it validates, then delete its waiver.",
  },
  {
    id: "api-rounding",
    asOf: API_CHECK,
    // The compatibility-contract entry that sat below this one met its own
    // exit condition: rulespec-us#1233 emits artifact_format_version, every
    // program in program-artifacts-6a52ca15aa43 and later carries it, and the
    // contract-versus-reality gate passed on 2026-08-09.
    title:
      "The hosted API and the published artifact disagreed on Colorado net income",
    status: "Narrowed — checked 2026-12-14",
    detail:
      "For the released golden household, snap_eligible = holds, snap_allotment = 478, and snap_net_income = 226. On July 27, 2026, the hosted API returned 226.5 for the same household. The daily production check now fails on any value other than 226. The API is Developer preview, not Launched, and this entry stays until the parity gate's cross-surface leg passes.",
    evidence:
      "# parity gate, 2026-07-27\n[FAIL   ] cross-surface: api.snap_net_income=226.5 != local.snap_net_income=226\n# the Colorado response shown at https://api.axiom.org/docs\n\"snap_benefit_amount\": 478,\n\"snap_net_income\": 226",
    fix: "Point the parity gate at this household's current file in axiom-oracles, rerun its cross-surface leg against the production API (axiom-api#115), and remove this entry when it passes.",
  },
];

/** Depth ladder — stated so a reader can choose how far to go. */
export const ladder = [
  {
    depth: "Five minutes",
    what: "How the system is put together, layer by layer.",
    href: "/stack",
    label: "The stack",
  },
  {
    depth: "Thirty minutes and a terminal",
    what: "Run the checks on this page yourself.",
    href: "#check",
    label: "Check it yourself",
  },
  {
    depth: "Everything",
    what: "The code, the encodings, the release history, the open issues.",
    href: "https://github.com/TheAxiomFoundation",
    label: "GitHub",
  },
];

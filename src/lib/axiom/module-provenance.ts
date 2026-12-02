/**
 * Where a landed module's bytes came from: the provenance of the rule bytes
 * on the default branch, not how the PR that carried them was opened.
 *
 * The authoritative signal is the signed owner manifest the encoder's
 * signing step writes beside each module, at
 * `.axiom/encoding-manifests/<module path>.json` (or
 * `<jurisdiction>/.axiom/encoding-manifests/<rest>.json`), read at the commit
 * that brought the module to the default branch. A module counts as encoder
 * output only when that manifest is signed, lists the module in
 * `applied_files`, and its `sha256` equals the module's bytes at that commit.
 * The manifest's `tool` then names the producer:
 *
 *   - `axiom-encode encode ...`: a hosted encode run (signing happens only
 *     in axiom-encode's hosted workflow);
 *   - `axiom-encode promote-reviewed-candidate`: a local-queue encode whose
 *     reviewed candidate the promotion lane signed;
 *   - any other tool (`repair-*`, `sign-applied-files`, generators,
 *     `manual-apply-manifest`, ...): signed by a repair, backfill or
 *     generator tool, not an encode;
 *   - no manifest, an unsigned one, one that does not list the module, or
 *     bytes that differ from it: a direct change, written outside the
 *     encoder (or edited after signing).
 *
 * The collector reads the manifests and stores the result per row
 * (`pipeline_attempts.provenance`, see provenanceRecord). Until a row has
 * it, a dispatch falls back to what its dispatch record asked for (a
 * promotion run signs a local-queue encode), and a PR merged without a
 * dispatch is not measured. PR titles are never read.
 */

/** The provenance class of one module's bytes. */
export type ProvenanceClass = "hosted_encode" | "local_promoted" | "signed_tool" | "direct";

/** Every class, strongest provenance first. */
export const PROVENANCE_CLASSES: ProvenanceClass[] = ["hosted_encode", "local_promoted", "signed_tool", "direct"];

export const PROVENANCE_LABELS: Record<ProvenanceClass, string> = {
  hosted_encode: "Hosted encode run",
  local_promoted: "Local-queue encode, promoted",
  signed_tool: "Signed by a repair or backfill tool",
  direct: "Direct change",
};

/** What one module's manifest check found. */
export interface ModuleProvenance {
  class: ProvenanceClass;
  /** The manifest's `tool`, when there is a manifest. */
  tool: string | null;
  /** The manifest's `run_id` (the signing run), when it names one. */
  run_id: string | null;
  /** Why a module is a direct change, or which manifest made it encoder output. */
  reason: string;
}

/** One row's check, stored as `pipeline_attempts.provenance`. */
export interface ProvenanceRecord {
  /** The default-branch commit the module bytes and manifests were read at. */
  commit: string;
  checked_at: string;
  /** By module path. */
  modules: Record<string, ModuleProvenance>;
}

/** How a row's class was found: its own manifest check, or a labelled fallback. */
export type ProvenanceBasis = "manifest" | "dispatch_record" | "before_dispatch_record" | "host_run";

/**
 * When axiom-encode's dispatch record started (the first run with a "Record
 * dispatch" job, axiom-encode run 43290017621, which was also the first
 * promotion-lane signing run). A dispatch before it with no record was a
 * hosted encode; one after it with no record is not measured.
 */
export const DISPATCH_RECORD_SINCE = "2026-11-12T19:00:00Z";

const ENCODE_TOOL_RE = /^axiom-encode encode(?:\s|$)/;
const PROMOTION_TOOL_RE = /^axiom-encode promote-reviewed-candidate(?:\s|$)/;

/** Where a module's signed manifest may sit: at the repo root, or under its jurisdiction folder. */
export function manifestPathsFor(modulePath: string): string[] {
  const stem = modulePath.replace(/\.ya?ml$/, "");
  const paths = [`.axiom/encoding-manifests/${stem}.json`];
  const at = stem.indexOf("/");
  if (at > 0) paths.push(`${stem.slice(0, at)}/.axiom/encoding-manifests/${stem.slice(at + 1)}.json`);
  return paths;
}

/** The class a signed manifest's tool names. */
export function toolClass(tool: string): Exclude<ProvenanceClass, "direct"> {
  if (PROMOTION_TOOL_RE.test(tool)) return "local_promoted";
  if (ENCODE_TOOL_RE.test(tool)) return "hosted_encode";
  return "signed_tool";
}

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

function samePath(entry: string, path: string): boolean {
  return entry === path || path.endsWith(`/${entry}`) || entry.endsWith(`/${path}`);
}

/**
 * Classify one module from its bytes' SHA-256 at the landing commit and the
 * manifest found for it there (parsed JSON; `null` when there is none;
 * `"unreadable"` when the file does not parse). `moduleSha256` is null when
 * the module is not at that commit (deleted since): that is not measured,
 * so the caller stores nothing for it.
 */
export function classifyModule(path: string, moduleSha256: string | null, manifest: unknown): ModuleProvenance | null {
  if (moduleSha256 === null) return null;
  const direct = (reason: string, tool: string | null = null, runId: string | null = null): ModuleProvenance => ({
    class: "direct",
    tool,
    run_id: runId,
    reason,
  });
  if (manifest === null || manifest === undefined) return direct("no signed encoding manifest");
  if (manifest === "unreadable" || typeof manifest !== "object" || Array.isArray(manifest)) return direct("encoding manifest does not parse");
  const m = manifest as Record<string, unknown>;
  const tool = text(m.tool);
  const runId = m.run_id == null ? null : String(m.run_id);
  const signature = m.signature as Record<string, unknown> | null | undefined;
  if (!signature || typeof signature !== "object" || !text(signature.value)) return direct("encoding manifest is not signed", tool, runId);
  const files = Array.isArray(m.applied_files) ? m.applied_files : [];
  const entry = files.find(
    (f): f is { path: string; sha256?: unknown } => !!f && typeof f === "object" && typeof (f as { path?: unknown }).path === "string" && samePath((f as { path: string }).path, path)
  );
  if (!entry) return direct("signed manifest does not list the module", tool, runId);
  if (entry.sha256 !== moduleSha256) return direct("module bytes differ from the signed manifest", tool, runId);
  if (!tool) return { class: "signed_tool", tool: null, run_id: runId, reason: "signed manifest names no tool" };
  return { class: toolClass(tool), tool, run_id: runId, reason: `signed manifest (${tool})` };
}

/** What the collector read for one module at the landing commit. */
export interface ModuleRead {
  /** SHA-256 of the module file's bytes; null when it is not at the commit. */
  sha256: string | null;
  /**
   * Every manifest found at manifestPathsFor, in that order (parsed, or
   * "unreadable" when it does not parse); empty for none. rulespec-us holds
   * both copies for some modules (the repo root's and the jurisdiction
   * folder's), and one of them can be stale.
   */
  manifests: unknown[];
}

/**
 * Classify a module against every manifest found for it: the one that
 * vouches for its bytes wins (the strongest class among those), so a stale
 * second copy does not make it a direct change. With none that does, the
 * first manifest's reason.
 */
export function classifyAgainst(path: string, moduleSha256: string | null, manifests: unknown[]): ModuleProvenance | null {
  if (!manifests.length) return classifyModule(path, moduleSha256, null);
  const results = manifests.map((m) => classifyModule(path, moduleSha256, m));
  if (results[0] === null) return null;
  const vouched = results.filter((r): r is ModuleProvenance => !!r && r.class !== "direct");
  vouched.sort((a, b) => PROVENANCE_CLASSES.indexOf(a.class) - PROVENANCE_CLASSES.indexOf(b.class));
  return vouched[0] ?? results[0];
}

/**
 * A row's record from what was read at its landing commit; null when
 * nothing was read. A module no longer at that commit gets no class, so a
 * row whose modules all moved keeps an empty record: checked, not measured,
 * and not read again for the same commit.
 */
export function provenanceRecord(commit: string, reads: Map<string, ModuleRead>, checkedAt: string): ProvenanceRecord | null {
  if (!reads.size) return null;
  const modules: Record<string, ModuleProvenance> = {};
  for (const [path, read] of [...reads].sort((a, b) => a[0].localeCompare(b[0]))) {
    const result = classifyAgainst(path, read.sha256, read.manifests);
    if (result) modules[path] = result;
  }
  return { commit, checked_at: checkedAt, modules };
}

/** The weakest class among a row's modules: a row with one direct module is a direct change. */
export function weakestClass(classes: Iterable<ProvenanceClass>): ProvenanceClass | null {
  let worst: ProvenanceClass | null = null;
  for (const c of classes) {
    if (worst === null || PROVENANCE_CLASSES.indexOf(c) > PROVENANCE_CLASSES.indexOf(worst)) worst = c;
  }
  return worst;
}

/** A stored record, or null when the value is not one (an older row, a hand-edited value). */
export function asProvenanceRecord(value: unknown): ProvenanceRecord | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ProvenanceRecord>;
  if (typeof v.commit !== "string" || !v.modules || typeof v.modules !== "object") return null;
  const modules: Record<string, ModuleProvenance> = {};
  for (const [path, m] of Object.entries(v.modules)) {
    if (m && typeof m === "object" && PROVENANCE_CLASSES.includes((m as ModuleProvenance).class)) modules[path] = m as ModuleProvenance;
  }
  return { commit: v.commit, checked_at: typeof v.checked_at === "string" ? v.checked_at : "", modules };
}

/** The fields of a pipeline_attempts row the row's class reads. */
export interface ProvenanceInput {
  id: string;
  dispatched_at: string;
  provenance?: unknown;
  dispatch_record?: { kind: string | null } | null;
}

/**
 * A row's class and how it was found. The manifest check wins. Without it,
 * a dispatch's record names the lane (`promotion`: a local-queue encode the
 * run signed; any other kind: a hosted encode), a dispatch before the
 * record existed was a hosted encode, and a module the encoder wrote inside
 * another run came from that hosted run. A PR merged without a dispatch has
 * no fallback: not measured (null).
 */
export function rowProvenance(
  row: ProvenanceInput,
  source: "dispatch" | "outside" | "dependent"
): { class: ProvenanceClass; basis: ProvenanceBasis } | null {
  const record = asProvenanceRecord(row.provenance);
  const checked = record ? weakestClass(Object.values(record.modules).map((m) => m.class)) : null;
  if (checked) return { class: checked, basis: "manifest" };
  if (source === "outside") return null;
  const kind = row.dispatch_record?.kind ?? null;
  // A module written inside another run takes its host run's lane (the collector copies its dispatch record).
  if (source === "dependent") return kind === "promotion" ? { class: "local_promoted", basis: "host_run" } : { class: "hosted_encode", basis: "host_run" };
  if (kind === "promotion") return { class: "local_promoted", basis: "dispatch_record" };
  if (kind) return { class: "hosted_encode", basis: "dispatch_record" };
  if (Date.parse(row.dispatched_at) < Date.parse(DISPATCH_RECORD_SINCE)) return { class: "hosted_encode", basis: "before_dispatch_record" };
  return null;
}

/** Each module's class from the row's manifest check, by path (only the modules it classified). */
export function moduleClasses(row: Pick<ProvenanceInput, "provenance">): Record<string, ProvenanceClass> {
  const record = asProvenanceRecord(row.provenance);
  const out: Record<string, ProvenanceClass> = {};
  for (const [path, m] of Object.entries(record?.modules ?? {})) out[path] = m.class;
  return out;
}

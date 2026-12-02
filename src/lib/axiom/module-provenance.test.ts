import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  asProvenanceRecord,
  classifyAgainst,
  classifyModule,
  DISPATCH_RECORD_SINCE,
  manifestPathsFor,
  moduleClasses,
  provenanceRecord,
  rowProvenance,
  toolClass,
  weakestClass,
  type ModuleRead,
} from "./module-provenance";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** A signed owner manifest, shaped like the encoder's applied-rulespec manifests. */
function manifest(tool: string, path: string, bytes: string, extra: Record<string, unknown> = {}) {
  return {
    schema_version: "axiom-encode/applied-rulespec/v5",
    tool,
    run_id: "46027357011",
    applied_files: [
      { path, sha256: sha(bytes) },
      { path: path.replace(/\.yaml$/, ".test.yaml"), sha256: sha("tests") },
    ],
    signature: { algorithm: "ed25519-domain-v1", key_id: "sha256:k", value: "c2ln" },
    ...extra,
  };
}

const MODULE = "us-ga/policies/dfcs/snap/3375/block-6.yaml";
const BYTES = "format: rulespec/v1\nrules: []\n";

describe("classifyModule", () => {
  it("reads a promotion-lane manifest as a local-queue encode", () => {
    expect(classifyModule(MODULE, sha(BYTES), manifest("axiom-encode promote-reviewed-candidate", MODULE, BYTES))).toEqual({
      class: "local_promoted",
      tool: "axiom-encode promote-reviewed-candidate",
      run_id: "46027357011",
      reason: "signed manifest (axiom-encode promote-reviewed-candidate)",
    });
  });

  it("reads an encode manifest as a hosted encode run, flags and all", () => {
    expect(classifyModule(MODULE, sha(BYTES), manifest("axiom-encode encode --apply", MODULE, BYTES))?.class).toBe("hosted_encode");
    expect(toolClass("axiom-encode encode --apply --replace-legacy-rulespec-path")).toBe("hosted_encode");
    expect(toolClass("axiom-encode encode")).toBe("hosted_encode");
    // An encoder tool whose name only starts like "encode" is not an encode.
    expect(toolClass("axiom-encode encoded-fixture")).toBe("signed_tool");
  });

  it("reads a repair, backfill or generator manifest as signed by a tool, not an encode", () => {
    for (const tool of ["axiom-encode sign-applied-files", "axiom-encode repair-proof-import-hashes", "axiom-encode deterministic/manual repair", "codex-assisted axiom-encode apply manifest"]) {
      expect(classifyModule(MODULE, sha(BYTES), manifest(tool, MODULE, BYTES))?.class).toBe("signed_tool");
    }
  });

  it("reads every gap between the bytes and a signed manifest as a direct change", () => {
    const tool = "axiom-encode promote-reviewed-candidate";
    expect(classifyModule(MODULE, sha(BYTES), null)).toMatchObject({ class: "direct", reason: "no signed encoding manifest", tool: null });
    expect(classifyModule(MODULE, sha(BYTES), "unreadable")).toMatchObject({ class: "direct", reason: "encoding manifest does not parse" });
    expect(classifyModule(MODULE, sha(BYTES), manifest(tool, MODULE, BYTES, { signature: null }))).toMatchObject({ class: "direct", reason: "encoding manifest is not signed", tool });
    expect(classifyModule(MODULE, sha(BYTES), manifest(tool, "us-ga/other.yaml", BYTES))).toMatchObject({ class: "direct", reason: "signed manifest does not list the module" });
    // Edited after signing: the manifest stands for other bytes.
    expect(classifyModule(MODULE, sha(`${BYTES}# edited\n`), manifest(tool, MODULE, BYTES))).toMatchObject({ class: "direct", reason: "module bytes differ from the signed manifest", tool });
  });

  it("matches a manifest path written from the rulespec root or the repo root", () => {
    const rooted = manifest("axiom-encode encode --apply", "rulespec-us/us-ga/policies/dfcs/snap/3375/block-6.yaml", BYTES);
    expect(classifyModule(MODULE, sha(BYTES), rooted)?.class).toBe("hosted_encode");
    const short = manifest("axiom-encode encode --apply", "policies/dfcs/snap/3375/block-6.yaml", BYTES);
    expect(classifyModule(MODULE, sha(BYTES), short)?.class).toBe("hosted_encode");
  });

  it("takes the manifest copy that vouches for the bytes when the root and jurisdiction copies differ", () => {
    const tool = "axiom-encode promote-reviewed-candidate";
    const stale = manifest(tool, MODULE, "older bytes");
    const current = manifest(tool, MODULE, BYTES);
    expect(classifyAgainst(MODULE, sha(BYTES), [stale, current])?.class).toBe("local_promoted");
    expect(classifyAgainst(MODULE, sha(BYTES), [stale])).toMatchObject({ class: "direct", reason: "module bytes differ from the signed manifest" });
    expect(classifyAgainst(MODULE, sha(BYTES), [])).toMatchObject({ class: "direct", reason: "no signed encoding manifest" });
  });

  it("does not measure a module that is not at the commit", () => {
    expect(classifyModule(MODULE, null, manifest("axiom-encode encode --apply", MODULE, BYTES))).toBeNull();
  });
});

describe("manifestPathsFor", () => {
  it("looks at the repo root and under the jurisdiction folder", () => {
    expect(manifestPathsFor("us-az/statutes/46/292.yaml")).toEqual([".axiom/encoding-manifests/us-az/statutes/46/292.json", "us-az/.axiom/encoding-manifests/statutes/46/292.json"]);
    expect(manifestPathsFor("statutes.yaml")).toEqual([".axiom/encoding-manifests/statutes.json"]);
  });
});

describe("a merge train", () => {
  // rulespec-us#2651-like: each member is classed on its own, at the train's merge commit.
  const promoted = "us-ga/policies/dfcs/snap/3375/block-6.yaml";
  const hosted = "us/statutes/7/2015/f.yaml";
  const edited = "us-pa/policies/snap/560-8/block-10.yaml";
  const unsigned = "us-ia/policies/hhs/em/7-a/page-14.yaml";
  const repaired = "us/statutes/7/2014/c.yaml";
  const reads = new Map<string, ModuleRead>([
    [promoted, { sha256: sha("a"), manifests: [manifest("axiom-encode promote-reviewed-candidate", promoted, "a")] }],
    [hosted, { sha256: sha("b"), manifests: [manifest("axiom-encode encode --apply", hosted, "b")] }],
    [edited, { sha256: sha("c-edited"), manifests: [manifest("axiom-encode promote-reviewed-candidate", edited, "c")] }],
    [unsigned, { sha256: sha("d"), manifests: [] }],
    [repaired, { sha256: sha("e"), manifests: [manifest("axiom-encode repair-imported-test-inputs", repaired, "e")] }],
    ["us/gone.yaml", { sha256: null, manifests: [] }],
  ]);
  const record = provenanceRecord("2f6a0ace", reads, "2026-12-02T15:00:00Z")!;

  it("classes every member, and leaves a module gone from the commit unclassed", () => {
    expect(record.commit).toBe("2f6a0ace");
    expect(moduleClasses({ provenance: record })).toEqual({
      [promoted]: "local_promoted",
      [hosted]: "hosted_encode",
      [edited]: "direct",
      [unsigned]: "direct",
      [repaired]: "signed_tool",
    });
  });

  it("gives the train row its weakest class", () => {
    expect(rowProvenance({ id: "pr:rulespec-us#2651:x", dispatched_at: "2026-11-28T06:00:00Z", provenance: record }, "outside")).toEqual({ class: "direct", basis: "manifest" });
    expect(weakestClass(["hosted_encode", "local_promoted"])).toBe("local_promoted");
    expect(weakestClass([])).toBeNull();
  });

  it("records nothing when nothing was read", () => {
    expect(provenanceRecord("c", new Map(), "t")).toBeNull();
    // Read, but every module gone: an empty record, checked and not read again.
    expect(provenanceRecord("c", new Map([["x.yaml", { sha256: null, manifests: [] }]]), "t")).toEqual({ commit: "c", checked_at: "t", modules: {} });
  });
});

describe("rowProvenance", () => {
  const before = "2026-11-01T00:00:00Z";
  const after = "2026-11-20T00:00:00Z";

  it("prefers the manifest check, then the dispatch record, then the date", () => {
    const checked = { commit: "c", checked_at: "t", modules: { "x.yaml": { class: "direct", tool: null, run_id: null, reason: "" } } };
    expect(rowProvenance({ id: "1", dispatched_at: after, provenance: checked, dispatch_record: { kind: "promotion" } }, "dispatch")).toEqual({ class: "direct", basis: "manifest" });
    expect(rowProvenance({ id: "1", dispatched_at: after, dispatch_record: { kind: "promotion" } }, "dispatch")).toEqual({ class: "local_promoted", basis: "dispatch_record" });
    expect(rowProvenance({ id: "1", dispatched_at: after, dispatch_record: { kind: "queue" } }, "dispatch")).toEqual({ class: "hosted_encode", basis: "dispatch_record" });
    expect(rowProvenance({ id: "1", dispatched_at: before }, "dispatch")).toEqual({ class: "hosted_encode", basis: "before_dispatch_record" });
    expect(Date.parse(before)).toBeLessThan(Date.parse(DISPATCH_RECORD_SINCE));
  });

  it("does not measure a recent dispatch with no record, or a PR merge with no check", () => {
    expect(rowProvenance({ id: "1", dispatched_at: after, dispatch_record: null }, "dispatch")).toBeNull();
    expect(rowProvenance({ id: "pr:r#1:x.yaml", dispatched_at: before }, "outside")).toBeNull();
    // An empty record (every module gone) is no class either.
    expect(rowProvenance({ id: "pr:r#1:x.yaml", dispatched_at: before, provenance: { commit: "c", checked_at: "t", modules: {} } }, "outside")).toBeNull();
  });

  it("gives a module written inside another run its host's class", () => {
    expect(rowProvenance({ id: "dep:1", dispatched_at: after }, "dependent")).toEqual({ class: "hosted_encode", basis: "host_run" });
    expect(rowProvenance({ id: "dep:1", dispatched_at: after, dispatch_record: { kind: "promotion" } }, "dependent")).toEqual({ class: "local_promoted", basis: "host_run" });
  });

  it("ignores a stored value that is not a record", () => {
    expect(asProvenanceRecord("x")).toBeNull();
    expect(asProvenanceRecord({ commit: "c", modules: { "a.yaml": { class: "bogus" } } })).toEqual({ commit: "c", checked_at: "", modules: {} });
  });
});

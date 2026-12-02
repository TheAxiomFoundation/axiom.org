-- Where the landed module bytes came from.
--
-- For each row that reached a rulespec-* default branch, the collector reads
-- every landed module's signed encoding manifest
-- (`.axiom/encoding-manifests/<module path>.json`) at the commit that brought
-- the module there, and checks that the manifest is signed, lists the module
-- and holds its SHA-256. The manifest's `tool` names the producer
-- (src/lib/axiom/module-provenance.ts):
--
--   provenance  { "commit": text,          -- the landing commit read
--                 "checked_at": timestamptz,
--                 "modules": { "<module path>": {
--                     "class": "hosted_encode" | "local_promoted"
--                            | "signed_tool" | "direct",
--                     "tool": text | null,  -- the manifest's tool
--                     "run_id": text | null, -- the manifest's signing run
--                     "reason": text } } }
--
-- Nullable and derived; scripts/collect-encoding-pipeline.mjs writes it only
-- once it exists, and the page reads rows without it (a row with none is
-- "provenance not measured"). A check is kept while the row's landing
-- commit is the one it read, so it is read once per landing; the first
-- passes after this migration read the history, newest landing first
-- (--provenance-lookups per pass).

alter table encodings.pipeline_attempts
  add column if not exists provenance jsonb;

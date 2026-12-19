#!/usr/bin/env bun
/**
 * Snapshot the GitHub part of three /ops data sets, so a page view and
 * /api/ops/flow make no GitHub call (src/lib/axiom/ops-github-snapshot.ts):
 *
 *   corpus_view      the Program coverage tab's corpus panel: rulespec repos,
 *                    their toolchain pins, axiom-corpus's open PRs and last
 *                    publish run
 *   ingest_events    the Pipeline tab's ingest stations: axiom-corpus's
 *                    publish runs (120 days), the PRs their commits name,
 *                    and when each rulespec repo first pinned each release
 *   workflow_health  the workflow alerts of /api/ops/flow: state and runs of
 *                    each watched workflow
 *
 * One row per data set in encodings.ops_github_snapshots (migration
 * 20261219120000_ops_github_snapshots.sql), replaced each pass. The pass reads
 * GitHub on this repository's Actions token (its own 1,000-an-hour budget),
 * batches GraphQL, reads only the pin history added since the last pass, and
 * sends every REST read with the ETag of the last pass, so an unchanged
 * answer is a 304 that GitHub does not count. It logs its requests.
 *
 * Usage:
 *   SUPABASE_URL=https://<project>.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   GITHUB_TOKEN=... \
 *   bun scripts/collect-ops-github.mjs
 *
 *   # Dry run: no database read or write; the rows go to a file. --previous
 *   # reads an earlier dry run's file as the last pass (incremental reads).
 *   GITHUB_TOKEN=... bun scripts/collect-ops-github.mjs --out /tmp/ops-github.json [--previous /tmp/ops-github.json]
 *
 * AXIOM_API_ARTIFACTS_TOKEN (optional, actions:read on the private axiom-api
 * repo) reads axiom-api's two workflows; without it they show as unknown.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "../src/lib/supabase-client.ts";
import { collectOpsGithub, createGitHubReader, emptyCounts, newSlots } from "../src/lib/axiom/ops-github-collect.ts";
import { OPS_GITHUB_SNAPSHOT_SCHEMA, OPS_GITHUB_SNAPSHOT_TABLE } from "../src/lib/axiom/ops-github-snapshot.ts";
import { releaseRoot } from "../src/lib/axiom/pipeline-ingest.ts";

const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const outPath = argValue("--out");
const previousPath = argValue("--previous");
const dryRun = !!outPath;

const githubToken = process.env.GITHUB_TOKEN;
if (!githubToken) {
  console.error("Missing GITHUB_TOKEN.");
  process.exit(1);
}
const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!dryRun && (!supabaseUrl || !supabaseKey)) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const supabase = dryRun
  ? null
  : createClient(supabaseUrl, supabaseKey, {
      db: { schema: "encodings" },
      auth: { autoRefreshToken: false, persistSession: false },
    });

/** The last pass's rows by data set; rows of another schema version are not used. */
async function readPrevious() {
  let rows = [];
  if (previousPath) {
    rows = JSON.parse(readFileSync(previousPath, "utf8"));
  } else if (supabase) {
    const { data, error } = await supabase.from(OPS_GITHUB_SNAPSHOT_TABLE).select("dataset,schema_version,generated_at,payload,state");
    if (error) {
      throw new Error(
        `encodings.${OPS_GITHUB_SNAPSHOT_TABLE}: ${error.message} (apply supabase/migrations/20261219120000_ops_github_snapshots.sql first)`,
      );
    }
    rows = data ?? [];
  }
  return Object.fromEntries(rows.filter((row) => row.schema_version === OPS_GITHUB_SNAPSHOT_SCHEMA).map((row) => [row.dataset, row]));
}

/** Release names in corpus.release_objects; empty when unread (every pin is then checked against the manifests). */
async function readRegistered() {
  if (!supabase) return new Set();
  const names = new Set();
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase.schema("corpus").from("release_objects").select("release_name").range(from, from + page - 1);
    if (error) {
      console.warn(`corpus.release_objects not read (${error.message}); checking every pin against the manifests`);
      return new Set();
    }
    for (const row of data) names.add(row.release_name);
    if (data.length < page) return names;
  }
}

const previous = await readPrevious();
const registered = await readRegistered();
const counts = emptyCounts();
const slots = newSlots();
const github = createGitHubReader({ token: githubToken, etags: previous.ingest_events?.state?.etags, counts, slots });
const workflowEtags = previous.workflow_health?.state?.etags;
const ownWorkflows = createGitHubReader({ token: githubToken, etags: workflowEtags, counts, slots });
const apiToken = process.env.AXIOM_API_ARTIFACTS_TOKEN || null;
const apiWorkflows = apiToken ? createGitHubReader({ token: apiToken, etags: workflowEtags, counts, slots }) : null;

const rows = await collectOpsGithub({
  readers: { github, workflows: (repo) => (repo === "axiom-api" ? apiWorkflows : ownWorkflows) },
  counts,
  previous,
  registered,
  // The jurisdiction each release is cut for, by name (its scopes are too large to read here).
  releaseJurisdictions: [...new Set([...registered].map(releaseRoot))],
});

for (const row of rows) {
  const errors = row.payload.errors ?? [];
  if (errors.length) console.warn(`${row.dataset}: not read this pass: ${errors.join("; ")}`);
}
const unknown = rows.find((row) => row.dataset === "workflow_health").payload.workflows.filter((w) => !w.read);
if (unknown.length) console.warn(`workflow_health: not read: ${unknown.map((w) => `${w.repo}/${w.file}`).join(", ")}`);

if (dryRun) {
  writeFileSync(outPath, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`Wrote ${rows.length} rows to ${outPath}`);
} else {
  const { error } = await supabase.from(OPS_GITHUB_SNAPSHOT_TABLE).upsert(rows, { onConflict: "dataset" });
  if (error) throw new Error(`encodings.${OPS_GITHUB_SNAPSHOT_TABLE}: ${error.message}`);
  console.log(`Wrote ${rows.length} snapshot rows (generated ${rows[0].generated_at})`);
}
console.log(
  `GitHub API requests this pass: ${counts.rest} REST (${counts.restNotModified} answered 304, not counted by GitHub), ` +
    `${counts.graphql} GraphQL (${counts.graphqlCost} points)`,
);

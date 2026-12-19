-- The GitHub part of three /ops data sets, collected out of band.
--
-- scripts/collect-ops-github.mjs (a step of collect-encoding-pipeline.yml,
-- every 30 minutes, on the repository's own Actions token) writes one row per
-- data set; with AXIOM_OPS_GITHUB_SNAPSHOT=1 in Vercel the /ops loaders read
-- these rows instead of calling GitHub, so a page view and /api/ops/flow make
-- no GitHub call. See src/lib/axiom/ops-github-snapshot.ts for the payloads.
--
--   corpus_view      the Program coverage tab's corpus panel
--   ingest_events    the Pipeline tab's ingest stations
--   workflow_health  the workflow alerts of /api/ops/flow
--
-- Every column is derived and safe to recompute; the collector replaces each
-- row every pass.

create table if not exists encodings.ops_github_snapshots (
  dataset         text primary key
                  check (dataset in ('corpus_view', 'ingest_events', 'workflow_health')),
  schema_version  integer not null,      -- payload shape; the site ignores a row of another version
  generated_at    timestamptz not null,  -- when the pass that wrote the row started
  payload         jsonb not null,        -- what the loader would have read from GitHub
  state           jsonb not null default '{}', -- the collector's memory (ETags, pin history); the site does not read it
  calls           jsonb                  -- GitHub requests of the pass: rest, restNotModified, graphql, graphqlCost
);

-- Readable like the other /ops tables, written by the collector's service
-- role. The public roles get the columns the site reads, not the
-- collector's `state`.
alter table encodings.ops_github_snapshots enable row level security;

drop policy if exists "ops_github_snapshots are publicly readable"
  on encodings.ops_github_snapshots;
create policy "ops_github_snapshots are publicly readable"
  on encodings.ops_github_snapshots for select using (true);

-- A column grant adds to a table grant: take any table-wide select away first.
revoke select on encodings.ops_github_snapshots from anon, authenticated;
grant select (dataset, schema_version, generated_at, payload, calls)
  on encodings.ops_github_snapshots to anon, authenticated;
grant select, insert, update, delete on encodings.ops_github_snapshots to service_role;

# Axiom

Axiom website + app (axiom.org; app.axiom-foundation.org is the retired
app host and redirects there). Deploys
to Vercel (project `axiom-foundation`, team `axiom-foundation`).

This file holds the repository's agent instructions for every tool.
`CLAUDE.md` only imports it, so add or change rules here.

## Routing model

The proxy (`src/proxy.ts`) owns which surface serves a URL:

- A two-letter jurisdiction path (`/us/...`, `/nz/...`, `/us-co/...`) renders
  the **v2 app** at `src/app/axiom/v2/[...segments]`: browse depth (≤3
  segments) → `BrowseView`, section depth → the v2 reader, and a deeper
  container whose children the navigation index lists → `BrowseView` again.
- Canada is the exception: `/ca/...` stays on the v1 tree browser
  (`src/app/axiom/[[...segments]]`), because its corpus rows navigate by
  `provision_id` and the v2 reader resolves by citation path only
  (`V1_ONLY_JURISDICTIONS`). `/canada/...` redirects to `/ca/...`.
- `/app` serves the graph, the Plane (`src/app/axiom/graph`). `/graph` and
  `/start` redirect to it.
- `/encoded/...` and `/search` are served from their `/axiom` mounts.
- On axiom.org, marketing pages, `/` included, and `/ops` pass through
  unchanged. The retired app host redirects its page requests to axiom.org.

Bare citation paths are canonical — never generate `/axiom/v2/...` hrefs.

## Links

Import `Link` from `@/components/link`, never from `next/link`. Ours never
preloads: Next's default fetches the page behind every link near the viewport,
so each page view would also ask for the whole menu and every row of a list.
`src/components/link.test.tsx` fails on a direct import.

## Data sources

- **Corpus text** (`corpus.current_provisions`, `current_navigation_nodes`):
  Supabase, read server-side. Tree reads name the view through
  `NAVIGATION_NODES_VIEW` (`src/lib/axiom/navigation-index/table.ts`), never
  the `navigation_nodes` table, and `src/test/navigation-view-reads.test.ts`
  fails on a new read of the table. The DB is _release-pointer-based_, with one
  pointer per (jurisdiction, document class) pair
  (`corpus.active_scope_pointer`): each pair serves the signed release its
  pointer names. Activating a release upstream (axiom-corpus) points every pair
  it covers at it, so what those pairs serve can change at once. A pair already
  on that release keeps its pointer, and every other pair stays on the release
  that serves it.
  The v2 corpus pages read through `src/lib/axiom/corpus-page-reads.ts`:
  each read unit (a path's resolution, a section's corpus reads, its
  encodings, a browse level) is kept in the Data Cache per citation path,
  tagged `corpus-pages` and `corpus-pages:<jurisdiction>`, for 24 h (corpus
  text) or 1 h (anything with encodings), per deployment. Every database read
  in a unit stops after `OPS_DB_TIMEOUT_MS` and shares the `/ops` skip window
  (`src/lib/axiom/corpus-read.ts`). A unit with a failed (any error status
  but 406), skipped or pending read, or a unit that ran 1.5 s or more (a
  caller may have used its fallback), is served to that request only and
  never cached. A read that failed is never taken for "no rows": it throws a
  `DataUnavailableError` (`src/lib/data-unavailable.ts`). When the law itself
  (a provision, its subsections, its level or a list) didn't load, the page
  shows the unavailable screen; when only its rules didn't, it shows the law
  and one line in place of the rules (`RulesUnavailable`); an interface
  answers 503. Only side information (neighbours, citations, program links)
  may be left out without a word.
- **RuleSpec encodings**: `encodings.rulespec_files` mirror first (live-synced
  from the rulespec-* repos). The section reader first asks it once whether it
  holds nothing for a provision (`indexHoldsNothing`); only a plain empty answer
  skips the look-up path by path. The stored run is next. The legacy GitHub-raw
  fallback is left to the older reader and to provisions that name their own
  rule file (`rulespec_path`). Never add
  request-time GitHub reads to hot paths. Each mirror row's
  `source_citation_paths` records every corpus provision declared by its module
  and proof atoms, and `value_citation_paths` records the singular module source
  plus paths cited by every proof atom except `import` and `ordering`. These
  arrays are search aids. The section reader keys its **Encoded from this
  provision** group on the materialized `encodings.rule_citations` index, which
  stores one row per rule and cited provision. It fetches the first 120 rules by
  grounding rank and module path, renders every name collision with a stable
  module-qualified alias, and reports an exact rule overflow count. The
  `rulespec_files` array lookup remains only as a rollout fallback while the
  additive rule index is unavailable.
- **Encoding pipeline** (`encodings.pipeline_attempts`): one row per
  targeted re-encode dispatch, followed through its signed manifest PR (and
  what holds it: failing or cancelled checks, reviewers), the merge (a merge
  into a side branch reaches main only through that branch's own PR,
  `pr_via_*`), the `rulespec_files` index (matched by commit), axiom-api's nightly compile
  sweep, its jurisdiction's validation on main (waiver-aware), and any
  axiom-oracles comparison report. From axiom-encode 0.2.2157 each try in
  `tries` also carries its start, whole time and phases (with a check
  phase's time by tool), and `encode_loop` keeps the encoder's loop clock;
  the ledger timeline draws the tries on the run's clock from them. Older
  records lack both and read as "not timed". A dispatch whose encode step
  ran and left no encoder record takes how the encode ended
  (`encode_exit_status`, `encode_exit_rule`, `encode_last_phase`) from the
  encoder's row for the run in `encodings.live_encoding_runs`
  (`runner.github_run_id`, axiom-encode #1750 on; `outcome_status` and
  `error_rule` once the encoder sends them); a run no live row names reads
  as "not on record".
  Two more kinds of rows, told apart by id (`attemptSource`, no extra
  column): `pr:<repo>#<n>:<module path>`, one module file a PR merged into a
  rulespec-* default branch with no dispatch behind it (from 2026-07-22; each
  pass lists PRs merged since a day before the last pass and reads only new
  PRs' files, older ones are carried in their rows; its citation is the
  module's declared singular source when that is its one
  `value_citation_paths` entry and not the module's own citation or one
  above it, else the index's `citation_path`), and
  `dep:<encoding_runs id>`, a module the encoder wrote inside another
  citation's run (a source or dependent lane), with `queue_ref`
  `dependent:<run id>`. Encoder records share no session with their run, so
  the host is the same repo family's run whose encode window holds the
  record, then the encoder version. Both go through the same joins after the
  merge. A signed PR that holds only its manifest
  (`.axiom/encoding-manifests/<module>.json`, the promotion lane's PR into a
  candidate's branch) stands for that module once its side branch's PR or a
  merge train that replaced it carried the module to main, at that PR's merge
  commit; that PR then has no row of its own for the module. A new link to
  a merge train needs the train's file list, read in that pass, to hold the
  module and the signed manifest (`carrierFileLookups` names the trains to
  read); stored rows name modules only and make no new link, and a link an
  earlier pass recorded is kept. A citation's
  status comes from its newest attempt; attempts at the same time (modules
  of one PR) give the least advanced stage.
  Citation views (stages, ledger, journey, bundles' latest stage)
  include them; run statistics (flow, attempts, versions, the weekly runs,
  approvals) count dispatches only, and cost adds the dependent records.
  `scripts/collect-encoding-pipeline.mjs` rebuilds it every 30 minutes from
  GitHub and Supabase (and dispatches the index sync after merges); the pace
  comes from `collector-heartbeat.yml`, which starts the collector workflow
  every 30 minutes and then itself (GitHub runs the collector's own cron only
  a few times a day). In production, `/ops` and `/ops/journey` read encoding
  attempts from Supabase, never from GitHub at request time. Two `/ops` panels
  do read GitHub, through `unstable_cache`, so filling or refreshing the cache
  can reach it: the Pipeline tab's (`?tab=line`) ingest stations
  (`pipeline-ingest-data.ts`, 15 minutes) and the corpus panel on the Program
  coverage tab's overview (`corpus-releases.ts`, 5 minutes). The ingest read
  includes the corpus panel's, and the full `/api/ops/flow` answer (no nonempty
  `citation` and no `accepted` parameter) adds workflow health
  (`workflow-health.ts`, 5 minutes).
  Every `readSupabaseRows` call stops after `OPS_DB_TIMEOUT_MS` (4 s,
  `src/lib/axiom/ops-live.ts`) unless the caller sets `timeoutMs` (the
  ingest paging waits 15 s). A network error, a gateway status (502-504,
  520-527) or two timeouts in a row mean the database did not answer: reads
  then fail at once for `OPS_DB_RETRY_MS` (30 s); one slow read alone does
  not. Each `/ops` tab then shows the last good copy this server instance
  holds, with one "We’re doing some maintenance. Showing the last saved
  data, from <time>." line, or one "We’re doing some maintenance. Please
  try again in a few minutes." line. A 404 (no table) or a plain 500 is an answer, not an
  outage.
- **Tier projections** (`src/lib/axiom/tier-projections.ts`, the "When each
  tier finishes" table on the `/ops` Program coverage overview): per tier and
  program, provisions landed per week over the last 4 weeks, whether the line
  works on it (a targeted run in the last 7 days, `latest_run_at`, or a
  landing in the last week), what is left (runnable, or blocked: the corpus
  does not hold it) and the finish of the runnable ones at the 2-week and
  4-week pace. It reads only the bundle tables: current counts
  (`program_bundles`), five weekly days of `program_bundle_snapshots` and the
  documents' `latest_run_at`. Landed is the rise in done provisions (encoded
  or unvalidated). Snapshots hold state bundles only, so a program's federal
  history is its smallest state bundle's, used only while the current counts
  show a state with nothing landed of its own; otherwise the row has no pace.
  A row with no pace, or with nothing runnable, shows no date; snapshots
  older than 3 days give no pace. Under it, "SNAP by state"
  (`program-states.ts`): each state's own layer of the full bundle (its
  bundle's counts less the federal bundle's): documents and those the corpus
  holds, documents whole (complete or unvalidated), provisions landed, refused
  (`failed`) and not tried, landed per week, and the bundle's `parity`. A
  state is finished when every document is whole and it has a comparison.
  `?target=YYYY-MM-DD` adds the pace that date needs.
- **Program bundles** (`encodings.program_bundle_documents`): the documents of
  each delivery tier of the 13 core programs (axiom-corpus
  `manifests/program-bundles/<program>.yaml`: screener-level parity and the
  full document bundle, a federal layer `us/<program>` plus a layer per state
  `us-<st>/<program>`; a state's page and counts add the federal layer), each
  measured against the served corpus, every module's
  rules and deferrals (`rulespec_files.raw_yaml`), the RuleSpec repos'
  `known-validation-gaps.yaml` waivers and `pipeline_attempts`. A provision
  counts as encoded only when a rule cites it; a module's declared source,
  section-wide proof atoms and rule sources naming a whole section are not
  proof (they make it partly encoded). Section-wide: a US Code or CFR section
  or above (by depth, though the corpus holds a CFR section as one leaf); in
  state law, a node the corpus holds provisions under, so a citation of a
  state section the corpus holds whole encodes it. A document's provisions are the corpus
  nodes under its path and linked under it (`parent_path` misses some
  sections, and a chapter or subpart links sections outside its path), less
  any document under it in the same tier, so each provision counts once.
  Tier 1 holds the plan's documents (each counts all its provisions) and the
  provisions the reference model cites (each counts alone; one cited inside
  another cited one counts with it). In Tier 1 a whole citation of a section counts its provisions; a whole
  citation of a container (a title, chapter, part, public or session law,
  register issue, compilation or whole manual, read from the served
  identifiers and labels) is one reference and counts once. In Tier 2 a
  corpus leaf with cited provisions under it counts as those, plus the rest
  of the leaf in its own state unless the leaf is encoded whole. The by-state
  grid counts a jurisdiction's documents once across programs
  (`counts.jurisdiction`, the program where each is least done). A collector dry
  run with `--local-scopes <release TSV> --local-base <data/corpus>` previews
  what activating a release changes.
  `scripts/collect-program-bundles.mjs` rebuilds them in the pipeline
  collector's workflow: a run that GitHub's own cron starts skips the pass when
  the last one is less than five hours old (`--every 5`; the cron starts late
  and skips runs, so a clock window misses), and a dispatched run, the
  heartbeat's included, has no such check; in production the `/ops` "Program
  coverage" tab (a programs × states grid, `?tab=programs&program=<program>`,
  and one bundle's page, `?tab=programs&bundle=<jurisdiction>/<program>`) reads
  its bundles only from the tables, and the ledger and journey name each
  encoding's bundle and tier from them and link into that tab. The tab counts
  provisions unless the address says `count=documents`, and a state's row in the
  grid shows the state's own layer beside its bundle: the bundle's counts less
  the federal layer's, which is exact because the collector counts a state's
  bundle as the federal rows and the state's rows together in one pass (a
  read between its write batches can pair rows of two passes; the row then
  says its counts are being refreshed). A bundle's page opens in the same
  count. The old
  `?tab=bundles` links and the old `/ops/bundles/<id>` address only redirect.
- **Known differences from the law** (`src/data/known-differences/<bundle>.json`,
  one file per program, listed in `src/lib/axiom/known-differences.ts`): a
  reviewed list, not collected. `/ops/known-differences/<bundle id>` renders
  it, and the bundle's page in the Program coverage tab links to it. Known
  differences of a program without its own list go in `other-programs.json`
  (`/ops/known-differences/other-programs`); each row's `bundles` names the
  bundle pages that link to it, and `rules` holds the landed rules with a wrong
  result in one stated case. Change an amount, condition or citation only
  from a new review, and set `checkedOn`.
- **Everything executable** (packages, graphs, calculate): the hosted
  axiom-api via `src/lib/axiom/runtime/api.ts`, server-side only.

## Environment variables

Dev needs `.env.local` (gitignored) with:

- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` — copy from
  `.env.production` (`next dev` does not load `.env.production`).
- `AXIOM_RUNTIME_API_KEY` — hosted axiom-api key (server-side only; in Vercel
  env for deploys). Without it, runtime features render nothing and pages
  otherwise behave identically.
- `AXIOM_RUNTIME_API_BASE` — optional; point at a local axiom-api
  (`http://localhost:8787/v1`) to develop against unreleased endpoints. A
  keyless base override counts as configured.
- `AXIOM_OPS_PIPELINE_FILE` — optional, dev only: a collector dry run
  (`bun scripts/collect-encoding-pipeline.mjs --out <file>`) that `/ops`
  reads instead of `encodings.pipeline_attempts`.
- `AXIOM_OPS_BUNDLES_FILE` — optional, dev only: a bundle collector dry run
  (`bun scripts/collect-program-bundles.mjs --out <file>`, `--bundle <yaml>`
  for a bundle file not yet on axiom-corpus main) that the Program coverage tab
  reads instead of the tables.
- `AXIOM_GITHUB_TOKEN` — set in Production; optional in dev. The `/ops`
  Pipeline tab's ingest stations read axiom-corpus's PRs and every rulespec
  repo's pin history through GitHub's GraphQL API with it (cached 15
  minutes). Without it, Corpus ingest has no times and Release pin shows as
  not measured (`GH_TOKEN=$(gh auth token) bun run dev` works locally).
- `NEXT_PUBLIC_GRAPH_VIEWER_URL` — optional override for the graph-viewer
  deep-link target.

Local axiom-api (for runtime endpoint development), from an axiom-api checkout:

```bash
AXIOM_RUNTIME_SOURCE=compiled \
  AXIOM_COMPILED_PACKAGES_FILE=data/compiled-packages.current.json npm run dev
```

## Commands

- `bun run dev` — dev server (localhost:3000)
- `bun run test` — vitest (builds packages/ui first)
- `bun run build` — production build + typecheck. The typecheck reads
  `tsconfig.build.json`, which leaves out files named `*.test.*`, `*.spec.*`,
  `test.*` or `spec.*` and those under `__tests__` or `__mocks__`, so keep
  fixtures in those files in sync with types by hand. A fixture or helper
  under another name, such as `src/test/setup.ts`, can still fail it. A path
  added to `exclude` in `tsconfig.json` goes in `tsconfig.build.json` too.
  The packages/ui check runs first, on its own `tsconfig.json`.

## After pushing changes

**Always verify Vercel deploy succeeded:**

```bash
vercel ls 2>&1 | head -5
```

If status is "Error", run `bun run build` locally to see the issue.

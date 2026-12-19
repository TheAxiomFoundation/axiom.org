import { availableGraphCitations } from "@/lib/axiom/ops-graph-availability";
import { corpusLookupPathsForCitation } from "@/lib/axiom/ops-citations";
import { ownLevelName } from "@/lib/axiom/jurisdiction-names";
import { NAVIGATION_NODES_VIEW } from "@/lib/axiom/navigation-index/table";
import { CAPACITY_HEARTBEAT_WINDOW_MS } from "@/lib/ingest-capacity";
import { supabaseHeaders } from "@/lib/supabase-headers";
import {
  DB_UNREACHABLE,
  dbSkipped,
  isUnreachableStatus,
  markDbUnreachable,
  noteDbAnswered,
  noteDbTimeout,
  OPS_DB_TIMEOUT_MS,
} from "@/lib/axiom/ops-live";

/** The database answered with an error (a missing table, a bad query). */
class SupabaseAnswered extends Error {}
/** The database did not answer; the message starts with DB_UNREACHABLE. */
class SupabaseUnreachable extends Error {}

const STATUS_REVALIDATE_SECONDS = 300;

const ENCODING_STATUS_KEY = "supabase://encodings.encoding_runs";
/** How far back live_encoding_runs rows stay in the ops payload (by
 *  heartbeat). Generous because the ledger leans on live rows for history
 *  until manifest syncs land in encoding_runs. */
const LIVE_RUN_WINDOW_HOURS = 7 * 24;

export type CorpusArtifactSource = "supabase";

export interface EncodingStatusRun {
  /** True only after the graph serving API confirms a viewable graph. */
  graph_available?: boolean;
  id: string;
  timestamp: string;
  citation: string | null;
  total_duration_ms: number | null;
  agent_type: string | null;
  agent_model: string | null;
  data_source: string | null;
  has_issues: boolean | null;
  session_id: string | null;
  encoder_version: string | null;
}

/** Machine identity attached by axiom-encode to a live run. */
export interface LiveEncodingRunner {
  hostname?: string;
  username?: string;
  platform?: string;
  pid?: number;
  is_ci?: boolean;
  /** "public_ingest" when the row arrived via the credential-free ingest
   *  route (self-reported); absent for trusted direct writes. */
  reported_via?: string;
}

/**
 * One in-flight (or recently finished) `axiom-encode encode` invocation,
 * heartbeated by the encoder while it runs. A `running` row whose heartbeat
 * has gone stale means the encoder died mid-run.
 */
export interface LiveEncodingRun {
  id: string;
  citation: string;
  status: string;
  started_at: string;
  last_heartbeat_at: string;
  finished_at: string | null;
  phase: string | null;
  attempt: number | null;
  backend: string | null;
  model: string | null;
  encoder_version: string | null;
  run_id: string | null;
  runner: LiveEncodingRunner | null;
}

/** What /ops reads: its initial render and its /api/ops/encoding poll. */
export interface EncodingOpsStatus {
  refreshed_at: string;
  latest_runs: EncodingStatusRun[];
  live_runs: LiveEncodingRun[];
  /** Human-readable corpus labels keyed by navigation path
   *  (`us/statute/26` → "INTERNAL REVENUE CODE") for the citations that
   *  appear in latest_runs and live_runs. Best-effort. */
  citation_labels?: Record<string, string>;
  /** Confirmed source-document roots, keyed by the original run citation. */
  citation_document_paths?: Record<string, string>;
}

export interface CorpusStatusArtifact<T> {
  key: string;
  source: CorpusArtifactSource | null;
  value: T | null;
  error: string | null;
}

export interface SupabaseRestConfig {
  url: string;
  anonKey: string;
}

export async function getEncodingStatus(
  options: { fresh?: boolean } = {}
): Promise<CorpusStatusArtifact<EncodingOpsStatus>> {
  try {
    return {
      key: ENCODING_STATUS_KEY,
      source: "supabase",
      value: await readEncodingStatusFromSupabase(options),
      error: null,
    };
  } catch (error) {
    return {
      key: ENCODING_STATUS_KEY,
      source: null,
      value: null,
      error: errorMessage(error),
    };
  }
}

async function readEncodingStatusFromSupabase(
  options: { fresh?: boolean } = {}
): Promise<EncodingOpsStatus> {
  const config = getSupabaseRestConfig();
  if (!config) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY is not configured");
  }

  const fetchOptions: SupabaseFetchOptions = { fresh: options.fresh };
  const now = Date.now();
  const liveWindowStart = new Date(now - LIVE_RUN_WINDOW_HOURS * 60 * 60 * 1000).toISOString();
  const capacityStart = new Date(now - CAPACITY_HEARTBEAT_WINDOW_MS).toISOString();
  // Older installations may have no live table. Keep either read usable
  // when the other fails.
  const readLive = (query: Record<string, string>) =>
    readSupabaseRows<LiveEncodingRun>(
      config,
      "encodings",
      "live_encoding_runs",
      {
        select:
          "id,citation,status,started_at,last_heartbeat_at,finished_at,phase,attempt,backend,model,encoder_version,run_id,runner",
        ...query,
      },
      fetchOptions
    ).catch(() => []);

  const [latestRuns, history, active] = await Promise.all([
    readSupabaseRows<EncodingStatusRun>(
      config,
      "encodings",
      "encoding_runs",
      {
        select:
          "id,timestamp,citation,total_duration_ms,agent_type,agent_model,data_source,has_issues,session_id,encoder_version",
        order: "timestamp.desc",
        limit: "60",
      },
      fetchOptions
    ),
    readLive({
      last_heartbeat_at: `gte.${liveWindowStart}`,
      order: "started_at.desc",
      limit: "200",
    }),
    // Newer starts can push a still-running encoder out of recent history.
    readLive({
      status: "eq.running",
      last_heartbeat_at: `gte.${capacityStart}`,
      order: "last_heartbeat_at.desc",
      limit: "500",
    }),
  ]);
  const byId = new Map(history.map((run) => [run.id, run]));
  for (const run of active) {
    const prior = byId.get(run.id);
    // A finish in history wins if the two reads straddle that write.
    if (
      !prior ||
      (prior.status === "running" && Date.parse(run.last_heartbeat_at) > Date.parse(prior.last_heartbeat_at))
    ) {
      byId.set(run.id, run);
    }
  }
  const liveRuns = [...byId.values()].sort(
    (a, b) => Date.parse(b.started_at) - Date.parse(a.started_at)
  );

  const [citationMetadata, graphCitations] = await Promise.all([
    readCitationMetadata(
      config,
      [
        ...latestRuns.map((run) => run.citation),
        ...liveRuns.map((run) => run.citation),
      ],
      fetchOptions
    ),
    availableGraphCitations(latestRuns),
  ]);

  return {
    refreshed_at: new Date().toISOString(),
    latest_runs: latestRuns.map((run) => ({
      ...run,
      graph_available: run.citation != null && graphCitations.has(run.citation),
    })),
    live_runs: liveRuns,
    citation_labels: citationMetadata.labels,
    citation_document_paths: citationMetadata.documentPaths,
  };
}

export interface RecentCorpusScope {
  jurisdiction: string;
  document_class: string;
  version: string;
}

/** Rows per read (the REST API returns at most 1,000), and reads at most. */
const RECENT_SCOPE_PAGES = 5;
const RECENT_SCOPE_PAGE = 1000;
/** Ingest days each place shows. */
const RECENT_PLACE_DAYS = 3;

/**
 * The ingest batches of the active corpus release — the ops dashboard's
 * "recently ingested" feed, newest first. Scope versions are the ingest
 * batches themselves and start with their ingest date (e.g.
 * `2026-08-04-dk-full-parity-tier1`), so the feed orders by version: an
 * activation re-syncs every scope whose release it changes, so a scope's
 * `synced_at` says when the release moved, not when it was ingested.
 * Versions without a leading date are left out. Reads every page, up to
 * RECENT_SCOPE_PAGES of them, so each place has its newest days.
 * Best-effort: failures return an empty list.
 */
export async function getRecentCorpusScopes(): Promise<RecentCorpusScope[]> {
  const config = getSupabaseRestConfig();
  if (!config) return [];
  try {
    const scopes: RecentCorpusScope[] = [];
    for (let page = 0; page < RECENT_SCOPE_PAGES; page++) {
      const rows = await readSupabaseRows<RecentCorpusScope>(
        config,
        "corpus",
        "current_release_scopes",
        {
          select: "jurisdiction,document_class,version",
          version: "match.^[0-9]{4}-[0-9]{2}-[0-9]{2}-",
          order: "version.desc,jurisdiction.asc,document_class.asc",
          limit: String(RECENT_SCOPE_PAGE),
          offset: String(page * RECENT_SCOPE_PAGE),
        }
      );
      scopes.push(...rows);
      if (rows.length < RECENT_SCOPE_PAGE) break;
    }
    return scopes;
  } catch {
    return [];
  }
}

export interface RecentIngestDay {
  /** YYYY-MM-DD. */
  day: string;
  /** By version, numbers in numeric order (title 8 before title 20). */
  scopes: RecentCorpusScope[];
}

export interface RecentIngestPlace {
  /** A US state (`us-co`), the US federal level (`us`), or a country (`uk`). */
  place: string;
  /** Its newest ingest days, newest first. */
  days: RecentIngestDay[];
}

/** The ingest date a scope version starts with. */
export function versionDate(version: string): string | null {
  return /^(\d{4}-\d{2}-\d{2})-/.exec(version)?.[1] ?? null;
}

/**
 * The place a scope is listed under: a US state and the US federal level
 * are each their own place; elsewhere the country is (`uk-wakefield` is
 * under `uk`, `be-bru` under `be`).
 */
export function ingestPlace(jurisdiction: string): string {
  const parts = jurisdiction.split("-");
  return parts[0] === "us" ? parts.slice(0, 2).join("-") : parts[0];
}

/**
 * Recent scopes by place, then by ingest day: the place ingested most
 * recently first (US Federal first on a tie, then by name), each with its
 * newest `dayLimit` days. A wave ingests dozens of places on one day,
 * which a flat list would show as one long run of rows.
 */
export function groupRecentScopes(
  scopes: RecentCorpusScope[],
  dayLimit = RECENT_PLACE_DAYS,
): RecentIngestPlace[] {
  const places = new Map<string, Map<string, RecentCorpusScope[]>>();
  for (const scope of scopes) {
    const day = versionDate(scope.version);
    if (!day) continue;
    const place = ingestPlace(scope.jurisdiction);
    const days = places.get(place) ?? new Map<string, RecentCorpusScope[]>();
    days.set(day, [...(days.get(day) ?? []), scope]);
    places.set(place, days);
  }
  return [...places.entries()]
    .map(([place, days]) => {
      const sorted = [...days.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([day, dayScopes]) => ({
          day,
          scopes: [...dayScopes].sort((a, b) =>
            a.version.localeCompare(b.version, "en", { numeric: true }),
          ),
        }));
      return { place, days: sorted.slice(0, dayLimit) };
    })
    .sort(
      (a, b) =>
        b.days[0].day.localeCompare(a.days[0].day) ||
        Number(b.place === "us") - Number(a.place === "us") ||
        ownLevelName(a.place).localeCompare(ownLevelName(b.place)),
    );
}

const CITATION_LABEL_LOOKUP_LIMIT = 200;
/** Citations per batched lookup: their ancestor paths stay under the lookup limit. */
const CITATION_METADATA_BATCH = 25;

export interface CitationMetadata {
  labels: Record<string, string>;
  documentPaths: Record<string, string>;
}

/**
 * Names and source documents for any number of citations (the /ops
 * ledger's), read in batches so a whole jurisdiction fits the lookup
 * limit. Empty where Supabase is not configured or a batch fails.
 */
export async function getCitationMetadata(citations: string[]): Promise<CitationMetadata> {
  const config = getSupabaseRestConfig();
  if (!config) return { labels: {}, documentPaths: {} };
  const unique = [...new Set(citations)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += CITATION_METADATA_BATCH) {
    batches.push(unique.slice(i, i + CITATION_METADATA_BATCH));
  }
  const results = await Promise.all(
    batches.map((batch) =>
      readCitationMetadata(config, batch, {}).catch(() => ({ labels: {}, documentPaths: {} }))
    )
  );
  return {
    labels: Object.assign({}, ...results.map((result) => result.labels)),
    documentPaths: Object.assign({}, ...results.map((result) => result.documentPaths)),
  };
}

/**
 * Resolve human-readable labels for run citations from corpus navigation
 * nodes. Best-effort: label coverage is partial and a lookup failure never
 * takes down the encoding status.
 */
async function readCitationMetadata(
  config: SupabaseRestConfig,
  citations: Array<string | null>,
  options: SupabaseFetchOptions,
): Promise<{
  labels: Record<string, string>;
  documentPaths: Record<string, string>;
}> {
  const paths = new Set<string>();
  for (const citation of citations) {
    if (!citation) continue;
    const ancestors = corpusLookupPathsForCitation(citation);
    // Include shallower ancestors too: source-document depth varies by corpus.
    const deepest = ancestors.at(-1);
    if (deepest) {
      const segments = deepest.split("/");
      for (let depth = 3; depth <= segments.length; depth++) {
        paths.add(segments.slice(0, depth).join("/"));
      }
    }
  }
  const list = [...paths].slice(0, CITATION_LABEL_LOOKUP_LIMIT);
  if (list.length === 0) return { labels: {}, documentPaths: {} };

  const rows = await readSupabaseRows<{ path: string; label: string | null }>(
    config,
    "corpus",
    NAVIGATION_NODES_VIEW,
    {
      select: "path,label",
      // Filter on path, the indexed lookup key that matches this query as
      // written: one IN list of paths that can span jurisdictions.
      path: `in.(${list.map((p) => `"${p}"`).join(",")})`,
      limit: String(CITATION_LABEL_LOOKUP_LIMIT),
    },
    options,
  ).catch(() => [] as Array<{ path: string; label: string | null }>);

  const labels: Record<string, string> = {};
  for (const row of rows) {
    const label = row.label?.trim();
    if (label) labels[row.path] = label;
  }

  // Source roots have no parent. Unlike a fixed path depth, this distinguishes
  // agency folders from actual documents, regardless of the corpus layout.
  const provisions = await readSupabaseRows<{
    citation_path: string | null;
    heading: string | null;
    parent_id: string | null;
  }>(
    config,
    "corpus",
    "current_provisions",
    {
      select: "citation_path,heading,parent_id",
      citation_path: `in.(${list.map((p) => `"${p}"`).join(",")})`,
      limit: String(CITATION_LABEL_LOOKUP_LIMIT),
    },
    options,
  ).catch(() => []);

  // Parentless provisions, and whether each has a heading of its own.
  const roots = new Map<string, boolean>();
  const provisionLabels = new Set<string>();
  for (const row of provisions) {
    if (!row.citation_path) continue;
    const heading = row.heading?.trim();
    if (heading && !provisionLabels.has(row.citation_path)) {
      labels[row.citation_path] = heading;
      provisionLabels.add(row.citation_path);
    }
    if (row.parent_id === null) roots.set(row.citation_path, (roots.get(row.citation_path) ?? false) || !!heading);
  }
  const documentPaths: Record<string, string> = {};
  for (const citation of citations) {
    if (!citation) continue;
    const leaf = corpusLookupPathsForCitation(citation).at(-1);
    if (!leaf) continue;
    const root = documentRootFor(leaf, roots);
    if (root) documentPaths[citation] = root;
  }
  return { labels, documentPaths };
}

/**
 * The source document a corpus path sits in: the shallowest parentless node
 * at or above it (on a "/" boundary) that has a heading of its own, else the
 * shallowest parentless one. The corpus leaves some sections without a parent
 * (`us/statute/26/32` beside `us/statute/26`), so the deepest would split one
 * code into a document per section; a parentless node without a heading is a
 * stray part (`us/regulation/42/435/603/b`), or a folder of documents that
 * have their own (`us-az/manual/des/faa5`).
 */
export function documentRootFor(leaf: string, roots: Map<string, boolean>): string | null {
  const above = [...roots]
    .filter(([path]) => leaf === path || leaf.startsWith(`${path}/`))
    .sort(([a], [b]) => a.length - b.length);
  return (above.find(([, headed]) => headed) ?? above[0])?.[0] ?? null;
}

export interface SupabaseFetchOptions {
  fresh?: boolean;
  /** How long to wait for an answer; default OPS_DB_TIMEOUT_MS (the /ops page reads). */
  timeoutMs?: number;
}

function supabaseCacheOptions(options: SupabaseFetchOptions): RequestInit {
  return options.fresh
    ? { cache: "no-store" }
    : ({ next: { revalidate: STATUS_REVALIDATE_SECONDS } } as RequestInit);
}

export async function readSupabaseRows<T>(
  config: SupabaseRestConfig,
  schema: string,
  table: string,
  query: Record<string, string>,
  options: SupabaseFetchOptions = {}
): Promise<T[]> {
  // After the database did not answer, fail at once for a while instead of
  // waiting again (ops-live.ts).
  if (dbSkipped()) {
    throw new Error(`${DB_UNREACHABLE}: ${schema}.${table} not read`);
  }
  const timeoutMs = options.timeoutMs ?? OPS_DB_TIMEOUT_MS;
  // Only a no-store read proves the database answered: a cached read may be
  // a Data Cache hit (patch-fetch gives no reliable mark), and a hit between
  // two timeouts must not reset their count.
  const answered = !!options.fresh;
  let value: unknown;
  try {
    const response = await fetch(supabaseRestUrl(config, table, query), {
      headers: supabaseRestHeaders(config, schema),
      ...supabaseCacheOptions(options),
      signal: AbortSignal.timeout(timeoutMs),
    } as RequestInit);

    if (!response.ok) {
      const text = `Supabase returned ${response.status} for ${schema}.${table}`;
      if (isUnreachableStatus(response.status)) {
        markDbUnreachable();
        throw new SupabaseUnreachable(`${DB_UNREACHABLE}: ${text}`);
      }
      if (answered) noteDbAnswered();
      throw new SupabaseAnswered(text);
    }
    if (answered) noteDbAnswered();
    value = await response.json().catch((error: unknown) => {
      // An answer that is not JSON is an answer, not an outage.
      if (error instanceof SyntaxError) throw new SupabaseAnswered(errorMessage(error));
      throw error;
    });
  } catch (error) {
    if (error instanceof SupabaseAnswered || error instanceof SupabaseUnreachable) throw error;
    // No answer: the timeout, a network error, or a body cut off. One slow
    // read alone does not skip the database; two in a row, or a network
    // error, do.
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    if (timedOut) noteDbTimeout();
    else markDbUnreachable();
    throw new SupabaseUnreachable(
      `${DB_UNREACHABLE}: ${timedOut ? `no answer within ${timeoutMs / 1000} s` : errorMessage(error)} for ${schema}.${table}`
    );
  }

  if (!Array.isArray(value)) {
    throw new Error(`Supabase returned a non-array payload for ${schema}.${table}`);
  }
  return value as T[];
}

export function supabaseRestUrl(
  config: SupabaseRestConfig,
  table: string,
  query: Record<string, string>
): string {
  const url = new URL(`/rest/v1/${table}`, ensureTrailingSlash(config.url));
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function supabaseRestHeaders(
  config: SupabaseRestConfig,
  schema: string
): Record<string, string> {
  return {
    ...supabaseHeaders(config.anonKey),
    "Accept-Profile": schema,
  };
}

export function getSupabaseRestConfig(): SupabaseRestConfig | null {
  const url = cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  if (!url || !anonKey) {
    return null;
  }

  return { url, anonKey };
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

function errorMessage(error: unknown): string {
  return redactSensitiveError(error instanceof Error ? error.message : String(error));
}

function cleanEnvValue(value: string | undefined): string | undefined {
  const cleaned = value?.replaceAll("\\n", "\n").trim();
  return cleaned || undefined;
}

function redactSensitiveError(message: string): string {
  return message
    .replace(
      /AWS4-HMAC-SHA256 Credential=[^"]+/g,
      "AWS4-HMAC-SHA256 Credential=[redacted]"
    )
    .replace(/Signature=[0-9a-f]+/gi, "Signature=[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [redacted]")
    .replace(/\bsb_[A-Za-z0-9._~+/=-]+/g, "[redacted]");
}

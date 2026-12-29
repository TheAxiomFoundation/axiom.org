/**
 * Server-side client for the hosted Axiom API's runtime-package
 * surface: the package registry and per-program rule graphs. This is
 * the app's first integration with the hosted API — everything
 * executable (packages, graphs, later calculate) comes from here,
 * while corpus text stays on Supabase.
 *
 * Env-gated: without AXIOM_RUNTIME_API_KEY every call resolves to an
 * empty result and pages render exactly as before. The key must stay
 * server-side — client components consume derived data through
 * server props, never this module.
 */

import { answersItsVersion, atItsVersion, reportOtherVersion, versionedPath } from "./package-versions";
import type { WithheldOutputs } from "./withheld";

// The hosted API's canonical host. api.axiom.org is an alias the API owns,
// so a rename on the hosting side cannot break this default the way the old
// axiom-api-eta.vercel.app name could.
const DEFAULT_BASE = "https://api.axiom.org/v1";
const REQUEST_TIMEOUT_MS = 4000;
const CALCULATE_TIMEOUT_MS = 15000;
const REVALIDATE_SECONDS = 600;

export interface RuntimePackageSummary {
  program_id: string;
  jurisdiction: string;
  runtime_id: string;
  mode: "fixture" | "compiled";
  /** `partial`: it runs, and gives no answer for the results in `withheld`. */
  status: "ready" | "partial" | "unavailable";
  withheld?: WithheldOutputs[];
  default_outputs: string[];
  output_count?: number;
  entity_count?: number;
  input_count?: number;
  /** Certified-serving counts: how much of the package the ledger
   *  actually lets the API serve. Zero means "nothing certified yet",
   *  a real state distinct from a missing package. */
  certified_node_count?: number;
  certified_output_count?: number;
}

/** Subset of the API's GraphRuleNode the app consumes. */
export interface GraphRuleNode {
  legalId: string;
  name: string;
  fileLegalId: string;
  kind: "derived" | "parameter";
  source: string | null;
  sourceUrl: string | null;
  ruleDeps: string[];
  inputDeps: string[];
}

export interface ProgramGraph {
  rules: GraphRuleNode[];
  ownOutputs: string[];
  terminalOutputs: string[];
}

/**
 * Configured means either a key (hosted API) or an explicit base
 * override (a local axiom-api instance, which runs without auth).
 */
export function isRuntimeApiConfigured(): boolean {
  return Boolean(
    process.env.AXIOM_RUNTIME_API_KEY || process.env.AXIOM_RUNTIME_API_BASE
  );
}

function apiBase(): string {
  return (process.env.AXIOM_RUNTIME_API_BASE ?? DEFAULT_BASE).replace(
    /\/$/,
    ""
  );
}

type UpstreamTarget =
  | { ok: true; url: string }
  | { ok: false; reason: "invalid_path" | "invalid_base" };

/**
 * The upstream URL for an API path, refused when the path would not land
 * where it says. Paths here are built from request input — node ids,
 * package coordinates, compose focuses — and `encodeURIComponent` leaves
 * `.` and `..` untouched, while URL resolution collapses dot segments
 * (percent-encoded ones included). So `/nodes/%2E%2E/admin/keys` arriving
 * at a proxy route would resolve to `/v1/admin/keys` and be read with this
 * app's key. A path is used only if resolving it changes nothing, and never
 * when it names the admin surface, which the site has no reason to call.
 */
function upstreamTarget(path: string): UpstreamTarget {
  const base = apiBase();
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
  } catch {
    return { ok: false, reason: "invalid_base" };
  }
  let resolved: URL;
  try {
    resolved = new URL(`${base}${path}`);
  } catch {
    return { ok: false, reason: "invalid_path" };
  }
  const basePath = baseUrl.pathname.replace(/\/$/, "");
  const requestedPath = `${basePath}${path}`.split(/[?#]/, 1)[0];
  if (resolved.origin !== baseUrl.origin || resolved.pathname !== requestedPath) {
    return { ok: false, reason: "invalid_path" };
  }
  const relative = resolved.pathname.slice(basePath.length);
  // The API routes on the decoded path (its router applies decodeURI), so
  // the checks below look at what it will see: `/%61dmin` is `/admin` there.
  let routed: string;
  try {
    routed = decodeURI(relative);
  } catch {
    return { ok: false, reason: "invalid_path" };
  }
  if (
    !relative.startsWith("/") ||
    relative.includes("//") ||
    routed.split("/").some((segment) => segment === "." || segment === "..") ||
    /^\/admin(\/|$)/i.test(routed)
  ) {
    return { ok: false, reason: "invalid_path" };
  }
  return { ok: true, url: resolved.href };
}

export function upstreamUrl(path: string): string | null {
  const target = upstreamTarget(path);
  return target.ok ? target.url : null;
}

const INVALID_PATH = {
  status: 400,
  body: { status: "error", error: { code: "invalid_path" } },
} as const;

// A malformed AXIOM_RUNTIME_API_BASE is this deployment's fault, not the
// caller's: answer as an upstream failure, never as a bad request.
const MISCONFIGURED = {
  status: 502,
  body: { status: "error", error: { code: "upstream_misconfigured" } },
} as const;

/**
 * Process-local response cache. Program graphs run 2–3 MB — over the
 * Next.js Data Cache's 2 MB item limit — so `next.revalidate` alone
 * silently refetches them on every render. Fluid Compute reuses
 * instances across requests, so a module-level map recovers the
 * intended ten-minute caching for exactly the payloads the platform
 * cache rejects.
 */
const memoryCache = new Map<string, { at: number; value: unknown }>();
const MEMORY_CACHE_MAX_ENTRIES = 64;

/** Test hook: module-level cache must reset between tests. */
export function _resetRuntimeApiCache() {
  memoryCache.clear();
}

/**
 * Every 2xx payload is a `{ status: "ok", data: … }` envelope;
 * returns the endpoint payload or null on any transport, HTTP, or
 * envelope failure. `fresh` passes the kept copies by, and replaces this
 * instance's.
 */
async function runtimeGet<T>(unversioned: string, { fresh = false }: { fresh?: boolean } = {}): Promise<T | null> {
  if (!isRuntimeApiConfigured()) return null;
  const path = versionedPath(unversioned);
  const cached = fresh ? undefined : memoryCache.get(path);
  if (cached && Date.now() - cached.at < REVALIDATE_SECONDS * 1000) {
    return cached.value as T;
  }
  const url = upstreamUrl(path);
  if (!url) return null;
  const key = process.env.AXIOM_RUNTIME_API_KEY;
  try {
    const response = await fetch(url, {
      headers: key ? { "x-api-key": key } : undefined,
      // fetch forwards custom headers across redirects, even cross-origin;
      // the key goes to the URL checked above and nowhere else.
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: REVALIDATE_SECONDS } }),
    });
    if (!response.ok) return null;
    const envelope = (await response.json()) as {
      status?: string;
      data?: T;
    };
    if (envelope.status !== "ok" || envelope.data === undefined) return null;
    if (memoryCache.size >= MEMORY_CACHE_MAX_ENTRIES) {
      const oldest = memoryCache.keys().next().value;
      if (oldest !== undefined) memoryCache.delete(oldest);
    }
    memoryCache.set(path, { at: Date.now(), value: envelope.data });
    return envelope.data;
  } catch {
    return null;
  }
}

/**
 * Raw envelope passthrough for the in-app graph viewer's proxy
 * routes: the browser gets the upstream `{status, data}` envelope
 * verbatim (the viewer client parses it), the key stays server-side.
 */
export async function runtimeProxyGet(
  path: string,
  options: { timeoutMs?: number; fresh?: boolean } = {},
): Promise<{ status: number; body: unknown }> {
  if (!isRuntimeApiConfigured()) {
    return {
      status: 503,
      body: { status: "error", error: { code: "runtime_unconfigured" } },
    };
  }
  const target = upstreamTarget(versionedPath(path));
  if (!target.ok) {
    const refusal = target.reason === "invalid_base" ? MISCONFIGURED : INVALID_PATH;
    return { status: refusal.status, body: refusal.body };
  }
  const key = process.env.AXIOM_RUNTIME_API_KEY;
  try {
    const response = await fetch(target.url, {
      headers: key ? { "x-api-key": key } : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      ...(options.fresh ? { cache: "no-store" as const } : { next: { revalidate: REVALIDATE_SECONDS } }),
    });
    return { status: response.status, body: await response.json() };
  } catch {
    return {
      status: 502,
      body: { status: "error", error: { code: "upstream_unreachable" } },
    };
  }
}

export async function listRuntimePackages(): Promise<RuntimePackageSummary[]> {
  const data = await runtimeGet<{ packages: RuntimePackageSummary[] }>(
    "/runtime/packages"
  );
  return data?.packages ?? [];
}

export interface RuntimePackageDetail extends RuntimePackageSummary {
  /** Stated for every version but the current one. */
  package_version?: string;
  default_period?: string;
  sample_request?: unknown;
  outputs?: Array<{ name: string; legal_id: string; alias_for?: string }>;
  entities?: Array<{
    entity: string;
    /** How the API names an instance, such as `person:1:{index}`. */
    id_template?: string;
    /** The input whose value says how many instances there are. */
    count_from?: string;
    inputs?: Array<{ name: string; dtype?: string; default?: unknown; no_default?: boolean }>;
  }>;
  household_aliases?: Record<string, string>;
  questions?: PackageQuestion[];
}

/** A yes/no fact that a package asks for and doesn't list among its inputs.
 *  While it is unanswered, the API may leave out a result that depends on it. */
export interface PackageQuestion {
  name: string;
  /** The entity that the answer is about, as in `entities`. */
  entity: string;
  /** The question, for visitors. */
  ask: string;
}

export async function getRuntimePackage(
  jurisdiction: string,
  programId: string,
  options: { fresh?: boolean } = {}
): Promise<RuntimePackageDetail | null> {
  const data = await runtimeGet<{ package: RuntimePackageDetail }>(
    `/runtime/packages/${encodeURIComponent(jurisdiction)}/${encodeURIComponent(
      programId
    )}`,
    options
  );
  if (!data?.package) return null;
  reportOtherVersion(`${jurisdiction}/${programId}`, data.package);
  return atItsVersion(data.package);
}

export interface CalculateTraceEntry {
  rule_id: string;
  variable: string;
  value: number | string | boolean | null;
  sources: string[];
}

/** The verifier vintage a certified response was computed under. */
export interface CertifiedVintage {
  encoding_release: string;
  engine_release: string;
  corpus_release: string;
}

export interface CalculateProvenance {
  ledger_id: string;
  certified_set_version: string;
  vintage: CertifiedVintage;
  certificates: Array<{
    variable: string;
    legal_id: string;
    certificate_id: string;
    claim: string;
  }>;
}

export interface CalculateResult {
  /** Stated for every version but the current one. */
  package_version?: string;
  outputs: Record<string, number | string | boolean | null>;
  trace?: CalculateTraceEntry[];
  /** Present on certified-serving successes: the ledger, vintage and
   *  per-output certificates the computation ran under. */
  provenance?: CalculateProvenance;
  /** Inputs the request left out that took a default, where the runtime
   *  lists them. */
  defaulted_inputs?: Array<{ name: string; value: unknown }>;
  /** Results the runtime left out for this household, with why. */
  withheld?: WithheldOutputs[];
}

/** An input as the scenario form names it: the runtime can name it by its
 *  legal id, `…#input.household_size`. */
export const inputNameOf = (id: string) => (id.split("#").pop() ?? id).replace(/^input\./, "");

/**
 * POST /v1/calculate. Uncached — every run executes.
 *
 * Certified serving refuses requests naming uncertified nodes with a
 * 422 `uncertified_node`; callers must distinguish that (a state to
 * present) from a transport failure, so it surfaces as
 * `{ uncertified: true }` instead of null. A 422 `missing_input`, an input
 * the request left out that has no default, surfaces as `missingInput`: its
 * name, or null when the message doesn't give one. A 422 `withheld_output`, a
 * request that names a result the package gives no answer for, surfaces as
 * `withheldRefusal`.
 *
 * Any other 422 (an output the package doesn't define, say) and a run the
 * engine rejects (502 `runtime_error`) stay null, and `onRefused` is called,
 * so a caller that can ask for less can do so. An engine timeout is a
 * `runtime_error` too, and can't be told from a rejected run here.
 */
export async function runCalculate(
  request: unknown,
  onRefused?: () => void
): Promise<CalculateResult | { uncertified: true } | { missingInput: string | null } | { withheldRefusal: true } | null> {
  if (!isRuntimeApiConfigured()) return null;
  const key = process.env.AXIOM_RUNTIME_API_KEY;
  try {
    const response = await fetch(`${apiBase()}/calculate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { "x-api-key": key } : {}),
      },
      body: JSON.stringify(request),
      redirect: "error",
      signal: AbortSignal.timeout(CALCULATE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      if (response.status === 422 || response.status === 502) {
        let code: string | undefined;
        try {
          const failure = (await response.json()) as {
            error?: { code?: string; message?: string };
          };
          code = failure.error?.code;
          if (response.status === 422 && code === "uncertified_node") {
            return { uncertified: true };
          }
          if (response.status === 422 && code === "missing_input") {
            // The message opens with "Input" and the input's name.
            const id = /^Input (\S+)/.exec(failure.error?.message ?? "")?.[1];
            return { missingInput: id ? inputNameOf(id) : null };
          }
          if (response.status === 422 && code === "withheld_output") {
            return { withheldRefusal: true };
          }
        } catch {
          // Unparseable body — fall through to the generic null.
        }
        if (response.status === 422 || code === "runtime_error") onRefused?.();
      }
      return null;
    }
    const envelope = (await response.json()) as {
      status?: string;
      data?: CalculateResult;
    };
    if (envelope.status !== "ok" || !envelope.data?.outputs) return null;
    if (!answersItsVersion(request, envelope.data)) return null;
    return envelope.data;
  } catch {
    return null;
  }
}

/** Outcome of a run-by-root calculate. `unsupported` is the feature
 *  detector's signal: the upstream API answered 400/404 for the
 *  `{ root }` request shape, i.e. the endpoint isn't deployed yet. */
export type RootCalculateOutcome =
  /** `relationMembership` is what the runtime confirmed: "explicit" only
   *  when its `explicit_relations` echo names every relation the request
   *  sent, i.e. those tuples replaced the membership convention. */
  | {
      kind: "ok";
      result: CalculateResult;
      relationMembership: "explicit" | "convention";
      /** The runtime's `allocated_instances` echo (kind → key → instance
       *  id), present only when it honored `household.instances`
       *  (axiom-api#268); null otherwise. */
      allocatedInstances: unknown;
    }
  /** 422: the engine declined this subtree (compile_failed /
   *  closure_incomplete / uncertified_node) — code and the API's own
   *  message carried through for honest display. */
  | { kind: "refused"; code: string; message: string | null }
  | { kind: "unsupported" }
  | { kind: "failed" };

/**
 * POST /v1/calculate with the run-by-root shape: `{ root: <file
 * legal id>, facts, variables }` — same response envelope as the
 * program-coordinates shape. Unlike `runCalculate`, upstream 400/404
 * are surfaced distinctly so callers can feature-detect the endpoint
 * and hide the run affordance instead of erroring.
 */
export async function runCalculateRoot(request: {
  root: string;
  facts: Record<string, number | boolean>;
  /** Additional household members (person_2, …) with their own
   *  Person-level answers; the flat facts remain person_1. Omitted
   *  for single-filer runs so older upstreams see the old shape. */
  people?: Record<string, Record<string, number | boolean>>;
  variables?: string[];
  /** Explicit relation membership (`household.relations`, axiom-api#267):
   *  one entry per relation, each the complete membership of that relation
   *  (`tuples: []` = empty). The runtime replaces the membership convention
   *  for every relation named here. */
  relations?: Array<{ name: string; tuples: string[][] }>;
  /** Per-request instances (`household.instances`, axiom-api#268): kind →
   *  scenario key → answers. Every kind the scope allocates is sent, `{}`
   *  for none, so flat facts never stand in for an instance. */
  instances?: Record<string, Record<string, Record<string, number | boolean>>>;
  /** The month to compute (`household.period`, "YYYY-MM"). Omitted, the
   *  runtime picks its own default month, which can predate every
   *  version of a rule that takes effect later. */
  period?: string;
}): Promise<RootCalculateOutcome> {
  if (!isRuntimeApiConfigured()) return { kind: "failed" };
  const key = process.env.AXIOM_RUNTIME_API_KEY;
  const members = Boolean(request.people || request.relations || request.instances);
  try {
    const response = await fetch(`${apiBase()}/calculate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { "x-api-key": key } : {}),
      },
      body: JSON.stringify(members || request.period ? {
        root: request.root,
        facts: request.facts,
        variables: request.variables,
        household: {
          // A period alone keeps the flat-facts household: people are
          // named only when the scenario has members, roles or instances.
          ...(members ? { people: { person_1: {}, ...request.people } } : {}),
          ...(request.relations ? { relations: request.relations } : {}),
          ...(request.instances ? { instances: request.instances } : {}),
          ...(request.period ? { period: request.period } : {}),
        },
      } : request),
      redirect: "error",
      signal: AbortSignal.timeout(CALCULATE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (response.status === 400 || response.status === 404) {
      // A household the runtime refused (explicit membership that does
      // not fit the compiled relations) is a state to present, not an
      // endpoint that is missing.
      if (response.status === 400) {
        try {
          const failure = (await response.json()) as {
            error?: { code?: string; message?: string };
          };
          if (failure.error?.code === "invalid_household") {
            return {
              kind: "refused",
              code: "invalid_household",
              message: failure.error.message ?? null,
            };
          }
        } catch {
          // Unparseable 400: the upstream predates the shape.
        }
      }
      return { kind: "unsupported" };
    }
    if (!response.ok) {
      if (response.status === 422) {
        try {
          const failure = (await response.json()) as {
            error?: { code?: string; message?: string };
          };
          return {
            kind: "refused",
            code: failure.error?.code ?? "refused",
            message: failure.error?.message ?? null,
          };
        } catch {
          // Unparseable 422 body — still a refusal, just anonymous.
          return { kind: "refused", code: "refused", message: null };
        }
      }
      // A structured engine error (5xx with the API's envelope, e.g.
      // runtime_error "missing input …") is a state to present with the
      // API's own words — hiding the run affordance behind a bare 502
      // buried exactly the message that explains the blocked run.
      try {
        const failure = (await response.json()) as {
          status?: string;
          error?: { code?: string; message?: string };
        };
        if (failure.status === "error" && failure.error?.code) {
          return {
            kind: "refused",
            code: failure.error.code,
            message: failure.error.message ?? null,
          };
        }
      } catch {
        // Not the API's envelope (gateway HTML, truncation) — a real
        // transport failure.
      }
      return { kind: "failed" };
    }
    const envelope = (await response.json()) as {
      status?: string;
      data?: CalculateResult & { explicit_relations?: unknown; allocated_instances?: unknown };
    };
    if (envelope.status !== "ok" || !envelope.data?.outputs) {
      return { kind: "failed" };
    }
    const echoed = Array.isArray(envelope.data.explicit_relations)
      ? envelope.data.explicit_relations
      : null;
    const confirmed = Boolean(
      request.relations &&
        echoed &&
        request.relations.every((relation) => echoed.includes(relation.name))
    );
    return {
      kind: "ok",
      result: envelope.data,
      relationMembership: confirmed ? "explicit" : "convention",
      allocatedInstances: envelope.data.allocated_instances ?? null,
    };
  } catch {
    return { kind: "failed" };
  }
}

export type ExternalResultStatus =
  | "match"
  | "diff"
  | "known_difference"
  | "errored";

const EXTERNAL_RESULT_STATUSES: ReadonlySet<string> = new Set([
  "match",
  "diff",
  "known_difference",
  "errored",
]);

/** The latest published result of one declared external comparison. */
export interface ComparisonResultSummary {
  engine: string;
  /** `latest_result.status`, or null when the API serves no result (none
   *  measured yet, or none on the declaration and artifact now serving). */
  status: ExternalResultStatus | null;
  /** When the other engine was queried for that result. */
  observedAt: string | null;
  /** The model version the other engine reported with it. */
  engineVersion: string | null;
}

export interface ParityCaseSummary {
  id: string;
  description: string;
  program_id: string;
  jurisdiction: string;
  /** Engines this case declares an external comparison with
   *  (`external_comparisons[].engine`), deduplicated. Empty means the
   *  case checks Axiom against its own expected outputs only. */
  comparisonEngines: string[];
  /** One entry per declared comparison that names an engine, with its
   *  latest published result. */
  comparisonResults: ComparisonResultSummary[];
}

/**
 * Canonical parity cases from the hosted API, reduced to what the
 * app's trust surfaces need. Cached like the registry reads.
 *
 * Each `external_comparisons` item carries the other engine's request,
 * output mappings, notes, tolerance, and `latest_result`: the API's
 * daily measurement of that comparison (axiom-api#253), served only on
 * the declaration and compiled artifact it measured, or null. Its
 * status is `match`, `diff`, `known_difference` (a documented gap,
 * never a match), or `errored`. A declared engine alone is never
 * evidence of agreement; only a current `match` result is.
 */
export async function listParityCases(): Promise<ParityCaseSummary[]> {
  const data = await runtimeGet<{
    cases: Array<{
      id: string;
      description?: string;
      program_id: string;
      jurisdiction: string;
      external_comparisons?: Array<{
        engine?: string;
        latest_result?: {
          status?: unknown;
          observed_at?: unknown;
          engine_version?: unknown;
        } | null;
      } | null>;
    }>;
  }>("/parity/cases");
  return (data?.cases ?? []).map((item) => {
    const named = (item.external_comparisons ?? []).filter(
      (comparison): comparison is NonNullable<typeof comparison> & {
        engine: string;
      } => Boolean(comparison?.engine),
    );
    return {
      id: item.id,
      description: item.description ?? "",
      program_id: item.program_id,
      jurisdiction: item.jurisdiction,
      comparisonEngines: Array.from(
        new Set(named.map((comparison) => comparison.engine)),
      ),
      comparisonResults: named.map((comparison) => {
        const latest = comparison.latest_result ?? null;
        const status =
          typeof latest?.status === "string" &&
          EXTERNAL_RESULT_STATUSES.has(latest.status)
            ? (latest.status as ExternalResultStatus)
            : null;
        return {
          engine: comparison.engine,
          status,
          observedAt:
            status && typeof latest?.observed_at === "string"
              ? latest.observed_at
              : null,
          engineVersion:
            status && typeof latest?.engine_version === "string"
              ? latest.engine_version
              : null,
        };
      }),
    };
  });
}

export async function getProgramGraph(
  jurisdiction: string,
  programId: string
): Promise<ProgramGraph | null> {
  const data = await runtimeGet<{ graph: ProgramGraph }>(
    `/runtime/packages/${encodeURIComponent(jurisdiction)}/${encodeURIComponent(
      programId
    )}/graph`
  );
  return data?.graph ?? null;
}

export interface CertifiedNodeDetail {
  node: unknown;
  certificate: {
    certificate_id: string;
    claim: string;
    evidence_sha256?: string;
  } | null;
  ledger_id?: string;
  vintage?: CertifiedVintage;
}

/**
 * Node-native certified read: GET /v1/nodes/{legal id}. The path
 * keeps literal slashes but must carry `#` as `%23` — encode per
 * segment, never the whole id. Unknown and uncertified ids are the
 * same 404 upstream (no existence oracle), so both resolve to null.
 */
export async function getCertifiedNode(
  legalId: string
): Promise<CertifiedNodeDetail | null> {
  const path = legalId
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return runtimeGet<CertifiedNodeDetail>(`/nodes/${path}`);
}

/** GET /v1/subgraph: the certified closure of the given roots, in
 *  ProgramGraph shape (`truncated` marks the node ceiling). */
export async function getCertifiedSubgraph(
  roots: string[]
): Promise<{ graph: ProgramGraph; truncated: boolean } | null> {
  if (roots.length === 0) return null;
  return runtimeGet<{ graph: ProgramGraph; truncated: boolean }>(
    `/subgraph?roots=${encodeURIComponent(roots.join(","))}`
  );
}

export interface CertifiedLedgerMeta {
  ledger_id: string;
  certified_set_version: string;
  issued_at?: string;
  vintage?: CertifiedVintage;
  entries: Array<{
    legal_id: string;
    certificate_id: string;
    claim: string;
  }>;
}

/** GET /v1/certified: the serving ledger's identity and entries. */
export async function getCertifiedLedger(): Promise<CertifiedLedgerMeta | null> {
  return runtimeGet<CertifiedLedgerMeta>("/certified");
}

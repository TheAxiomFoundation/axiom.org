import { compositionScope } from "@/lib/axiom/runtime/composition-readiness";
import {
  instanceKindsOf,
  instancesConfirmed,
  membershipTuples,
  scenarioInstances,
  upstreamAcceptsExplicitRoles,
  upstreamAllocatesInstances,
  upstreamRelationsMatch,
  type InstanceAnswers,
  type InstanceKeys,
} from "@/lib/axiom/runtime/relation-roles";
import { NextResponse } from "next/server";
import {
  getRuntimePackage,
  runCalculate,
  runCalculateRoot,
  inputNameOf,
  runtimeProxyGet,
  isRuntimeApiConfigured,
  type RuntimePackageDetail,
} from "@/lib/axiom/runtime/api";
import { changedPackage } from "@/lib/axiom/runtime/package-reread";
import { joinWithheld, reasonsFor, refusalReasons, settleRun, splitWithheld, type WithheldOutputs } from "@/lib/axiom/runtime/withheld";
import { placeholderInputsOf } from "@/lib/axiom/runtime/placeholder-inputs";
import { CALCULATION_PAUSED } from "@/lib/axiom/runtime/paused-files";
import { parseRunPeriod } from "@/lib/axiom/runtime/run-period";
import { clientKey, isRateLimited } from "../run/limiter";

export const dynamic = "force-dynamic";

/** Scenario values / facts: keep well-formed number-or-boolean
 *  entries, report the type-rejected keys (silent filtering hid
 *  client bugs). */
function sanitizeValues(raw: unknown): {
  sanitized: Record<string, number | boolean>;
  rejected: string[];
} {
  const sanitized: Record<string, number | boolean> = {};
  const rejected: string[] = [];
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(
      raw as Record<string, unknown>
    )) {
      if (!INPUT_NAME_RE.test(key)) { rejected.push(key); continue; }
      if (
        (typeof value !== "number" && typeof value !== "boolean") ||
        (typeof value === "number" && !Number.isFinite(value))
      ) {
        rejected.push(key);
        continue;
      }
      sanitized[key] = value;
      if (Object.keys(sanitized).length >= MAX_VALUES) break;
    }
  }
  return { sanitized, rejected };
}

type Scenario = Record<string, unknown> & {
  household: { entities: Record<string, Record<string, Record<string, unknown>>> };
  variables?: unknown;
};

/**
 * A package's sample request without its facts: the entities it names, each
 * blank, its relations and its period. The sample describes a household of
 * its own, in `facts` as well as on the entities. The runtime gives an input the request leaves out the package's
 * own default.
 */
function blankScenario(request: unknown): Scenario {
  const { household, ...rest } = structuredClone(request) as Record<string, unknown> & {
    household?: { entities?: Record<string, Record<string, unknown>>; relations?: unknown; period?: unknown };
  };
  return {
    ...rest,
    household: {
      entities: Object.fromEntries(
        Object.entries(household?.entities ?? {}).map(([entity, instances]) => [
          entity,
          Object.fromEntries(Object.keys(instances).map((id) => [id, {}])),
        ])
      ),
      ...(household?.relations === undefined ? {} : { relations: household.relations }),
      ...(household?.period === undefined ? {} : { period: household.period }),
    },
  };
}

const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const INPUT_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,511}$/;
// Additional household members: person_2 … person_12 (person_1 IS
// the flat facts). Bounded so a hostile request can't fan out.
const MEMBER_ID_RE = /^person_(?:[2-9]|1[0-2])$/;
const MAX_MEMBERS = 11;
const VARIABLE_RE = /^[\w.:#/–-]{1,1024}$/;
// A file legal id: `us:statutes/7/2014/e/6/A` — no #fragment; run-by-root
// roots a whole subtree, not a single rule. Narrower than the shared rule-id
// pattern (src/lib/axiom/rule-id.ts) on purpose: the API and the engine still
// refuse a colon in a root's path (TheAxiomFoundation/rulespec-us#1049).
const ROOT_RE = /^[a-z]{2}(?:-[a-z]{2,3})?:[\w./–-]{1,200}$/;
const MAX_VALUES = 64;
const MAX_VARIABLES = 96;

/**
 * Run a package on the answers sent. `reread` gives the package's current
 * details, or null where the ones at hand are current: a refusal can rest on a
 * copy from before the package changed.
 */
async function runProgram(
  program: { jurisdiction: string; programId: string },
  detail: RuntimePackageDetail,
  sent: Record<string, unknown>,
  variables: string[],
  reread?: () => Promise<RuntimePackageDetail | null>
): Promise<NextResponse> {
  // The package would work the result out from a placeholder. The answers it
  // needs come first, so the limit on values never drops one.
  const needed = placeholderInputsOf(program, detail).map(({ name }) => name);
  const { sanitized: values, rejected } = sanitizeValues({
    ...Object.fromEntries(needed.filter((name) => Object.hasOwn(sent, name)).map((name) => [name, sent[name]])),
    ...sent,
  });
  const unanswered = needed.filter((name) => typeof values[name] !== "number");
  if (unanswered.length > 0) {
    const current = await reread?.();
    if (current) return runProgram(program, current, sent, variables);
    return NextResponse.json({ error: "missing_input", inputs: unanswered }, { status: 422 });
  }

  const sample = blankScenario(detail.sample_request);
  const baseVariables = Array.isArray(sample.variables)
    ? (sample.variables as string[])
    : (detail.default_outputs ?? []);
  // An output the package withholds goes alone, before the run, also one that
  // the package's own sample asks for: the others keep their answers.
  const { answered, withheld } = splitWithheld(detail, [...new Set([...baseVariables, ...variables])]);
  const refuseWithheld = (reasons: WithheldOutputs[], message?: string | null) =>
    NextResponse.json(
      { error: "withheld_output", message: message ?? reasons.map(({ reason }) => `${reason}.`).join(" "), withheld: reasons },
      { status: 422 }
    );
  if (answered.length === 0 && withheld.length > 0) {
    const current = await reread?.();
    return current ? runProgram(program, current, sent, variables) : refuseWithheld(withheld);
  }
  sample.variables = answered;

  // Graft each value onto the entity that owns the input per the
  // package registry — adding the key when the sample omits it.
  const applied: string[] = [];
  const { entities } = sample.household;
  for (const entity of detail.entities ?? []) {
    const container = entities[entity.entity];
    if (!container) continue;
    for (const input of entity.inputs ?? []) {
      // Own keys only: `in` also finds an unanswered `constructor`.
      if (!Object.hasOwn(values, input.name)) continue;
      for (const instance of Object.values(container)) {
        instance[input.name] = values[input.name];
      }
      applied.push(input.name);
    }
  }

  let result = await runCalculate(sample);
  let refused: WithheldOutputs[] = [];
  if (result && "withheldRefusal" in result) {
    const current = await reread?.();
    if (current) return runProgram(program, current, sent, variables);
    // The details don't say so, and the refusal can name the outputs: the
    // others are asked for once more.
    refused = refusalReasons(result.withheldRefusal, answered);
    const others = answered.filter((name) => reasonsFor(refused, name).length === 0);
    if (others.length > 0 && others.length < answered.length) {
      result = await runCalculate({ ...sample, variables: others });
      if (result && "withheldRefusal" in result) refused = joinWithheld(refused, refusalReasons(result.withheldRefusal, others));
    }
  }
  if (result && "uncertified" in result) {
    // The engine refused because a requested variable isn't in the
    // certification ledger — a state the client must present, not a
    // transport failure. The client names what it asked for; the API
    // (and this route) never echo node ids.
    return NextResponse.json({ error: "uncertified_node" }, { status: 422 });
  }
  if (result && "missingInput" in result) {
    // An unanswered input without a default. The client names it; nothing
    // is filled in for it here.
    return NextResponse.json(
      { error: "missing_input", inputs: result.missingInput ? [result.missingInput] : [] },
      { status: 422 }
    );
  }
  if (result && "withheldRefusal" in result) {
    // The package gives no answer for a requested output: the API says why.
    return refuseWithheld(joinWithheld(withheld, refused), result.withheldRefusal);
  }
  if (!result) {
    return NextResponse.json({ error: "calculate_failed" }, { status: 502 });
  }
  const leftOut = joinWithheld(withheld, refused, result.withheld);
  const settled = settleRun(
    {
      outputs: result.outputs,
      trace: result.trace ?? [],
      provenance: result.provenance ?? null,
      ...(leftOut.length > 0 ? { withheld: leftOut } : {}),
    },
    detail
  );
  return NextResponse.json(
    {
      ...settled,
      ...(Array.isArray(result.defaulted_inputs) ? { defaulted_inputs: result.defaulted_inputs.map((input) => ({ ...input, name: inputNameOf(input.name) })) } : {}),
      period: detail.default_period ?? null,
      applied,
      dropped: [
        ...Object.keys(values).filter((name) => !applied.includes(name)),
        ...rejected,
      ],
    },
    { headers: { "cache-control": "no-store" } }
  );
}

/**
 * Scenario execution for the Plane. The caller names a program,
 * answers inputs by their REAL registry names, and asks for trace
 * variables. Values are placed on the package's entity household, blank
 * but for them, where the registry says each input lives — every input
 * the law asks is settable, verified end to end (grafting
 * employee_wages_received moves gross income; household_size moves
 * the allotment table).
 */
export async function POST(request: Request) {
  if (!isRuntimeApiConfigured()) {
    return NextResponse.json(
      { error: "runtime_unconfigured" },
      { status: 503 }
    );
  }
  if (isRateLimited(clientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  let body: {
    jurisdiction?: unknown;
    program_id?: unknown;
    values?: unknown;
    root?: unknown;
    facts?: unknown;
    people?: unknown;
    relations?: unknown;
    instances?: unknown;
    variables?: unknown;
    period?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const variables = Array.isArray(body.variables)
    ? (body.variables as unknown[])
        .filter(
          (item): item is string =>
            typeof item === "string" && VARIABLE_RE.test(item)
        )
        .slice(0, MAX_VARIABLES)
    : [];

  // ── Run-by-root: `{ root, facts, variables }` passes straight
  // through to the API's root-composed calculate. Feature-detected:
  // an upstream that doesn't know the shape yet answers 400/404,
  // surfaced as 404 root_calculate_unsupported so the client can
  // hide the run affordance instead of erroring.
  if (body.root !== undefined) {
    const root = body.root;
    if (typeof root !== "string" || !ROOT_RE.test(root)) {
      return NextResponse.json({ error: "invalid_root" }, { status: 400 });
    }
    // The month to compute. A malformed one is refused, never dropped:
    // a run at the runtime's default month would answer a different
    // question than the one asked.
    let period: string | undefined;
    if (body.period !== undefined && body.period !== null) {
      const parsed = typeof body.period === "string" ? parseRunPeriod(body.period) : null;
      if (!parsed) {
        return NextResponse.json(
          { error: "invalid_period", message: "period must be a month, YYYY-MM." },
          { status: 400 }
        );
      }
      period = parsed;
    }
    const scope = await compositionScope(root);
    if (scope.paused) {
      return NextResponse.json(
        { error: CALCULATION_PAUSED, message: scope.paused.reason },
        { status: 422, headers: { "cache-control": "no-store" } }
      );
    }
    const readiness = scope.readiness;
    if (readiness !== "ready" && readiness !== "roles_required") return NextResponse.json({error:readiness}, {status:readiness === "relationships_unsupported" ? 422 : 503, headers:{"cache-control":"no-store"}});
    const { sanitized: facts, rejected: droppedFacts } = sanitizeValues(
      body.facts
    );
    // Extra household members: `people.person_N` records sanitized
    // exactly like facts; malformed member ids — and non-object
    // records — are dropped whole. An EMPTY object is kept: by the
    // members contract an added person with no answers is still a
    // person, but only when the caller actually sent an object (a
    // scalar must never fabricate a household member).
    let people: Record<string, Record<string, number | boolean>> | undefined;
    if (body.people && typeof body.people === "object") {
      people = {};
      for (const [member, values] of Object.entries(
        body.people as Record<string, unknown>
      )) {
        if (
          !MEMBER_ID_RE.test(member) ||
          !values ||
          typeof values !== "object" ||
          Array.isArray(values)
        ) {
          droppedFacts.push(member);
          continue;
        }
        if (Object.keys(people).length >= MAX_MEMBERS) break;
        const { sanitized, rejected } = sanitizeValues(values);
        people[member] = sanitized;
        droppedFacts.push(...rejected.map((name) => `${member}:${name}`));
      }
      if (Object.keys(people).length === 0) people = undefined;
    }
    // Several Person–unit relations: the membership convention would put
    // every person in every relation (a taxpayer becomes a dependent of
    // another tax unit), so the scenario must state each person's roles,
    // and the runtime must confirm it applied them instead.
    let relations: Array<{ name: string; tuples: string[][] }> | undefined;
    // Per-request instances (payments): every kind the scope's relations
    // allocate travels, `{}` for none, so the runtime never stands a flat
    // fact in for an instance the scenario did not create.
    let instances: InstanceAnswers | undefined;
    let instanceKeys: InstanceKeys = {};
    if (body.instances !== undefined || instanceKindsOf(scope.relations).length > 0) {
      const allocated = scenarioInstances(scope.relations, body.instances, sanitizeValues);
      if (!allocated.ok) {
        const message =
          allocated.error === "unknown_instance_kind"
            ? `${allocated.detail} is not an entity this scope allocates.`
            : `${allocated.detail} is not an instance this scenario can hold.`;
        return NextResponse.json(
          { error: allocated.error, message },
          { status: 422, headers: { "cache-control": "no-store" } }
        );
      }
      instances = Object.keys(allocated.instances).length > 0 ? allocated.instances : undefined;
      instanceKeys = allocated.keys;
      droppedFacts.push(...allocated.dropped);
    }
    if (readiness === "roles_required") {
      const order = ["person_1", ...Object.keys(people ?? {})];
      const built = membershipTuples(scope.relations, body.relations, order, instanceKeys);
      if (!built.ok) {
        const message =
          built.error === "relation_roles_required"
            ? `Say who belongs to each relationship before running (unanswered: ${built.detail}).`
            : built.error === "unknown_member"
              ? `${built.detail} is not a person in this scenario.`
              : built.error === "unknown_instance"
                ? `${built.detail} is not an instance in this scenario.`
                : `${built.detail} is not a relationship in this scope.`;
        return NextResponse.json(
          { error: built.error, message },
          { status: 422, headers: { "cache-control": "no-store" } }
        );
      }
      relations = built.entries;
      // The runtime keeps the convention for any relation no entry names,
      // so the entries must cover exactly what IT binds for this root, not
      // only what the source declares. Read its own catalog FRESH before
      // running (a cached catalog could itself be stale): a probe the
      // client skipped, a stale root-inputs response or mirror/runtime
      // drift all land here.
      const catalog = await runtimeProxyGet(
        `/runtime/root-inputs?root=${encodeURIComponent(root)}`,
        { timeoutMs: 20_000, fresh: true }
      );
      if (catalog.status !== 200) {
        return NextResponse.json(
          { error: "unavailable", message: "The runtime's relationship catalog could not be read. Try again." },
          { status: 503, headers: { "cache-control": "no-store" } }
        );
      }
      if (
        !upstreamAcceptsExplicitRoles(catalog.body) ||
        !upstreamAllocatesInstances(catalog.body, scope.relations) ||
        !upstreamRelationsMatch(catalog.body, scope.relations)
      ) {
        return NextResponse.json(
          {
            error: "relationships_unsupported",
            message: "The runtime's relationships for this scope do not match its declarations, so roles cannot be applied.",
          },
          { status: 422, headers: { "cache-control": "no-store" } }
        );
      }
    }
    const outcome = await runCalculateRoot({
      root,
      facts,
      people,
      variables,
      ...(relations ? { relations } : {}),
      ...(instances ? { instances } : {}),
      ...(period ? { period } : {}),
    });
    if (outcome.kind === "unsupported") {
      return NextResponse.json(
        { error: "root_calculate_unsupported" },
        { status: 404 }
      );
    }
    if (outcome.kind === "refused") {
      // The engine declined this subtree (compile_failed /
      // closure_incomplete / uncertified_node): a state the client
      // must present with the API's own words, not a transport error.
      return NextResponse.json(
        { error: outcome.code, message: outcome.message },
        { status: 422 }
      );
    }
    if (outcome.kind === "failed") {
      return NextResponse.json({ error: "calculate_failed" }, { status: 502 });
    }
    if (relations && outcome.relationMembership !== "explicit") {
      // A runtime that predates explicit membership ran the convention and
      // ignored the roles: its numbers answer a different household.
      return NextResponse.json(
        {
          error: "relationships_unsupported",
          message: "The runtime did not confirm the relationship roles, so its result is withheld.",
        },
        { status: 422, headers: { "cache-control": "no-store" } }
      );
    }
    if (instances && !instancesConfirmed(outcome.allocatedInstances, instanceKeys)) {
      // A runtime that predates household.instances computed without the
      // scenario's payments: its numbers answer a different household.
      return NextResponse.json(
        {
          error: "relationships_unsupported",
          message: "The runtime did not confirm the scenario's payments and other instances, so its result is withheld.",
        },
        { status: 422, headers: { "cache-control": "no-store" } }
      );
    }
    return NextResponse.json(
      {
        outputs: outcome.result.outputs,
        known_errors: scope.knownErrors,
        trace: outcome.result.trace ?? [],
        // The month this run computed, when the request named one; null
        // means the runtime's own default month.
        period: period ?? null,
        provenance: outcome.result.provenance ?? null,
        applied: Object.keys(facts),
        dropped: droppedFacts,
        // The runtime's own key → instance id map, so per-instance trace
        // values can be labelled by the scenario's keys.
        ...(instances ? { allocated_instances: outcome.allocatedInstances } : {}),
      },
      { headers: { "cache-control": "no-store" } }
    );
  }

  const jurisdiction = body.jurisdiction;
  const programId = body.program_id;
  if (
    typeof jurisdiction !== "string" ||
    typeof programId !== "string" ||
    !SLUG_RE.test(jurisdiction) ||
    !SLUG_RE.test(programId)
  ) {
    return NextResponse.json({ error: "invalid_program" }, { status: 400 });
  }

  const detail = await getRuntimePackage(jurisdiction, programId);
  if (!detail?.sample_request) {
    return NextResponse.json({ error: "package_not_found" }, { status: 404 });
  }

  const sent = (body.values && typeof body.values === "object" ? body.values : {}) as Record<string, unknown>;
  return runProgram({ jurisdiction, programId }, detail, sent, variables, () =>
    changedPackage(jurisdiction, programId, detail)
  );
}

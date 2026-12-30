import { cachedCompose } from "@/lib/axiom/runtime/compose-cache";
import { factOwners, underOwnNames } from "@/lib/axiom/runtime/fact-owners";
import { compositionScope } from "@/lib/axiom/runtime/composition-readiness";
import { resultRefusal, withoutHeldAmounts } from "@/lib/axiom/runtime/entries";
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
} from "@/lib/axiom/runtime/api";
import { INPUT_NAME_RE, questionsOf } from "@/lib/axiom/runtime/package-questions";
import { placeholderInputsOf } from "@/lib/axiom/runtime/placeholder-inputs";
import { contradictsItself, eachOnce, withheldBy } from "@/lib/axiom/runtime/withheld";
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
    }
  }
  return { sanitized, rejected };
}

/** How many answers a request holds: its own, each person's and each instance's. */
function answerCount(body: { values?: unknown; facts?: unknown; people?: unknown; instances?: unknown }): number {
  const records = (raw: unknown) => (raw && typeof raw === "object" ? Object.values(raw) : []);
  return [body.values, body.facts, ...records(body.people), ...records(body.instances).flatMap(records)]
    .reduce((count: number, answers) => count + (answers && typeof answers === "object" ? Object.keys(answers).length : 0), 0);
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
// More answers than a form can send: the longest asks 212 questions, and a
// household has at most 12 people. A request above it is refused whole: an
// answer left out would give the result of another household.
const MAX_ANSWERS = 5000;
const MAX_VARIABLES = 96;

/** In place of an answer whose own statements don't fit together. */
const contradictory = () =>
  NextResponse.json({ error: "contradictory_answer" }, { status: 422, headers: { "cache-control": "no-store" } });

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
    fresh?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (answerCount(body) > MAX_ANSWERS) {
    return NextResponse.json(
      { error: "too_many_answers", message: `A run takes at most ${MAX_ANSWERS} answers.` },
      { status: 422, headers: { "cache-control": "no-store" } }
    );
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
    let inputList: unknown;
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
      inputList = catalog.body;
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
    const request = {
      root,
      facts,
      people,
      variables,
      ...(relations ? { relations } : {}),
      ...(instances ? { instances } : {}),
      ...(period ? { period } : {}),
    };
    // Keep the form's flat answers for resultRefusal and applied below.
    let outgoing = request;
    const names = Object.keys(facts);
    if (names.length && (people || relations || instances)) {
      try {
        const compose = await cachedCompose(root);
        const owners = compose.status === 200 ? factOwners(compose.body, inputList) : null;
        if (owners) {
          const { person, others } = owners;
          let resolved = owners;
          if (!inputList && scope.relations.length && names.some(name => others.has(name) && !person.has(name))) {
            const list = await runtimeProxyGet(
              `/runtime/root-inputs?root=${encodeURIComponent(root)}`,
              { timeoutMs: 5_000 }
            ).catch(() => null);
            if (list?.status === 200) resolved = factOwners(compose.body, list.body) ?? owners;
          }
          outgoing = { ...request, ...underOwnNames(facts, people, resolved) };
        }
      } catch {
        // Without a readable graph the runtime still accepts the flat answers.
      }
    }
    const outcome = await runCalculateRoot(outgoing);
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
    if (contradictsItself(null, outcome.result)) return contradictory();
    const refusal = resultRefusal(request, outcome.result);
    // The visitor can change an entry, so the page keeps the form open.
    if (refusal) return NextResponse.json({ error: "withheld_output", message: refusal }, { status: 422, headers: { "cache-control": "no-store" } });
    const { outputs, trace } = withoutHeldAmounts(outcome.result);
    return NextResponse.json(
      {
        outputs,
        known_errors: scope.knownErrors,
        trace: trace ?? [],
        // The month this run computed, when the request named one; null
        // means the runtime's own default month.
        period: period ?? null,
        provenance: outcome.result.provenance ?? null,
        ...(outcome.result.withheld ? { withheld: outcome.result.withheld } : {}),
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

  // A page that has read a changed program anew asks for it past every copy.
  const detail = await getRuntimePackage(jurisdiction, programId, { fresh: body.fresh === true });
  if (!detail?.sample_request) {
    return NextResponse.json({ error: "package_not_found" }, { status: 404 });
  }

  // The package would work the result out from a placeholder.
  const needed = placeholderInputsOf({ jurisdiction, programId }, detail).map(({ name }) => name);
  const { sanitized: values, rejected } = sanitizeValues(body.values);
  const unanswered = needed.filter((name) => typeof values[name] !== "number");
  if (unanswered.length > 0) {
    return NextResponse.json({ error: "missing_input", inputs: unanswered }, { status: 422 });
  }

  const sample = blankScenario(detail.sample_request);
  const baseVariables = Array.isArray(sample.variables)
    ? (sample.variables as string[])
    : (detail.default_outputs ?? []);
  sample.variables = [...new Set([...baseVariables, ...variables])];

  // Graft each value onto the entity that owns the input per the
  // package registry — adding the key when the sample omits it. An answer
  // to a question of the package goes the same way, unless it is an input too.
  const applied: string[] = [];
  const { entities } = sample.household;
  const inputs = (detail.entities ?? []).flatMap(({ entity, inputs }) => (inputs ?? []).map(({ name }) => ({ entity, name })));
  const questions = questionsOf(detail).filter(({ name }) => !inputs.some((input) => input.name === name));
  for (const { entity, name } of [...inputs, ...questions]) {
    const container = entities[entity];
    // Own keys only: `in` also finds an unanswered `constructor`.
    if (!container || !Object.hasOwn(values, name)) continue;
    for (const instance of Object.values(container)) {
      instance[name] = values[name];
    }
    applied.push(name);
  }

  const result = await runCalculate(sample);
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
    // The page or this server read the package before it changed. The visitor
    // decides whether to ask again.
    return NextResponse.json({ error: "withheld_output" }, { status: 422 });
  }
  if (!result) {
    return NextResponse.json({ error: "calculate_failed" }, { status: 502 });
  }
  const missed = placeholderInputsOf({ jurisdiction, programId }, detail, result).map(({ name }) => name).filter((name) => typeof values[name] !== "number");
  if (missed.length > 0) return NextResponse.json({ error: "missing_input", inputs: missed }, { status: 422 });
  if (contradictsItself(detail, result)) return contradictory();
  const withheld = eachOnce(withheldBy(detail), result.withheld);
  return NextResponse.json(
    {
      outputs: result.outputs,
      trace: result.trace ?? [],
      ...(Array.isArray(result.defaulted_inputs) ? { defaulted_inputs: result.defaulted_inputs.map((input) => ({ ...input, name: inputNameOf(input.name) })) } : {}),
      period: detail.default_period ?? null,
      provenance: result.provenance ?? null,
      ...(withheld.length > 0 ? { withheld } : {}),
      applied,
      dropped: [
        ...Object.keys(values).filter((name) => !applied.includes(name)),
        ...rejected,
      ],
    },
    { headers: { "cache-control": "no-store" } }
  );
}

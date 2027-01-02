import type { FactValue, Facts } from "@/lib/axiom/runtime/facts";
import { fileLegalIdOf, humanizeRuleName } from "./citations";
import type { LegalId, ProgramGraph } from "./types";
import type { CalculateProvenance } from "@/lib/axiom/runtime/api";
import { eachOnce, type WithheldOutputs } from "@/lib/axiom/runtime/withheld";

/**
 * The calculate request for a run: compose mode speaks the
 * run-by-root shape — every value the user typed travels verbatim
 * as `facts` — while package programs keep their coordinates and
 * `values`. One pure builder so the round trip is testable.
 *
 * `people` extends the compose shape for multi-member households:
 * facts stay the first person (and the unit) exactly as before, and
 * each additional member travels as `people.person_N` with their own
 * Person-level answers. Omitted entirely for the single-filer case,
 * so an upstream that predates the shape sees an unchanged request.
 *
 * `relations` carries explicit relation roles (relation legal id →
 * member ids, or linked instance keys for a unit–instance relation) for
 * scopes whose catalog asks for them; omitted otherwise.
 *
 * `instances` carries the scenario's per-request instances (kind → key →
 * answers, e.g. payments) for scopes that allocate them; every kind
 * travels, an empty object included, since `{}` is the answer "none".
 *
 * `period` is the month the run computes ("YYYY-MM"), compose mode only.
 * Omitted, the runtime uses its own default month.
 */
export function buildRunRequestBody(
  composeFocus: string | null,
  program: { jurisdiction: string; programId: string } | null,
  scenario: Facts,
  variables: string[],
  people?: Record<string, Facts>,
  relations?: Record<string, string[]>,
  instances?: Record<string, Record<string, Facts>>,
  period?: string | null,
): Record<string, unknown> {
  if (composeFocus) {
    return {
      root: fileLegalIdOf(composeFocus),
      facts: scenario,
      ...(people && Object.keys(people).length > 0 ? { people } : {}),
      // Explicit roles travel whole — an empty list is an answer.
      ...(relations ? { relations } : {}),
      ...(instances && Object.keys(instances).length > 0 ? { instances } : {}),
      ...(period ? { period } : {}),
      variables,
    };
  }
  return {
    jurisdiction: program?.jurisdiction ?? "us",
    program_id: program?.programId ?? "",
    values: scenario,
    variables,
  };
}

/**
 * A stable identity for "the values a run computed": entries sorted
 * by name so insertion order never fakes an edit. The viewer keeps
 * the key of the LAST explicit run; a differing key of the current
 * scenario marks the results sheet stale — it never fires a run.
 */
export function scenarioKey(
  scenario: Facts,
  period?: string | null,
): string {
  const key = JSON.stringify(
    Object.entries(scenario).sort(([a], [b]) => a.localeCompare(b)),
  );
  // A different month is a different question: changing it marks the
  // results stale exactly like editing a value.
  return period ? `${key}@${period}` : key;
}

/**
 * Where a run's trace walk starts: the graph's terminal outputs plus
 * every derived rule nothing in the graph consumes. A served program
 * graph is pruned to what its outputs exercise, and its terminal list
 * can come back empty (every SNAP package) — walking from it alone
 * asked the engine for nothing, so only the default outputs ran lit.
 */
export function traceRootIds(graph: ProgramGraph): LegalId[] {
  const consumed = new Set(graph.rules.flatMap((rule) => rule.ruleDeps));
  const frontier = graph.rules
    .filter((rule) => rule.kind === "derived" && !consumed.has(rule.legalId))
    .map((rule) => rule.legalId);
  return [...new Set([...graph.terminalOutputs, ...frontier])];
}

/** The calculate endpoint's cap on traced variables per request. */
export const TRACE_BATCH_SIZE = 96;

export interface RunPayload {
  /** Answers the route could not pass to this run. */
  dropped?: string[];
  outputs: Record<string, number | string | boolean | null>;
  trace: Array<{
    variable: string;
    value: unknown;
    instances?: Array<{ entity_id: string; value: unknown }>;
    /** What the value comes from: the API lists the rule's own full id. */
    sources?: string[];
  }>;
  provenance?: Pick<CalculateProvenance, "certificates"> | null;
  /** Unanswered inputs that took a default, where the runtime lists them. */
  defaulted_inputs?: Array<{ name: string; value: unknown }>;
  /** Results the program gives no answer for, with why. */
  withheld?: WithheldOutputs[];
}

/** Why no number is shown. Beside each the page offers to reload the program. */
export const PROGRAM_CHANGED =
  "This program gives no answer for some of the results that this page asked for. It may have changed since you opened the page. Reload it, then run again.";
export const PROGRAM_NEEDS_MORE = "This program needs an answer that this page doesn't ask for. It may have changed since you opened the page. Reload it, then run again.";
export const ANSWER_CONTRADICTS = "This answer can't be shown: what it says about its own results doesn't fit together.";
/** The visitor can repair this one, so the page offers no reload beside it. */
export const TOO_MANY_ANSWERS = "This run has more answers than the calculator takes at once. Clear some of them, then run again.";

/** What an unanswered fact counts as, for the Run form and its result. */
export const UNANSWERED_FACTS = "unanswered facts count as zero or false, unless the program sets another default";

/** Names the unanswered inputs a program can't run without. */
export function missingInputMessage(names: string[]): string {
  return names.length > 0
    ? `This program has no default for ${names.map(humanizeRuleName).join(", ")}. Answer it and run again.`
    : "This program needs a fact that has no default, and the runtime didn't name it.";
}

/** An answer a run waits for: what belongs there, and whose it is where several have one. */
export interface AwaitedAnswer { name: string; hint: string; of?: string; answer: FactValue | undefined }

const named = ({ name, of }: AwaitedAnswer) => `${humanizeRuleName(name)}${of ? ` of ${of}` : ""}`;

/** Asks for the answers a placeholder stands in for, or null when none is missing. */
export function unansweredPlaceholderMessage(awaited: AwaitedAnswer[]): string | null {
  const missing = new Map<string, string[]>();
  for (const one of awaited) if (!Number.isFinite(one.answer)) missing.set(one.hint, [...(missing.get(one.hint) ?? []), named(one)]);
  return missing.size > 0
    ? `Answer this before you run: ${[...missing].map(([hint, names]) => `${names.join(", ")} (${hint.charAt(0).toLowerCase()}${hint.slice(1)})`).join(", ")}.`
    : null;
}

/** Where the first month's application date can't belong to the month that runs. */
export const otherMonthMessage = (month: string): string =>
  `Check the application date before you run: this run is for ${month}, so a first month needs a day in ${month}.`;

/** The lines about the entries, which stand only beside those entries. */
export const ABOUT_ENTRIES = /^(?:Answer this before you run: |Check the application date before you run: |This can't be calculated with 0 for )/;

/** What to change where a 0 stops a file's run: below a division, or where a
 *  table has no row for it. Null where something else stopped it. */
export function stoppedAtZeroMessage(awaited: AwaitedAnswer[], message: string | null | undefined): string | null {
  const zeros = awaited.filter(({ answer }) => answer === 0).map(named);
  return zeros.length > 0 && /division by zero|has no value for key `0`|^The \S+ table has no entry for 0 in /.test(message ?? "")
    ? `This can't be calculated with 0 for ${zeros.length > 1 ? "one of these: " : ""}${zeros.join(", ")}. Enter another number and run again.`
    : null;
}

/**
 * Fold a follow-up batch's trace into the primary run. The primary
 * wins every overlap — both batches evaluate the same facts, so an
 * overlap only ever repeats a value the primary already holds. Keep
 * each output's certificates from the same batch as its value.
 */
export function mergeRunBatches(primary: RunPayload, extra: RunPayload): RunPayload {
  const traced = new Set(primary.trace.map((entry) => entry.variable));
  const provenance = primary.provenance ?? extra.provenance;
  const defaulted = [...(primary.defaulted_inputs ?? []), ...(extra.defaulted_inputs ?? [])];
  const dropped = new Set([...(primary.dropped ?? []), ...(extra.dropped ?? [])]);
  // Each batch brings the program's whole list: one that repeats counts once.
  const withheld = eachOnce(primary.withheld, extra.withheld);
  return {
    ...primary,
    ...(withheld.length > 0 && { withheld }),
    ...(defaulted.length > 0 && { defaulted_inputs: defaulted }),
    ...(dropped.size > 0 && { dropped: [...dropped] }),
    outputs: { ...extra.outputs, ...primary.outputs },
    trace: [...primary.trace, ...extra.trace.filter((entry) => !traced.has(entry.variable))],
    ...(provenance && {
      provenance: {
        ...primary.provenance,
        certificates: [
          ...(primary.provenance?.certificates ?? [])
            .filter(({ variable }) => Object.hasOwn(primary.outputs, variable)),
          ...(extra.provenance?.certificates ?? [])
            .filter(({ variable }) => Object.hasOwn(extra.outputs, variable) && !Object.hasOwn(primary.outputs, variable)),
        ],
      },
    }),
  };
}

/** Refusals that describe the household as entered (members, roles), not
 *  the scope: they surface as a run error and leave Run available. */
const USER_FIXABLE_REFUSALS = new Set([
  "invalid_household",
  "missing_input",
  "relation_roles_required",
  "unknown_member",
  "unknown_relation",
  "unknown_instance_kind",
  "unknown_instance",
  "too_many_answers",
  // A file's result that waits for a fact: the API's message names it.
  "withheld_output",
]);

/** What a file's refusal says about one rule that stopped the request, or null
 *  when it is about the whole request. Without that rule the others can still
 *  work, so the page asks for less, as after a `runtime_error`. */
export function stoppedAtOneRule(code: string | undefined, message: string | null | undefined): string | null {
  return code === "withheld_output" && message &&
    /^(We can't give this yet: one of its rules |The \S+ table has no entry for |We don't have the amount this request needs for )/.test(message)
    ? message
    : null;
}

/**
 * How the run panel treats a compose-mode 422 by its error code:
 * - "user_fixable": an error message, Run stays (editing can fix it);
 * - "retry": runtime_error, usually one poisoned trace name that chunk
 *   probing can shed;
 * - "scope_blocked": the scope itself cannot run here (compile_failed,
 *   closure_incomplete, relationships_unsupported, anonymous refusals).
 */
export function classifyRunRefusal(code: string | undefined): "user_fixable" | "retry" | "scope_blocked" {
  if (code && USER_FIXABLE_REFUSALS.has(code)) return "user_fixable";
  if (code === "runtime_error") return "retry";
  return "scope_blocked";
}

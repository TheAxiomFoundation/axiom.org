import { NextResponse } from "next/server";
import {
  getRuntimePackage,
  runCalculate,
  isRuntimeApiConfigured,
  type RuntimePackageDetail,
} from "@/lib/axiom/runtime/api";
import { changedPackage } from "@/lib/axiom/runtime/package-reread";
import { isReadAnew, joinWithheld, reasonsFor, refusalReasons, settleRun, splitWithheld, type WithheldOutputs } from "@/lib/axiom/runtime/withheld";
import { isCalculationRuleId, isRuleId } from "@/lib/axiom/rule-id";
import { placeholderInputsOf, sampleAnswers } from "@/lib/axiom/runtime/placeholder-inputs";
import {
  clientKey,
  getCachedRun,
  isRateLimited,
  setCachedRun,
} from "./limiter";

export const dynamic = "force-dynamic";

const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const MAX_SECTION_RULES = 12;
const MAX_LOGGED_IDS = 3;
const MAX_LOGGED_ID_LENGTH = 100;
/** The API answers 400 to a variable longer than this. */
const MAX_ID_LENGTH = 200;
const ID_SHAPE_RE = /^[a-z]{2}(?:-[\w-]*)?:[^\s#]+#\S+$/i;

/** One line for the section rules a run leaves out, if any: how many, and the
 *  first few that are shaped like a rule id and no longer than one. The text is the caller's, so
 *  nothing else of it is shown, and an id is cut short and kept in ASCII. */
function logLeftOut(leftOut: unknown[], reason: string) {
  if (leftOut.length === 0) return;
  const shown = leftOut
    .filter(
      (id): id is string =>
        typeof id === "string" &&
        id.length <= MAX_ID_LENGTH &&
        ID_SHAPE_RE.test(id)
    )
    .slice(0, MAX_LOGGED_IDS)
    .map((id) => {
      const ascii = id
        .slice(0, MAX_LOGGED_ID_LENGTH)
        .replace(
          /[^\x20-\x7e]/g,
          (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
        );
      return `"${ascii}"`;
    });
  console.warn(
    `[runtime-run] section rule ids left out, ${reason}: ${leftOut.length} (${shown.join(", ")})`
  );
}

/** A calculation may still refuse the wider ids (a colon in the path, a
 *  council). */
const isWider = (id: string) => !isCalculationRuleId(id);

const refuse = (body: unknown, status: number) => ({ refusal: NextResponse.json(body, { status }) });

/**
 * Run a package's sample with the section's rules traced beside it. `reread`
 * gives the package's current details, or null where the ones at hand are
 * current: a refusal can rest on a copy from before the package changed.
 */
async function runSample(
  program: { jurisdiction: string; programId: string },
  detail: RuntimePackageDetail,
  sectionRules: string[],
  reread?: () => Promise<RuntimePackageDetail | null>
): Promise<{ payload: unknown } | { refusal: NextResponse }> {
  // As on the calculate route: no result worked out from a placeholder. Here
  // the sample household has to state the answer.
  const unanswered = placeholderInputsOf(program, detail)
    .filter((entry) => !sampleAnswers(detail.sample_request, entry))
    .map(({ name }) => name);
  if (unanswered.length > 0) {
    const current = await reread?.();
    if (current) return runSample(program, current, sectionRules);
    return refuse({ error: "missing_input", inputs: unanswered }, 422);
  }
  const sample = detail.sample_request as Record<string, unknown>;
  const baseVariables = Array.isArray(sample.variables)
    ? (sample.variables as string[])
    : detail.default_outputs;
  // An output the package withholds goes alone, before the run, and is
  // returned with the reason: a rule of the section, or a variable of the
  // sample's own. The other variables of the sample stay in every run.
  const own = splitWithheld(detail, baseVariables ?? []);
  const { answered: added, withheld } = splitWithheld(
    detail,
    sectionRules.filter((id) => !baseVariables?.includes(id))
  );
  logLeftOut(sectionRules.filter((id) => reasonsFor(withheld, id).length > 0), "the package withholds them");
  // The reasons that came with a refusal. Each is kept, whatever a later
  // request brings, and the outputs it names aren't asked for again.
  let left: WithheldOutputs[] = [];
  const open = (names: string[]) => names.filter((name) => reasonsFor(left, name).length === 0);
  const requestWith = (rules: string[]) => {
    const base = open(own.answered);
    const whole = own.withheld.length === 0 && base.length === own.answered.length;
    return rules.length === 0 && whole
      ? detail.sample_request
      : { ...sample, variables: [...new Set([...base, ...open(rules)])] };
  };
  const narrowRules = added.filter(isCalculationRuleId);
  const widerRules = added.filter(isWider);
  // One variable the runtime won't run stops the whole request, and it need
  // not say which one, so each step leaves out a whole group. The next call:
  //
  //   sent                  uncertified,         another 422, or
  //                         missing input or     502 runtime_error
  //                         withheld output
  //   wider (and narrower)  narrower, or the     the same
  //                         sample if none
  //   narrower only         the sample           none: 502
  //   the sample            none: 422 or 502     none: 502
  //
  // So there are three calls at most, no two alike. A withheld output that the
  // details at hand don't name starts this once more, on the current ones.
  // Where those say nothing new and the refusal names the output, the others
  // are asked for once more: a fourth call. An engine timeout is a
  // `runtime_error` too, and can't be told apart. Our own timeout, a rate limit
  // or any other API error ends the run.
  let refused = false;
  const ask = async (rules: string[]) => {
    const request = requestWith(rules);
    const asked = (request as { variables?: unknown }).variables;
    // Without a variable the runtime would answer its default outputs.
    if (Array.isArray(asked) && asked.length === 0 && joinWithheld(own.withheld, withheld, left).length > 0) return { withheldRefusal: null };
    const answer = await runCalculate(request, () => {
      refused = true;
    });
    if (answer && "withheldRefusal" in answer) {
      left = joinWithheld(left, refusalReasons(answer.withheldRefusal, Array.isArray(asked) ? (asked as string[]) : []));
    }
    return answer;
  };
  let result = await ask(added);
  if (result && "withheldRefusal" in result) {
    const current = await reread?.();
    if (current) return runSample(program, current, sectionRules);
    if (open([...own.answered, ...added]).length < own.answered.length + added.length) result = await ask(added);
  }
  if (
    widerRules.length > 0 &&
    (refused || (result && !("outputs" in result)))
  ) {
    logLeftOut(widerRules, "the API gave no result with them");
    result = await ask(narrowRules);
  }
  if (result && !("outputs" in result) && narrowRules.length > 0) {
    // The section's rules may lag the certified ledger, read an input the
    // sample leaves out and the package gives no default, or be withheld,
    // while the sample itself still runs, so the reader keeps its outputs,
    // just unlit.
    logLeftOut(narrowRules, "the API gave no result with them");
    result = await ask([]);
  }
  if (result && "uncertified" in result) {
    return refuse({ error: "uncertified_program" }, 422);
  }
  const leftOut = joinWithheld(own.withheld, withheld, left);
  if (result && "withheldRefusal" in result) {
    const message = result.withheldRefusal ?? leftOut.map(({ reason }) => `${reason}.`).join(" ");
    return refuse({ error: "withheld_output", message, withheld: leftOut }, 422);
  }
  if (!result || "missingInput" in result) {
    return refuse({ error: "calculate_failed" }, 502);
  }
  const reasons = joinWithheld(leftOut, result.withheld);
  return {
    payload: settleRun(
      {
        outputs: result.outputs,
        trace: result.trace ?? [],
        period: detail.default_period ?? null,
        sample: true,
        provenance: result.provenance ?? null,
        ...(reasons.length > 0 ? { withheld: reasons } : {}),
      },
      detail
    ),
  };
}

/**
 * Execute a package's canonical sample household — the first Run
 * surface (F2 slice 0). The browser sends only the program
 * coordinates; the sample request and the API key stay server-side.
 * A user-editable scenario endpoint comes later and will need input
 * validation this route deliberately avoids by not accepting
 * household payloads at all.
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
    section_rules?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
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

  // Optional: durable legal ids of the section's rules — traced
  // alongside the default outputs so the reading column can light up
  // with the values the section itself computed (default outputs are
  // composition-level and rarely trace back to the statute file).
  const sentRules: unknown[] = Array.isArray(body.section_rules)
    ? body.section_rules
    : [];
  const ruleIds = [...new Set(sentRules.filter(isRuleId))];
  // The narrower ids come first under the limit, and can run without the wider
  // ones.
  const fitting = ruleIds.filter((id) => id.length <= MAX_ID_LENGTH);
  const ordered = [
    ...fitting.filter(isCalculationRuleId),
    ...fitting.filter(isWider),
  ];
  const sectionRules = ordered.slice(0, MAX_SECTION_RULES);
  logLeftOut(
    sentRules.filter((id) => !isRuleId(id)),
    "not rule ids"
  );
  logLeftOut(
    ruleIds.filter((id) => id.length > MAX_ID_LENGTH),
    `longer than ${MAX_ID_LENGTH} characters`
  );
  logLeftOut(
    ordered.slice(MAX_SECTION_RULES),
    `over the limit of ${MAX_SECTION_RULES}`
  );

  // A kept result could hold an amount the package no longer gives.
  const cacheKey = isReadAnew({ jurisdiction, programId })
    ? null
    : `${jurisdiction}/${programId}|${[...sectionRules].sort().join(",")}`;
  const cachedRun = cacheKey === null ? null : getCachedRun(cacheKey);
  if (cachedRun !== null) {
    return NextResponse.json(cachedRun, {
      headers: { "cache-control": "no-store" },
    });
  }

  const detail = await getRuntimePackage(jurisdiction, programId);
  if (!detail?.sample_request) {
    return NextResponse.json({ error: "package_not_found" }, { status: 404 });
  }
  const answer = await runSample({ jurisdiction, programId }, detail, sectionRules, () =>
    changedPackage(jurisdiction, programId, detail)
  );
  if ("refusal" in answer) return answer.refusal;
  if (cacheKey !== null) setCachedRun(cacheKey, answer.payload);
  return NextResponse.json(answer.payload, {
    headers: { "cache-control": "no-store" },
  });
}

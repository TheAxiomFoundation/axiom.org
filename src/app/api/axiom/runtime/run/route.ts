import { NextResponse } from "next/server";
import {
  getRuntimePackage,
  runCalculate,
  isRuntimeApiConfigured,
} from "@/lib/axiom/runtime/api";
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
  // A calculation may still refuse the wider ids (a colon in the path, a
  // council), so the narrower ones come first under the limit and can run
  // without them.
  const isWider = (id: string) => !isCalculationRuleId(id);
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

  const cacheKey = `${jurisdiction}/${programId}|${[...sectionRules]
    .sort()
    .join(",")}`;
  const cachedRun = getCachedRun(cacheKey);
  if (cachedRun !== null) {
    return NextResponse.json(cachedRun, {
      headers: { "cache-control": "no-store" },
    });
  }

  const detail = await getRuntimePackage(jurisdiction, programId);
  if (!detail?.sample_request) {
    return NextResponse.json({ error: "package_not_found" }, { status: 404 });
  }
  // As on the calculate route: no result worked out from a placeholder. Here
  // the sample household has to state the answer.
  const unanswered = placeholderInputsOf({ jurisdiction, programId }, detail)
    .filter((entry) => !sampleAnswers(detail.sample_request, entry))
    .map(({ name }) => name);
  if (unanswered.length > 0) {
    return NextResponse.json({ error: "missing_input", inputs: unanswered }, { status: 422 });
  }
  const sample = detail.sample_request as Record<string, unknown>;
  const baseVariables = Array.isArray(sample.variables)
    ? (sample.variables as string[])
    : detail.default_outputs;
  const requestWith = (rules: string[]) =>
    rules.length > 0
      ? {
          ...sample,
          variables: [...new Set([...baseVariables, ...rules])],
        }
      : detail.sample_request;
  // The sample's own variables stay in every run; only the rest can go.
  const added = sectionRules.filter((id) => !baseVariables.includes(id));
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
  // So there are three calls at most, no two alike. An engine timeout is a
  // `runtime_error` too, and can't be told apart. Our own timeout, a rate
  // limit or any other API error ends the run.
  let refused = false;
  let result = await runCalculate(requestWith(added), () => {
    refused = true;
  });
  if (
    widerRules.length > 0 &&
    (refused || (result && !("outputs" in result)))
  ) {
    logLeftOut(widerRules, "the API gave no result with them");
    result = await runCalculate(requestWith(narrowRules));
  }
  if (result && !("outputs" in result) && narrowRules.length > 0) {
    // The section's rules may lag the certified ledger, read an input the
    // sample leaves out and the package gives no default, or be withheld,
    // while the sample itself still runs, so the reader keeps its outputs,
    // just unlit.
    logLeftOut(narrowRules, "the API gave no result with them");
    result = await runCalculate(detail.sample_request);
  }
  if (result && "uncertified" in result) {
    return NextResponse.json({ error: "uncertified_program" }, { status: 422 });
  }
  if (result && "withheld" in result) {
    return NextResponse.json({ error: "withheld_output", message: result.withheld }, { status: 422 });
  }
  if (!result || "missingInput" in result) {
    return NextResponse.json({ error: "calculate_failed" }, { status: 502 });
  }
  const payload = {
    outputs: result.outputs,
    trace: result.trace ?? [],
    period: detail.default_period ?? null,
    sample: true,
    provenance: result.provenance ?? null,
  };
  setCachedRun(cacheKey, payload);
  return NextResponse.json(payload, {
    headers: { "cache-control": "no-store" },
  });
}

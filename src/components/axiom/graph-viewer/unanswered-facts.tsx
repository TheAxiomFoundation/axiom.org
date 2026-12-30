"use client";

import { useMemo } from "react";
import { humanizeRuleName } from "./citations";
import { relevantInputs } from "./result-explanation";
import type { RunPayload } from "./run-request";
import type { ProgramGraph } from "./types";

/** How many facts the sentence names before it counts the rest. */
const NAMED = 6;

const bareName = (name: string) => name.replace(/^input\./, "");

/** A name inside a sentence: `applicable_budget_standard` → "applicable budget
 *  standard". Acronyms keep their capitals. */
const inSentence = (name: string) =>
  humanizeRuleName(name)
    .split(" ")
    .map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()))
    .join(" ");

const spoken = (value: unknown) => (typeof value === "boolean" ? (value ? "yes" : "no") : String(value));

/**
 * Below the result of one file's run, in addition to the general sentence:
 * facts nobody answered, with the default that filled each. Only inputs that
 * `ruleId`, the rule on screen, depends on, by name and entity. The list can be
 * incomplete, so the words never say that these are all.
 */
export function UnansweredFacts({ graph, run, ruleId }: {
  graph: ProgramGraph | null;
  run: Pick<RunPayload, "defaulted_inputs">;
  ruleId: string | null;
}) {
  const own = useMemo(() => {
    const ids = new Set(graph && ruleId ? relevantInputs(graph, ruleId) : []);
    return new Set((graph?.inputs ?? []).filter(({ legalId, entity }) => entity && ids.has(legalId)).map(({ name, entity }) => `${entity}:${bareName(name)}`));
  }, [graph, ruleId]);
  // Keyed by label: a run's second request lists the same facts again.
  const facts = new Map(
    (run.defaulted_inputs ?? [])
      .filter(({ name, entity }) => own.has(`${entity}:${bareName(name)}`))
      // Stable within each group, before picking the six or spelling out yes/no.
      .sort((a, b) => Number(typeof b.value === "boolean") - Number(typeof a.value === "boolean"))
      .map(({ name, value, record }) => [`${inSentence(bareName(name))}${record ? ` for ${record.replace(/_/g, " ")}` : ""}`, spoken(value)] as const),
  );
  if (facts.size === 0) return null;
  const rest = facts.size - NAMED;
  const parts = [...facts].slice(0, NAMED).map(([label, value]) => `${label} (${value})`);
  if (rest > 0) parts.push(`${rest} more`);
  const named = [parts.slice(0, -1).join(", "), parts.at(-1)].filter(Boolean).join(" and ");
  return <>
    <p className="workspace-result-fallback" role="note">{`Unanswered facts filled with a default in this run include: ${named}.`}</p>
    {rest > 0 && <details className="workspace-unanswered">
      <summary>These {facts.size} facts</summary>
      <ul>{[...facts].map(([label, value]) => <li key={label}>{`${label}: ${value}`}</li>)}</ul>
    </details>}
  </>;
}

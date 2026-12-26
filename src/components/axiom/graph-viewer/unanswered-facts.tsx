"use client";

import { useMemo } from "react";
import { humanizeRuleName } from "./citations";
import { inputsFeeding } from "./feeding-inputs";
import { UNANSWERED_FACTS, type RunPayload } from "./run-request";
import type { ProgramGraph } from "./types";

/** How many facts the sentence names before it counts the rest. */
const NAMED = 6;

/** A name inside a sentence: `applicable_budget_standard` → "applicable budget
 *  standard". Acronyms keep their capitals. */
const inSentence = (name: string) =>
  humanizeRuleName(name)
    .split(" ")
    .map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()))
    .join(" ");

const spoken = (value: unknown) => (typeof value === "boolean" ? (value ? "yes" : "no") : String(value));

/**
 * Under the result of one file's run: the facts nobody answered, with the value
 * that stood in for each. Only those that feed `ruleId`, the rule whose result
 * this is; the form asks for no others. A rule can skip a branch, so it says
 * that the result may have used them. Without a list, the general sentence.
 */
export function UnansweredFacts({ graph, run, ruleId }: {
  graph: ProgramGraph | null;
  run: Pick<RunPayload, "defaulted_inputs">;
  ruleId: string | null;
}) {
  const feeding = useMemo(() => (graph && ruleId ? inputsFeeding(graph, ruleId) : null), [graph, ruleId]);
  if (!run.defaulted_inputs) return <p className="workspace-result-fallback" role="note">In this run, {UNANSWERED_FACTS}.</p>;
  // A run's second request lists the same facts again.
  const listed = new Map(run.defaulted_inputs.map((input) => [`${input.record ?? ""}:${input.name}`, input]));
  const facts = [...listed]
    .filter(([, { name }]) => !feeding || feeding.has(name))
    .map(([key, { name, value, record }]) => ({
      key,
      label: `${inSentence(name)}${record ? ` for ${record.replace(/_/g, " ")}` : ""}`,
      value: spoken(value),
    }));
  if (facts.length === 0) return null;
  const rest = facts.length - NAMED;
  const parts = facts.slice(0, NAMED).map(({ label, value }) => `${label} (${value})`);
  if (rest > 0) parts.push(`${rest} more`);
  const named = [parts.slice(0, -1).join(", "), parts.at(-1)].filter(Boolean).join(" and ");
  const count = `${facts.length} ${facts.length === 1 ? "fact" : "facts"}`;
  const where = !feeding ? "in this run" : facts.length === 1 ? "that feeds this result" : "that feed this result";
  return <>
    <p className="workspace-result-fallback" role="note">{`You did not answer ${count} ${where}. Unanswered facts it may have used: ${named}.`}</p>
    {rest > 0 && <details className="workspace-unanswered">
      <summary>All {facts.length} unanswered facts</summary>
      <ul>{facts.map(({ key, label, value }) => <li key={key}>{`${label}: ${value}`}</li>)}</ul>
    </details>}
  </>;
}

import type { WithheldOutputs } from "@/lib/axiom/runtime/withheld";
import { humanizeRuleName } from "./graph-viewer/citations";

// The results a visitor comes for, by every name a package has for them.
const KEY_RESULTS: Readonly<Record<string, string>> = {
  snap_benefit: "SNAP benefit",
  snap_benefit_amount: "SNAP benefit",
  snap_regular_month_allotment: "SNAP benefit",
  na_regular_month_allotment: "SNAP benefit",
  snap_eligible: "SNAP eligibility",
  snap_net_income: "SNAP net income",
  snap_net_monthly_income: "SNAP net income",
  na_net_income: "SNAP net income",
};
const KEY_LABELS: ReadonlySet<string> = new Set(Object.values(KEY_RESULTS));

/** A result's name as a visitor reads it. Arizona's rules open with short
 *  forms of its name and its program's. */
export function resultLabel(id: string): string {
  const name = id.slice(id.lastIndexOf("#") + 1);
  if (Object.hasOwn(KEY_RESULTS, name)) return KEY_RESULTS[name]!;
  return humanizeRuleName(name).replace(/^Az\b/, "Arizona").replace(/^Na\b/, "Nutrition Assistance");
}

/** A reason in the visitor's words: "this program", and no rule names. */
export function plainReason(reason: string): string {
  const said = reason
    .trim()
    .replace(/\.$/, "")
    .replace(/\b([Tt])his package\b/g, "$1his program")
    .replace(/\b[a-z]+(?:_[a-z0-9]+)+\b/g, resultLabel);
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
}

/** The results' names, without repeats: the key ones, or the first few, and
 *  how many more. */
function namesOf(outputs: string[]): string {
  const labels = [...new Set(outputs.map(resultLabel))];
  const key = labels.filter((label) => KEY_LABELS.has(label));
  const shown = key.length > 0 ? key : labels.slice(0, 3);
  const others = labels.filter((label) => !shown.includes(label));
  const parts = [...shown, ...(others.length > 1 ? [`${others.length} more results`] : others)];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "";
}

/** One group as a sentence or two: which results have no answer, and why. */
export function withheldSentence({ outputs, reason }: WithheldOutputs): string {
  return outputs.length > 0 ? `No answer for ${namesOf(outputs)}. ${plainReason(reason)}` : plainReason(reason);
}

const isKey = ({ outputs }: WithheldOutputs) => outputs.length === 0 || outputs.some((id) => KEY_LABELS.has(resultLabel(id)));

/** Which results have no answer, and why: the ones a visitor comes for in the
 *  open, the others behind a line where there are both. */
export function WithheldNotes({ groups, className }: { groups: WithheldOutputs[] | undefined; className?: string }) {
  if (!groups || groups.length === 0) return null;
  const key = groups.filter(isKey);
  const open = key.length > 0 ? key : groups;
  const rest = groups.filter((group) => !open.includes(group));
  const note = (group: WithheldOutputs) => (
    <p key={group.reason} className={className} role="note">
      {withheldSentence(group)}
    </p>
  );
  return (
    <>
      {open.map(note)}
      {rest.length > 0 && (
        <details className={className}>
          <summary>Other results without an answer</summary>
          {rest.map(note)}
        </details>
      )}
    </>
  );
}

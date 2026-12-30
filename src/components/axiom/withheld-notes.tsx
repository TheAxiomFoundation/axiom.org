import type { WithheldOutputs } from "@/lib/axiom/runtime/withheld";
import { humanizeRuleName } from "./graph-viewer/citations";

/** What a program gives no answer for, as the API lists it: each reason word
 *  for word, with every name it covers. The first reason stands open. */
export function WithheldNotes({ groups, className }: { groups: WithheldOutputs[] | undefined; className?: string }) {
  if (!groups || groups.length === 0) return null;
  const note = ({ outputs, reason }: WithheldOutputs) => (
    <div key={`${reason} ${outputs.join(" ")}`}>
      <p>{reason}</p>
      {outputs.length > 0 && <p>No answer for: {outputs.map(humanizeRuleName).join(", ")}</p>}
    </div>
  );
  return (
    <div className={className} role="note" aria-label="Results without an answer">
      {note(groups[0]!)}
      {groups.length > 1 && (
        <details>
          <summary>{groups.length === 2 ? "Another reason" : `${groups.length - 1} more reasons`}</summary>
          {groups.slice(1).map(note)}
        </details>
      )}
    </div>
  );
}

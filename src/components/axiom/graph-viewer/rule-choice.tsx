import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { humanizeCitation, humanizeRuleName, humanizeSource } from "./citations";
import type { LegalId, RuleNode } from "./types";

const PAGE = 12;

/** The rules a file link could open on when none leads, in the file's
 *  own order. Picking one opens it as a link naming it would. */
export function RuleChoice({ file, rules, onPick }: { file: LegalId; rules: RuleNode[]; onPick: (id: LegalId) => void }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rules : rules.slice(0, PAGE);
  return <section className="rule-workspace workspace-rule-choice" aria-label="Choose a rule">
    <div className="workspace-subject"><div>
      <h1>Choose a rule</h1>
      <p className="workspace-citation" role="status">No single rule leads {humanizeCitation(file)}. Pick one of these {rules.length} to open.</p>
    </div></div>
    <div className="library-results">{shown.map((rule, index) =>
      // Show more goes away on use: the first rule it adds takes the focus.
      <button type="button" className="library-row" key={rule.legalId} autoFocus={index === PAGE} onClick={() => onPick(rule.legalId)}><div><strong>{humanizeRuleName(rule.name)}</strong>{rule.source && <p>{humanizeSource(rule.source)}</p>}</div><ArrowRight size={18} aria-hidden="true" /></button>)}</div>
    {shown.length < rules.length && <button type="button" className="library-more" onClick={() => setExpanded(true)}>Show {rules.length - shown.length} more</button>}
  </section>;
}

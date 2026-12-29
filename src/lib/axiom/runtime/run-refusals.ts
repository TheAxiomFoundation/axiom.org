import { PAUSED_FILES } from "./paused-files";

/** Why a file can't be calculated, as the page says it. */
export interface PlainRefusal {
  text: string;
  /** The reason as the API or a route sent it, for people who work on the
   *  rules. Null where that is the sentence itself. */
  details: string | null;
}

export const CANT_CALCULATE = "Axiom can't calculate this right now.";

const NOT_BUILT = "Axiom can't calculate this yet: a calculation can't be built from its rule files so far.";
const ONLY_ASSEMBLES = "Axiom can't calculate this file by itself: it only puts a program together from other rule files.";
const TAKES_IN_A_PROGRAM = "Axiom can't calculate this file by itself: one of the files it needs puts a whole program together.";
const CANT_APPLY_RELATIONSHIPS =
  "Axiom can't calculate this right now: the calculation can't apply the relationships that these rules need.";

/** The reasons whose whole text is fixed. A sentence says no more than is
 *  true each time its text is sent. */
const FIXED = new Map<string, string>([
  // From the API (calculate-by-root.ts there), and this page's own words for
  // its codes (graph-viewer/api.ts).
  ["This subtree does not compile to an executable program.", NOT_BUILT],
  ["The compiler produced an unreadable artifact.", NOT_BUILT],
  [
    "An imported module in this subtree is not present in the encoding mirror; the subtree cannot be compiled.",
    "Axiom can't calculate this yet: one of the rule files it needs is missing.",
  ],
  ["Compositions are program assembly, not provisions; compose a program instead.", ONLY_ASSEMBLES],
  ["This source assembles a program and cannot run as an individual provision.", ONLY_ASSEMBLES],
  ["This subtree imports a composition module; on-demand execution serves provision-backed subtrees only.", TAKES_IN_A_PROGRAM],
  ["This source depends on a program assembly that cannot run as an individual provision.", TAKES_IN_A_PROGRAM],
  // From our own routes (root-inputs and calculate).
  [
    "This source relates people to units in a way a scenario cannot represent yet.",
    "Axiom can't calculate this yet: its rules use a relationship that this page can't ask about so far.",
  ],
  ["The runtime's compiled relationships do not match this source's declarations, so roles cannot be offered.", CANT_APPLY_RELATIONSHIPS],
  ["The runtime's relationships for this scope do not match its declarations, so roles cannot be applied.", CANT_APPLY_RELATIONSHIPS],
  [
    "This source links instances such as payments to a unit, and the connected runtime cannot allocate them yet.",
    "Axiom can't calculate this yet: its rules link items such as payments to a group such as a household, and the calculation can't take that in so far.",
  ],
  [
    "This source needs each person's relationship roles, and the connected runtime cannot take them yet.",
    "Axiom can't calculate this yet: it needs to know who belongs to which group, and the calculation can't take that in so far.",
  ],
  [
    "The runtime did not confirm the relationship roles, so its result is withheld.",
    "Axiom can't show this result: the calculation didn't confirm that it used the relationships in your answers.",
  ],
  [
    "The runtime did not confirm the scenario's payments and other instances, so its result is withheld.",
    "Axiom can't show this result: the calculation didn't confirm that it used your answers about payments or other items.",
  ],
]);

/** The reasons that hold a name, a number or the compiler's own message, which
 *  can be empty. The first match counts, so the narrower one stands first. */
const WITH_A_PART: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /^This subtree does not compile to an executable program: failed to load RuleSpec module `[^`]+`: RuleSpec module `[^`]+` declares removed plural `corpus_citation_paths`; every source\/proof node must declare exactly one singular `corpus_citation_path`$/,
    "Axiom can't calculate this yet: one of the rule files it needs is still in an older format.",
  ],
  [
    /^This subtree does not compile to an executable program: failed to load RuleSpec module `[^`]+`:(?: |$)/,
    "Axiom can't calculate this yet: its calculation can't read one of the rule files it needs.",
  ],
  [/^This subtree does not compile to an executable program:(?: |$)/, NOT_BUILT],
  [
    /^This root's import closure exceeds \d+ modules; compose a registered program instead\.$/,
    "Axiom can't calculate this here: it needs more rule files than one calculation can take in.",
  ],
];

/** The sentence for a visitor. A reason we don't know names no cause. */
export function plainRefusal(reason: string): PlainRefusal {
  // The sentence on a paused file is written for the visitor already.
  if (PAUSED_FILES.some((file) => file.reason === reason)) return { text: reason, details: null };
  const known = FIXED.get(reason) ?? WITH_A_PART.find(([text]) => text.test(reason))?.[1];
  return { text: known ?? CANT_CALCULATE, details: reason };
}

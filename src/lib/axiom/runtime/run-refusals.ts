import { PAUSED_FILES } from "./paused-files";

/** Why a file can't be calculated, as the page says it. */
export interface PlainRefusal {
  text: string;
  /** The reason as the API or a route sent it, for people who work on the
   *  rules. Null where that is the sentence itself. */
  details: string | null;
}

export const CANT_CALCULATE = "Axiom can't calculate this right now.";

/**
 * The reasons we know, by the text they come in, and what each means to a
 * visitor. The first match counts. A sentence names only what its text says.
 */
const KNOWN: ReadonlyArray<readonly [RegExp, string]> = [
  // From the API (calculate-by-root.ts there).
  [
    /^This subtree does not compile to an executable program: [\s\S]* declares removed plural `corpus_citation_paths`/,
    "Axiom can't calculate this yet: one of the rule files it needs is still in an older format.",
  ],
  [
    /^This subtree does not compile to an executable program: failed to load RuleSpec module /,
    "Axiom can't calculate this yet: its calculation can't read one of the rule files it needs.",
  ],
  [
    /^(?:This subtree does not compile to an executable program|The compiler produced an unreadable artifact)/,
    "Axiom can't calculate this yet: a calculation can't be built from its rule files so far.",
  ],
  [
    /^An imported module in this subtree is not present /,
    "Axiom can't calculate this yet: one of the rule files it needs is missing.",
  ],
  [
    /^This root's import closure exceeds \d+ modules/,
    "Axiom can't calculate this here: it needs more rule files than one calculation can take in.",
  ],
  [
    /^(?:Compositions are program assembly|This source assembles a program )/,
    "Axiom can't calculate this file by itself: it only puts a program together from other rule files.",
  ],
  [
    /^This (?:subtree imports a composition module|source depends on a program assembly )/,
    "Axiom can't calculate this file by itself: one of the files it needs puts a whole program together.",
  ],
  // From our own routes (root-inputs and calculate).
  [
    /^This source relates people to units in a way /,
    "Axiom can't calculate this yet: its rules link people and groups in a way that this page can't ask about so far.",
  ],
  [
    /^The runtime's (?:compiled )?relationships .*do not match /,
    "Axiom can't calculate this right now: its calculation and its rule files don't list the same relationships.",
  ],
  [
    /^This source links instances such as payments /,
    "Axiom can't calculate this yet: its rules count single items such as payments, and the calculation can't take those in so far.",
  ],
  [
    /^This source needs each person's relationship roles, /,
    "Axiom can't calculate this yet: it needs to know who belongs to which group, and the calculation can't take that in so far.",
  ],
  [
    /^The runtime did not confirm the relationship roles, /,
    "Axiom can't show this result: the calculation didn't confirm that it used your answers on who belongs to which group.",
  ],
  [
    /^The runtime did not confirm the scenario's payments /,
    "Axiom can't show this result: the calculation didn't confirm that it used the payments and other items you entered.",
  ],
];

/** The sentence for a visitor. A reason we don't know names no cause. */
export function plainRefusal(reason: string): PlainRefusal {
  // The sentence on a paused file is written for the visitor already.
  if (PAUSED_FILES.some((file) => file.reason === reason)) return { text: reason, details: null };
  return { text: KNOWN.find(([text]) => text.test(reason))?.[1] ?? CANT_CALCULATE, details: reason };
}

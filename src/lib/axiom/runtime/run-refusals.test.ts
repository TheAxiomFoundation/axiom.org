import { describe, expect, it } from "vitest";
import { PAUSED_FILES } from "./paused-files";
import { CANT_CALCULATE, plainRefusal } from "./run-refusals";

const COMPILE = "This subtree does not compile to an executable program";

describe("why a file can't be calculated, in plain words", () => {
  // The texts as axiom-api and our own routes send them.
  it.each([
    [
      `${COMPILE}: failed to load RuleSpec module \`us:statutes/26/32\`: RuleSpec module \`us:policies/irs/rev-proc-2025-32/earned-income-credit\` declares removed plural \`corpus_citation_paths\`; every source/proof node must declare exactly one singular \`corpus_citation_path\``,
      "Axiom can't calculate this yet: one of the rule files it needs is still in an older format.",
    ],
    [
      `${COMPILE}: failed to load RuleSpec module \`us:statutes/26/25A\`: yaml parse error: module.source_verification: unknown field \`values\`, expected one of \`corpus_citation_path\`, \`source_sha256\`, \`upstream_source_check\` at line 12 column 5`,
      "Axiom can't calculate this yet: its calculation can't read one of the rule files it needs.",
    ],
    [`${COMPILE}: unit \`ILS\` was not declared`, "Axiom can't calculate this yet: a calculation can't be built from its rule files so far."],
    [`${COMPILE}.`, "Axiom can't calculate this yet: a calculation can't be built from its rule files so far."],
    ["The compiler produced an unreadable artifact.", "Axiom can't calculate this yet: a calculation can't be built from its rule files so far."],
    [
      "An imported module in this subtree is not present in the encoding mirror; the subtree cannot be compiled.",
      "Axiom can't calculate this yet: one of the rule files it needs is missing.",
    ],
    [
      "This root's import closure exceeds 120 modules; compose a registered program instead.",
      "Axiom can't calculate this here: it needs more rule files than one calculation can take in.",
    ],
    ...["Compositions are program assembly, not provisions; compose a program instead.", "This source assembles a program and cannot run as an individual provision."].map((text) =>
      [text, "Axiom can't calculate this file by itself: it only puts a program together from other rule files."]),
    ...["This subtree imports a composition module; on-demand execution serves provision-backed subtrees only.", "This source depends on a program assembly that cannot run as an individual provision."].map((text) =>
      [text, "Axiom can't calculate this file by itself: one of the files it needs puts a whole program together."]),
    [
      "This source relates people to units in a way a scenario cannot represent yet.",
      "Axiom can't calculate this yet: its rules link people and groups in a way that this page can't ask about so far.",
    ],
    ...["The runtime's compiled relationships do not match this source's declarations, so roles cannot be offered.", "The runtime's relationships for this scope do not match its declarations, so roles cannot be applied."].map((text) =>
      [text, "Axiom can't calculate this right now: its calculation and its rule files don't list the same relationships."]),
    [
      "This source links instances such as payments to a unit, and the connected runtime cannot allocate them yet.",
      "Axiom can't calculate this yet: its rules count single items such as payments, and the calculation can't take those in so far.",
    ],
    [
      "This source needs each person's relationship roles, and the connected runtime cannot take them yet.",
      "Axiom can't calculate this yet: it needs to know who belongs to which group, and the calculation can't take that in so far.",
    ],
    [
      "The runtime did not confirm the relationship roles, so its result is withheld.",
      "Axiom can't show this result: the calculation didn't confirm that it used your answers on who belongs to which group.",
    ],
    [
      "The runtime did not confirm the scenario's payments and other instances, so its result is withheld.",
      "Axiom can't show this result: the calculation didn't confirm that it used the payments and other items you entered.",
    ],
  ])("%s", (reason, text) => {
    expect(plainRefusal(reason)).toEqual({ text, details: reason });
  });

  it("names no cause for a reason we don't know, and keeps its text", () => {
    for (const reason of [
      "division by zero",
      "the engine declined this computation without a message.",
      "The runtime could not check this source (422). Try again later.",
      // A known text counts only where the reason starts with it.
      `Something else: ${COMPILE}`,
      "Another file declares removed plural `corpus_citation_paths`",
    ]) expect(plainRefusal(reason)).toEqual({ text: CANT_CALCULATE, details: reason });
  });

  it("leaves the sentence on a paused file as it is", () => {
    for (const { reason } of PAUSED_FILES) expect(plainRefusal(reason)).toEqual({ text: reason, details: null });
  });
});

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ProgramGraph } from "./types";
import { UnansweredFacts } from "./unanswered-facts";

afterEach(cleanup);

const file = "us-fl:policies/manual/page-21";
const benefit = `${file}#benefit`;
const other = `${file}#other`;
const input = (name: string) => ({ legalId: `${file}#input.${name}`, name, fileLegalId: file, entity: "TanfUnit" });
/** `benefit` reads every name given, and a second rule reads `unrelated`. */
const graphOf = (...names: string[]): ProgramGraph => {
  const rule = (legalId: string, inputDeps: string[]) => ({
    legalId, name: legalId.split("#")[1]!, fileLegalId: file, kind: "derived", entity: "TanfUnit", dtype: null, period: null, unit: null, source: null, ruleDeps: [], inputDeps, relationDeps: [],
  });
  return {
    rules: [rule(benefit, names.map((name) => input(name).legalId)), rule(other, [input("unrelated").legalId])],
    inputs: [...names, "unrelated"].map(input),
    relations: [], ownOutputs: [benefit, other], terminalOutputs: [benefit, other],
  };
};
type Listed = { name: string; value: unknown; record?: string };
const show = (listed: Listed[] | undefined, ruleId: string | null = benefit) => {
  const { container } = render(<UnansweredFacts graph={graphOf(...new Set((listed ?? []).map(({ name }) => name)))} run={{ defaulted_inputs: listed }} ruleId={ruleId} />);
  return container;
};
const sentence = () => screen.getByRole("note").textContent;

describe("the facts a run of one file had no answer for", () => {
  it("names a blank amount and a blank yes-or-no with what stood in", () => {
    show([{ name: "applicable_budget_standard", value: 0 }, { name: "is_student", value: false }]);
    expect(sentence()).toBe("You did not answer 2 facts that feed this result. Unanswered facts it may have used: applicable budget standard (0) and is student (no).");
  });

  it("names 1 for a blank number that counted as 1", () => {
    show([{ name: "household_size", value: 1 }, { name: "rent", value: 0 }]);
    expect(sentence()).toBe("You did not answer 2 facts that feed this result. Unanswered facts it may have used: household size (1) and rent (0).");
  });

  it("names a default that isn't 0 as it is", () => {
    show([{ name: "household_size", value: 1 }, { name: "is_resident", value: true }, { name: "pay_frequency", value: "monthly" }]);
    expect(sentence()).toContain("household size (1), is resident (yes) and pay frequency (monthly).");
  });

  it("says one fact in the singular, and keeps an acronym's capitals", () => {
    show([{ name: "snap_income", value: 0 }]);
    expect(sentence()).toBe("You did not answer 1 fact that feeds this result. Unanswered facts it may have used: SNAP income (0).");
  });

  it("counts an added person's facts by themselves, and a fact that two requests list once", () => {
    const listed = [{ name: "age", value: 0 }, { name: "age", value: 0, record: "person_2" }, { name: "amount", value: 0, record: "retirement_account_1" }];
    show([...listed, ...listed]);
    expect(sentence()).toBe("You did not answer 3 facts that feed this result. Unanswered facts it may have used: age (0), age for person 2 (0) and amount for retirement account 1 (0).");
  });

  it("names six and counts the rest, with all of them in the list that opens", () => {
    const names = Array.from({ length: 15 }, (_, index) => `amount_${index + 1}`);
    const container = show(names.map((name) => ({ name, value: 0 })));
    expect(sentence()).toBe("You did not answer 15 facts that feed this result. Unanswered facts it may have used: amount 1 (0), amount 2 (0), amount 3 (0), amount 4 (0), amount 5 (0), amount 6 (0) and 9 more.");
    expect(container.querySelector("summary")).toHaveTextContent("All 15 unanswered facts");
    expect([...container.querySelectorAll("details li")].map((item) => item.textContent)).toEqual(names.map((name) => `${name.replace("_", " ")}: 0`));
  });

  it("opens no list when the sentence names every fact", () => {
    const container = show(Array.from({ length: 6 }, (_, index) => ({ name: `amount_${index + 1}`, value: 0 })));
    expect(container.querySelector("details")).toBeNull();
  });

  it("leaves out a fact that feeds only another rule, which the form didn't ask for", () => {
    const listed = [{ name: "applicable_budget_standard", value: 0 }, { name: "unrelated", value: 0 }];
    render(<UnansweredFacts graph={graphOf("applicable_budget_standard")} run={{ defaulted_inputs: listed }} ruleId={benefit} />);
    expect(sentence()).toBe("You did not answer 1 fact that feeds this result. Unanswered facts it may have used: applicable budget standard (0).");
  });

  it("speaks of the whole run where no computed rule is shown", () => {
    show([{ name: "applicable_budget_standard", value: 0 }], null);
    expect(sentence()).toBe("You did not answer 1 fact in this run. Unanswered facts it may have used: applicable budget standard (0).");
  });

  it("says nothing when nothing was left blank", () => {
    expect(show([])).toBeEmptyDOMElement();
  });

  it("gives the general sentence when the inputs couldn't be read", () => {
    show(undefined);
    expect(sentence()).toBe("In this run, unanswered facts count as zero or false, unless the program sets another default.");
  });
});

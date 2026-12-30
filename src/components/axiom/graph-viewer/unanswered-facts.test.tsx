import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ProgramGraph } from "./types";
import { UnansweredFacts } from "./unanswered-facts";

afterEach(cleanup);

const file = "us-fl:policies/manual/page-21";
const benefit = `${file}#benefit`;
type Input = { name: string; entity?: string | null };
type Listed = { name: string; entity?: string; value: unknown; record?: string };
const idOf = ({ name, entity }: Input) => `${file}/${entity}#input.${name}`;
/** `benefit` reads the inputs in `own`; a second rule reads those in `other`. */
const graphOf = (own: Input[], other: Input[] = []): ProgramGraph => {
  const rule = (name: string, inputs: Input[]) => ({
    legalId: `${file}#${name}`, name, fileLegalId: file, kind: "derived", entity: "TanfUnit", dtype: null, period: null, unit: null, source: null, ruleDeps: [], inputDeps: inputs.map(idOf), relationDeps: [],
  });
  return {
    rules: [rule("benefit", own), rule("other", other)],
    inputs: [...own, ...other].map((input) => ({ ...input, legalId: idOf(input), fileLegalId: file })),
    relations: [], ownOutputs: [benefit], terminalOutputs: [benefit],
  };
};
const amount = (name: string, value: unknown = 0, record?: string): Listed => ({ name, value, entity: "TanfUnit", ...(record && { record }) });
const show = (listed: Listed[] | undefined, graph = graphOf(listed ?? []), ruleId: string | null = benefit) =>
  render(<UnansweredFacts graph={graph} run={{ defaulted_inputs: listed }} ruleId={ruleId} />).container;
const sentence = () => screen.getByRole("note").textContent;

describe("the facts named below a file's result", () => {
  it("names a blank amount and a blank yes-or-no with the default that filled each", () => {
    show([amount("applicable_budget_standard"), amount("is_student", false)]);
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: is student (no) and applicable budget standard (0).");
  });

  it("names 1 for a blank number that counted as 1, and other defaults as they are", () => {
    show([amount("household_size", 1), amount("is_resident", true), amount("pay_frequency", "monthly")]);
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: is resident (yes), household size (1) and pay frequency (monthly).");
  });

  it("keeps an acronym's capitals", () => {
    show([amount("snap_income")]);
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: SNAP income (0).");
  });

  it("calls person 1 by that name beside others, and names once what two requests list", () => {
    const listed = [amount("age", 0, "person_1"), amount("age", 0, "person_2"), amount("amount", 0, "retirement_account_1")];
    show([...listed, ...listed]);
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: age for person 1 (0), age for person 2 (0) and amount for retirement account 1 (0).");
  });

  it("names six and counts the rest, with all of them in the list that opens", () => {
    const listed = Array.from({ length: 15 }, (_, index) => amount(`amount_${index + 1}`));
    const container = show(listed);
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: amount 1 (0), amount 2 (0), amount 3 (0), amount 4 (0), amount 5 (0), amount 6 (0) and 9 more.");
    expect(container.querySelector("summary")).toHaveTextContent("These 15 facts");
    expect([...container.querySelectorAll("details li")].map((item) => item.textContent)).toEqual(listed.map(({ name }) => `${name.replace("_", " ")}: 0`));
    cleanup();
    expect(show(listed.slice(0, 6)).querySelector("details")).toBeNull();
  });

  it("puts yes-or-no questions first in both the six names and the full list, keeping each group's order", () => {
    const listed = [
      amount("rent"), amount("wages"), amount("is_student", false), amount("age"),
      amount("savings"), amount("income"), amount("is_resident", true), amount("has_children", false),
    ];
    const container = show([...listed, ...listed]);
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: is student (no), is resident (yes), has children (no), rent (0), wages (0), age (0) and 2 more.");
    expect(container.querySelector("summary")).toHaveTextContent("These 8 facts");
    expect([...container.querySelectorAll("details li")].map((item) => item.textContent)).toEqual([
      "is student: no", "is resident: yes", "has children: no", "rent: 0", "wages: 0", "age: 0", "savings: 0", "income: 0",
    ]);
  });

  it("names the rate of the entity that the rule reads, not another entity's", () => {
    const [person, taxUnit] = [{ name: "rate", entity: "Person" }, { name: "rate", entity: "TaxUnit" }];
    const listed = [{ ...person, value: 1 }, { ...taxUnit, value: 2 }];
    show(listed, graphOf([person], [taxUnit]));
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: rate (1).");
    cleanup();
    // The list has one entry for a name: another entity's says nothing here.
    expect(show([listed[1]!], graphOf([person], [taxUnit]))).toBeEmptyDOMElement();
  });

  it("knows an input that the graph lists with its prefix", () => {
    show([{ name: "amount", value: 0, entity: "Payment", record: "payment_2" }], graphOf([{ name: "input.amount", entity: "Payment" }]));
    expect(sentence()).toBe("Unanswered facts filled with a default in this run include: amount for payment 2 (0).");
  });

  it("says nothing of an input that another rule reads, or whose entity isn't known", () => {
    const rent = amount("rent");
    expect(show([rent], graphOf([amount("wages")], [rent]))).toBeEmptyDOMElement();
    cleanup();
    expect(show([rent], graphOf([{ name: "rent", entity: null }]))).toBeEmptyDOMElement();
    cleanup();
    expect(show([{ name: "rent", value: 0 }], graphOf([{ name: "rent" }]))).toBeEmptyDOMElement();
    cleanup();
    expect(show([rent], graphOf([rent]), null)).toBeEmptyDOMElement();
  });

  it("says nothing without a list", () => {
    expect(show(undefined)).toBeEmptyDOMElement();
    cleanup();
    expect(show([])).toBeEmptyDOMElement();
  });
});

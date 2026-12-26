import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { plainReason, resultLabel, withheldSentence, WithheldNotes } from "./withheld-notes";

it("names results as a visitor reads them", () => {
  expect(["us-az:policy#na_net_income", "snap_benefit_amount", "snap_eligible", "az_standard_utility_allowance", "na_gross_income", "snap_gross_income"].map(resultLabel))
    .toEqual(["SNAP net income", "SNAP benefit", "SNAP eligibility", "Arizona Standard Utility Allowance", "Nutrition Assistance Gross Income", "SNAP Gross Income"]);
});

it("puts a reason in the visitor's words", () => {
  expect(plainReason("this package takes household_size as one.")).toBe("This program takes Household Size as one.");
});

describe("withheldSentence", () => {
  it.each([
    [["na_net_income", "snap_net_income"], "No answer for SNAP net income. Made up."],
    [["rent", "snap_eligible", "snap_benefit_amount"], "No answer for SNAP eligibility, SNAP benefit and Rent. Made up."],
    [["rent", "wages", "snap_eligible"], "No answer for SNAP eligibility and 2 more results. Made up."],
    [["a", "b", "c", "d", "e"], "No answer for A, B, C and 2 more results. Made up."],
    [[], "Made up."],
  ])("says %j", (outputs, sentence) => {
    expect(withheldSentence({ outputs, reason: "made up" })).toBe(sentence);
  });
});

describe("WithheldNotes", () => {
  const groups = [{ outputs: ["snap_net_income"], reason: "one" }, { outputs: ["rent"], reason: "two" }, { outputs: ["snap_eligible"], reason: "three" }];
  it("gives every reason, the ones for the key results in the open", () => {
    render(<WithheldNotes groups={groups} />);
    expect(screen.getAllByRole("note").filter((note) => !note.closest("details")).map((note) => note.textContent))
      .toEqual(["No answer for SNAP net income. One.", "No answer for SNAP eligibility. Three."]);
    expect(screen.getByText("Other results without an answer").closest("details")).toHaveTextContent("No answer for Rent. Two.");
  });
  it("folds nothing away where no key result is among them, and shows nothing without a group", () => {
    const { container, rerender } = render(<WithheldNotes groups={[groups[1]!]} />);
    expect(container.textContent).toBe("No answer for Rent. Two.");
    for (const none of [[], undefined]) {
      rerender(<WithheldNotes groups={none} />);
      expect(container.innerHTML).toBe("");
    }
  });
});

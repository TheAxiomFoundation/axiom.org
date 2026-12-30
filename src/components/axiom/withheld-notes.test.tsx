import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { WithheldNotes } from "./withheld-notes";

afterEach(cleanup);

it("prints each reason word for word, with every name it covers", () => {
  const first = "The amount needs the table for 2026; this program doesn't have it.";
  render(<WithheldNotes groups={[
    { outputs: ["na_net_income", "net_income", "rent", "limit"], reason: first },
    { outputs: ["work_test"], reason: "The two rules disagree." },
  ]} />);
  expect(screen.getByText(first)).toBeInTheDocument();
  expect(screen.getByText("No answer for: Na Net Income, Net Income, Rent, Limit")).toBeInTheDocument();
  expect(screen.getByText("Another reason").closest("details")).toHaveTextContent("The two rules disagree.No answer for: Work Test");
});

it("counts the reasons after the first, and shows nothing without one", () => {
  const { rerender, container } = render(<WithheldNotes groups={["a", "b", "c"].map((reason) => ({ outputs: [], reason }))} />);
  expect(screen.getByText("2 more reasons")).toBeInTheDocument();
  expect(container).not.toHaveTextContent("No answer for");
  rerender(<WithheldNotes groups={[]} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<WithheldNotes groups={undefined} />);
  expect(container).toBeEmptyDOMElement();
});

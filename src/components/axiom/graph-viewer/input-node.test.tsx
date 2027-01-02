import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, expect, it, vi } from "vitest";
import { InputEditContext, InputNode } from "./InteractiveRuleGraph";

afterEach(cleanup);

it.each<[string, Record<string, number | boolean>]>([
  ["default — false", { filed: false }],
  ["unanswered", {}],
])("says %s on an unanswered canvas card", (chip, defaults) => {
  const data = { kind: "input", label: "filed", legalId: "us:statutes/26/22#input.filed", source: "default", canExpose: false, value: "—", showValues: true };
  render(<ReactFlowProvider><InputEditContext.Provider value={{ values: { filed: false }, answered: new Set(), defaults, onChange: () => {} }}>
    <InputNode {...({ id: "node", data } as unknown as NodeProps)} />
  </InputEditContext.Provider></ReactFlowProvider>);
  expect(document.querySelector(".irg-default-chip")?.textContent).toBe(chip);
});

it.each(["input.notice_day", "notice_day"])("edits a day on the %s graph card without converting it to a number", fragment => {
  const data = { kind: "input", label: "notice_day", legalId: `us:statutes/26/22#${fragment}`, source: "default", canExpose: false };
  const onChange = vi.fn();
  render(<ReactFlowProvider><InputEditContext.Provider value={{ values: { notice_day: "" }, answered: new Set(), onChange }}>
    <InputNode {...({ id: "node", data } as unknown as NodeProps)} />
  </InputEditContext.Provider></ReactFlowProvider>);
  const field = screen.getByLabelText(/^Notice Day/i);
  expect(field).toHaveAttribute("type", "date");
  fireEvent.change(field, { target: { value: "2026-01-16" } });
  expect(onChange).toHaveBeenCalledWith("notice_day", "2026-01-16");
});

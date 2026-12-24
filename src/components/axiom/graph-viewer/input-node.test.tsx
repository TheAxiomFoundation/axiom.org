import { cleanup, render } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, expect, it } from "vitest";
import { InputEditContext, InputNode } from "./InteractiveRuleGraph";

afterEach(cleanup);

it.each<[string, Record<string, unknown>]>([
  ["using default", {}],
  ["default — 3", { ["constructor"]: 3 }],
])("names only an own default on a canvas card for an input named constructor: %s", (chip, defaults) => {
  const data = { kind: "input", label: "constructor", legalId: "us:statutes/26/22#constructor", source: "default", canExpose: false, value: "", showValues: true };
  render(<ReactFlowProvider><InputEditContext.Provider value={{ values: { ["constructor"]: Number.NaN } as unknown as Record<string, number>, answered: new Set(), defaults: defaults as Record<string, number>, onChange: () => {} }}>
    <InputNode {...({ id: "node", data } as unknown as NodeProps)} />
  </InputEditContext.Provider></ReactFlowProvider>);
  expect(document.querySelector(".irg-default-chip")).toHaveTextContent(new RegExp(`^${chip}$`));
});

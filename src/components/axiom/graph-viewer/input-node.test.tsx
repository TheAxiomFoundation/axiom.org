import { cleanup, render } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, expect, it } from "vitest";
import { InputEditContext, InputNode } from "./InteractiveRuleGraph";

afterEach(cleanup);

it.each([
  { defaults: {}, chip: "using default" },
  { defaults: { constructor: 3 }, chip: "default — 3" },
])("names only an own default on a canvas card for an input named constructor: $chip", ({ defaults, chip }) => {
  const data = { kind: "input", label: "constructor", legalId: "us:statutes/26/22#constructor", source: "default", canExpose: false, value: "", showValues: true };
  render(<ReactFlowProvider><InputEditContext.Provider value={{ values: { constructor: Number.NaN }, answered: new Set(), defaults: defaults as unknown as Record<string, number>, onChange: () => {} }}>
    <InputNode {...({ id: "node", data } as unknown as NodeProps)} />
  </InputEditContext.Provider></ReactFlowProvider>);
  expect(document.querySelector(".irg-default-chip")).toHaveTextContent(new RegExp(`^${chip}$`));
});

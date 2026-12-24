import { cleanup, render } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, expect, it } from "vitest";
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

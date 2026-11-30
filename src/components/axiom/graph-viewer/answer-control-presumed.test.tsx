import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnswerControl, censusInputMeta, inspectorDefaultValue, withRuntimeInputs } from "./viewer-app";

// viewer-app pulls in the canvas and library views; jsdom renders neither.
vi.mock("./InteractiveRuleGraph", async () => {
  const { createContext } = await import("react");
  return { InputEditContext: createContext(null), initialCollapse: () => new Set(), InteractiveRuleGraph: () => null };
});
vi.mock("./inspector-mini-graph", () => ({ InspectorMiniGraph: () => null }));
vi.mock("./corpus-library", () => ({ CorpusLibrary: () => null }));
vi.mock("@/lib/analytics", () => ({ trackAxiomEvent: vi.fn() }));

afterEach(cleanup);

// Part of 42 USC 1396a(xx)'s registry: the runtime catalog presumes 1 for
// the minimum wage and the national unemployment rate, and 0 for income.
// These tests render AnswerControl alone; viewer-app.test.tsx renders the
// inspector around it.
const meta = {
  dtypes: {
    applicable_minimum_wage_hourly_rate: "number",
    national_unemployment_rate: "number",
    monthly_income: "number",
  },
  defaults: {
    applicable_minimum_wage_hourly_rate: 1,
    national_unemployment_rate: 1,
    monthly_income: 0,
  },
};

const field = (name: string, placeholder = "answer…", value?: number) => {
  render(<AnswerControl name={name} value={value} meta={meta} onChange={vi.fn()} placeholder={placeholder} />);
  return screen.getByRole("spinbutton") as HTMLInputElement;
};

it("names a nonzero presumed number in the blank field", () => {
  const input = field("applicable_minimum_wage_hourly_rate");
  expect(input.value).toBe("");
  expect(input.placeholder).toBe("default — 1");
});

it("keeps the caller's placeholder when the default is zero", () => {
  expect(field("monthly_income", "e.g. 1200").placeholder).toBe("e.g. 1200");
});

it("shows the answer, not the default, once the user enters one", () => {
  const input = field("national_unemployment_rate", "answer…", 0.04);
  expect(input.value).toBe("0.04");
});

it("leaves plain-default fields to show the default as their value", () => {
  render(
    <AnswerControl
      name="applicable_minimum_wage_hourly_rate"
      value={undefined}
      meta={meta}
      onChange={vi.fn()}
      placeholder="e.g. 7.25"
      plainDefaults
    />,
  );
  const input = screen.getByRole("spinbutton") as HTMLInputElement;
  expect(input.value).toBe("1");
  expect(input.placeholder).toBe("e.g. 7.25");
});

// The inspector's "Default" row sits directly above this field. Once the
// runtime catalog has replaced the compose census sample, the row must name
// the same default the placeholder does, or it reads "Default 0" over
// "default — 1".
it("names the runtime default in the inspector row, not the census sample", () => {
  expect(inspectorDefaultValue("applicable_minimum_wage_hourly_rate", 0, meta)).toBe(1);
  expect(inspectorDefaultValue("monthly_income", 1200, meta)).toBe(0);
});

it("falls back to the census sample when no default is known", () => {
  expect(inspectorDefaultValue("county_unemployment_rate", 0.05, meta)).toBe(0.05);
  expect(inspectorDefaultValue("county_unemployment_rate", undefined, { defaults: { county_unemployment_rate: null } })).toBeUndefined();
});

// A composed view seeds its registry from the law file's sample values.
// Until the runtime catalog supplies a default, or when it fails to load,
// the field must not call that sample the default.
it("names no default while the value is only a census sample", () => {
  const seeded = censusInputMeta([
    { name: "applicable_minimum_wage_hourly_rate", sample: 7.25 },
    { name: "national_unemployment_rate", sample: 0.04 },
    { name: "reporting_period", sample: 5 },
  ]);
  const placeholder = (current: typeof seeded, name: string) => {
    cleanup();
    render(<AnswerControl name={name} value={undefined} meta={current} onChange={vi.fn()} placeholder="answer…" />);
    return (screen.getByRole("spinbutton") as HTMLInputElement).placeholder;
  };
  expect(placeholder(seeded, "applicable_minimum_wage_hourly_rate")).toBe("answer…");

  const loaded = withRuntimeInputs(seeded, [
    { name: "applicable_minimum_wage_hourly_rate", dtype: "decimal", default: 1, entity: "Person" },
    { name: "reporting_period", dtype: "text", default: 5, entity: "Person" },
  ] as Parameters<typeof withRuntimeInputs>[1]);
  expect(placeholder(loaded, "applicable_minimum_wage_hourly_rate")).toBe("default — 1");
  // The catalog says nothing usable about these two, so they keep a sample.
  expect(placeholder(loaded, "national_unemployment_rate")).toBe("answer…");
  expect(placeholder(loaded, "reporting_period")).toBe("answer…");
  // The merge leaves the registry it was given untouched.
  expect(placeholder(seeded, "applicable_minimum_wage_hourly_rate")).toBe("answer…");
  expect(seeded.defaults.applicable_minimum_wage_hourly_rate).toBe(7.25);
});

// The registry is keyed by bare name and keeps the first node's sample, so
// a second node of that name must show its own until a default is known.
it("shows each node its own sample until a runtime default is known", () => {
  const seeded = censusInputMeta([{ name: "rate", sample: 7.25 }, { name: "rate", sample: 11 }]);
  expect(inspectorDefaultValue("rate", 11, seeded)).toBe(11);
  const loaded = withRuntimeInputs(seeded, [{ name: "rate", dtype: "decimal", default: 1, entity: "Person" }]);
  expect(inspectorDefaultValue("rate", 11, loaded)).toBe(1);
});

it("drops what an earlier catalog read supplied and a later one does not", () => {
  const seeded = censusInputMeta([{ name: "rate", sample: 7.25 }, { name: "kind", sample: 3 }]);
  const slot = { dtype: "decimal", default: 1, entity: "Person" };
  const first = withRuntimeInputs(seeded, [{ name: "rate", ...slot }, { name: "kind", ...slot, choices: [{ value: 1, label: "One" }] }]);
  expect(first.options).toEqual({ kind: [1] });
  const second = withRuntimeInputs(first, [{ name: "rate", ...slot, default: 2 }]);
  expect(second.defaults).toEqual({ rate: 2, kind: 3 });
  expect(second.sampled).toEqual({ kind: true });
  expect(second.options).toEqual({});
  expect(withRuntimeInputs(second, [])).toMatchObject({ defaults: { rate: 7.25, kind: 3 }, sampled: { rate: true, kind: true } });
});

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnswerControl, censusInputMeta, inspectorDefaultValue, withdrawMovedDefaults, withRuntimeInputs } from "./viewer-app";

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

// A second catalog read never moves a default. It withdraws each one it
// disagrees with, so no field names a value the server may not apply.
const slot = (name: string, value: unknown, dtype = "decimal") => ({ name, dtype, default: value, entity: "Person" }) as Parameters<typeof withRuntimeInputs>[1][number];

it("keeps the defaults a second catalog read agrees with", () => {
  const applied = [slot("rate", 1), slot("flag", "yes", "bool")];
  const loaded = withRuntimeInputs(censusInputMeta([{ name: "rate", sample: 7.25 }]), applied);
  // Settled values compare: "yes" and true run as the same answer.
  const checked = withdrawMovedDefaults(loaded, applied, [slot("rate", "1"), slot("flag", true, "bool")]);
  expect(checked).toBe(loaded);
  expect(inspectorDefaultValue("rate", 7.25, checked)).toBe(1);
});

it("withdraws a default whose value, type or presence a second read disagrees with", () => {
  const applied = [slot("rate", 1), slot("wage", 2), slot("gone", 3), slot("flag", false, "bool")];
  const loaded = withRuntimeInputs(censusInputMeta([]), applied);
  const checked = withdrawMovedDefaults(loaded, applied, [slot("rate", 2), slot("wage", 2), slot("flag", 0), slot("new", 4)]);
  expect(checked.unconfirmed).toEqual({ rate: true, gone: true, flag: true, new: true });
  // The registry itself stays as the applied read set it.
  expect(checked.defaults).toEqual(loaded.defaults);
  expect(checked.dtypes).toEqual(loaded.dtypes);
  expect(inspectorDefaultValue("rate", 7.25, checked)).toBe(7.25);
  expect(inspectorDefaultValue("wage", 7.25, checked)).toBe(2);
  render(<AnswerControl name="rate" value={undefined} meta={checked} onChange={vi.fn()} placeholder="answer…" />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).placeholder).toBe("answer…");
});

it("treats a read that lists no inputs as saying nothing", () => {
  const applied = [slot("rate", 1)];
  const loaded = withRuntimeInputs(censusInputMeta([]), applied);
  expect(withdrawMovedDefaults(loaded, applied, [])).toBe(loaded);
  expect(withdrawMovedDefaults(loaded, applied, undefined)).toBe(loaded);
});

// The registry's records are plain objects: an input named after an
// Object.prototype member must read only its own entries.
it("reads an input named after an Object.prototype member by its own entries", () => {
  const loaded = withRuntimeInputs(censusInputMeta([]), [slot("constructor", 1)]);
  expect(inspectorDefaultValue("constructor", 11, loaded)).toBe(1);
  expect(inspectorDefaultValue("toString", 5, censusInputMeta([]))).toBe(5);
  expect(inspectorDefaultValue("toString", 5, { defaults: {} })).toBe(5);
  const seeded = censusInputMeta([{ name: "constructor", sample: 2 }]);
  expect(Object.hasOwn(seeded.dtypes, "constructor")).toBe(true);
  expect(seeded.unconfirmed).toEqual({ constructor: true });
  expect(inspectorDefaultValue("constructor", 2, seeded)).toBe(2);
  render(<AnswerControl name="constructor" value={undefined} meta={loaded} onChange={vi.fn()} placeholder="answer…" />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).placeholder).toBe("default — 1");
  cleanup();
  render(<AnswerControl name="toString" value={undefined} meta={{ dtypes: { toString: "number" }, defaults: {}, options: {} }} onChange={vi.fn()} placeholder="answer…" />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).placeholder).toBe("answer…");
});

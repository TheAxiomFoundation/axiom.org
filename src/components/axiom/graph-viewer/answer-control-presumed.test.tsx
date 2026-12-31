import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnswerControl, censusInputMeta, inspectorInputValue, withdrawMovedDefaults, withRuntimeInputs } from "./viewer-app";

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
  defaultEntities: new Map([
    ["applicable_minimum_wage_hourly_rate", "Person"],
    ["national_unemployment_rate", "Person"],
    ["monthly_income", "Person"],
  ]),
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
  render(<AnswerControl entity="Person" name={name} value={value} meta={meta} onChange={vi.fn()} placeholder={placeholder} />);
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
      entity="Person"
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
  expect(inspectorInputValue("applicable_minimum_wage_hourly_rate", "Person", 0, meta)).toEqual({ label: "Default", value: 1 });
  expect(inspectorInputValue("monthly_income", "Person", 1200, meta)).toEqual({ label: "Default", value: 0 });
});

it("falls back to the census sample when no default is known", () => {
  expect(inspectorInputValue("county_unemployment_rate", "Person", 0.05, meta)).toEqual({ label: "Sample", value: 0.05 });
  expect(inspectorInputValue("county_unemployment_rate", "Person", undefined, { defaults: { county_unemployment_rate: null } })).toBeUndefined();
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
    render(<AnswerControl entity="Person" name={name} value={undefined} meta={current} onChange={vi.fn()} placeholder="answer…" />);
    return (screen.getByRole("spinbutton") as HTMLInputElement).placeholder;
  };
  expect(placeholder(seeded, "applicable_minimum_wage_hourly_rate")).toBe("answer…");

  const loaded = withRuntimeInputs(seeded, [
    { name: "applicable_minimum_wage_hourly_rate", dtype: "decimal", default: 3, entity: "Person" },
    { name: "reporting_period", dtype: "text", default: 5, entity: "Person" },
  ] as Parameters<typeof withRuntimeInputs>[1]);
  expect(placeholder(loaded, "applicable_minimum_wage_hourly_rate")).toBe("default — 3");
  // The catalog says nothing usable about these two, so they keep a sample.
  expect(placeholder(loaded, "national_unemployment_rate")).toBe("answer…");
  expect(placeholder(loaded, "reporting_period")).toBe("answer…");
  // The merge leaves the registry it was given untouched.
  expect(placeholder(seeded, "applicable_minimum_wage_hourly_rate")).toBe("answer…");
  expect(seeded.defaults.applicable_minimum_wage_hourly_rate).toBe(7.25);
});

const slot = (name: string, value: unknown, dtype = "decimal", entity = "Person") => ({ name, dtype, default: value, entity }) as Parameters<typeof withRuntimeInputs>[1][number];

const windowFlag = { ...slot("flag", false, "bool"), default_when_unmentioned: true } as const;
const first = { default_when_unmentioned_from: 2025 };
const last = { default_when_unmentioned_until: 2028 };

it.each([
  { year: 2024, shown: false },
  { year: 2025, shown: true },
  { year: 2028, shown: true },
  { year: 2029, shown: false },
])("includes both ends of the window for a blank Boolean in $year", ({ year, shown }) => {
  const meta = withRuntimeInputs(censusInputMeta([]), [{ ...windowFlag, ...first, ...last }], year);
  render(<AnswerControl name="flag" value={undefined} meta={meta} plainDefaults onChange={vi.fn()} />);
  expect(options()).toEqual([String(shown), String(!shown)]);
  expect(screen.getByRole("combobox")).toHaveDisplayValue(String(shown));
});

it("leaves either end open, including catalogs predating default_when_unmentioned_until", () => {
  const read = (year: number) => withRuntimeInputs(censusInputMeta([]), [
    { ...windowFlag, name: "from", ...first },
    { ...windowFlag, name: "until", ...last },
    { ...windowFlag, name: "always" },
  ], year).defaults;
  expect(read(2024)).toEqual({ from: false, until: true, always: true });
  expect(read(2025)).toEqual({ from: true, until: true, always: true });
  expect(read(2028)).toEqual({ from: true, until: true, always: true });
  expect(read(2029)).toEqual({ from: true, until: false, always: true });
});

it("keeps the ordinary number when the conditional default is zero", () => {
  const meta = withRuntimeInputs(censusInputMeta([]), [
    { ...slot("rate", 3), default_when_unmentioned: 0, ...first, ...last },
  ], 2026);
  render(<AnswerControl name="rate" value={undefined} meta={meta} plainDefaults onChange={vi.fn()} />);
  expect(screen.getByRole("spinbutton")).toHaveValue(3);
});

it("withdraws a Boolean when the catalogs disagree about its last year", () => {
  const applied = [{ ...windowFlag, ...first, ...last }];
  const other = { ...windowFlag, ...first, default_when_unmentioned_until: 2027 };
  const loaded = withRuntimeInputs(censusInputMeta([]), applied, 2028);
  expect(withdrawMovedDefaults(loaded, applied, [other]).unconfirmed).toEqual({ flag: true });
  expect(withRuntimeInputs(censusInputMeta([]), [...applied, other], 2028).defaultEntities?.get("flag")).toBeNull();
});

it("names no default for a number the runtime starts at 1, and asks for it", () => {
  const read = (...slots: Parameters<typeof withRuntimeInputs>[1]) => withRuntimeInputs(censusInputMeta([{ name: "rate", sample: 7.25 }]), slots);
  const hint = "Enter a number";
  const loaded = read(slot("rate", 1), slot("child_count", 1, "integer", "TaxUnit"), slot("ready", true, "bool"), slot("wage", 0));
  expect(loaded.placeholders).toEqual({ rate: hint, child_count: hint });
  expect(inspectorInputValue("rate", "Person", 7.25, loaded)).toEqual({ label: "Sample", value: 7.25 });
  render(<AnswerControl entity="Person" name="rate" value={undefined} meta={loaded} onChange={vi.fn()} placeholder="answer…" plainDefaults />);
  expect(screen.getByRole("spinbutton")).toHaveValue(null);
  expect(screen.getByRole("spinbutton")).toHaveAttribute("placeholder", "needed");
  // One place that starts at 1 is enough, whatever the other says.
  expect(read(slot("rate", 1), slot("rate", 0, "decimal", "TaxUnit")).placeholders).toEqual({ rate: hint });
  // A choice names what it starts at, and a number with no default is asked for by the runtime.
  expect(read({ ...slot("rate", 1, "integer"), choices: [{ value: 1, label: "One" }] }).placeholders).toEqual({});
  expect(read({ ...slot("rate", 1), required: true }).placeholders).toEqual({});
});

// The registry is keyed by bare name and keeps the first node's sample, so
// a second node of that name must show its own until a default is known.
it("shows each node its own sample until a runtime default is known", () => {
  const seeded = censusInputMeta([{ name: "rate", sample: 7.25 }, { name: "rate", sample: 11 }]);
  expect(inspectorInputValue("rate", "Person", 11, seeded)).toEqual({ label: "Sample", value: 11 });
  const loaded = withRuntimeInputs(seeded, [{ name: "rate", dtype: "decimal", default: 3, entity: "Person" }]);
  expect(inspectorInputValue("rate", "Person", 11, loaded)).toEqual({ label: "Default", value: 3 });
});

// A second catalog read preserves the applied default. It withdraws the
// hint from a blank non-plain number field when the reads disagree.
it("keeps the defaults a second catalog read agrees with", () => {
  const applied = [slot("rate", 3), slot("flag", "yes", "bool")];
  const loaded = withRuntimeInputs(censusInputMeta([{ name: "rate", sample: 7.25 }]), applied);
  // Settled values compare: "yes" and true run as the same answer.
  const checked = withdrawMovedDefaults(loaded, applied, [slot("rate", "3"), slot("flag", true, "bool")]);
  expect(checked).toBe(loaded);
  expect(inspectorInputValue("rate", "Person", 7.25, checked)).toEqual({ label: "Default", value: 3 });
});

it("withdraws a default whose value, type or presence a second read disagrees with", () => {
  const applied = [slot("rate", 3), slot("wage", 2), slot("gone", 3), slot("flag", false, "bool")];
  const loaded = withRuntimeInputs(censusInputMeta([]), applied);
  const checked = withdrawMovedDefaults(loaded, applied, [slot("rate", 2), slot("wage", 2), slot("flag", 0), slot("new", 4)]);
  expect(checked.unconfirmed).toEqual({ rate: true, gone: true, flag: true, new: true });
  // The registry itself stays as the applied read set it.
  expect(checked.defaults).toEqual(loaded.defaults);
  expect(checked.dtypes).toEqual(loaded.dtypes);
  expect(inspectorInputValue("rate", "Person", 7.25, checked)).toEqual({ label: "Sample", value: 7.25 });
  expect(inspectorInputValue("wage", "Person", 7.25, checked)).toEqual({ label: "Default", value: 2 });
  render(<AnswerControl entity="Person" name="rate" value={undefined} meta={checked} onChange={vi.fn()} placeholder="answer…" />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).placeholder).toBe("answer…");
});

it("withdraws defaults after a successful empty read and keeps them when no answer arrives", () => {
  const applied = [slot("rate", 3)];
  const seeded = censusInputMeta([{ name: "rate", sample: 7.25 }]);
  const loaded = withRuntimeInputs(seeded, applied);
  expect(withdrawMovedDefaults(loaded, applied, undefined)).toBe(loaded);
  const checked = withdrawMovedDefaults(loaded, applied, []);
  expect(checked.unconfirmed).toEqual({ rate: true });
  expect(checked.defaults).toBe(loaded.defaults);
  expect(inspectorInputValue("rate", "Person", 7.25, checked)).toEqual({ label: "Sample", value: 7.25 });
  // An empty first read changes no entry; it only records that it came.
  expect(withRuntimeInputs(seeded, [])).toMatchObject({ ...seeded, defaultEntities: new Map() });
});

it("withdraws Person rate when its numeric default changes behind unchanged TaxUnit text", () => {
  const companion = slot("rate", "x", "text", "TaxUnit");
  const applied = [slot("rate", 3), companion];
  const loaded = withRuntimeInputs(censusInputMeta([]), applied);
  const control = (meta: typeof loaded) => <AnswerControl entity="Person" name="rate" value={undefined} meta={meta} onChange={vi.fn()} placeholder="answer…" />;
  const view = render(control(loaded));
  expect(screen.getByRole("spinbutton")).toHaveAttribute("placeholder", "default — 3");

  const checked = withdrawMovedDefaults(loaded, applied, [slot("rate", 2), companion]);
  view.rerender(control(checked));
  expect(screen.getByRole("spinbutton")).toHaveAttribute("placeholder", "answer…");
  expect(checked.defaults.rate).toBe(3);
});

it.each([
  { change: "moves a slot to another entity", applied: [slot("rate", 3)], checked: [slot("rate", 3, "decimal", "TaxUnit")] },
  { change: "loses a same-name slot", applied: [slot("rate", "x", "text", "TaxUnit"), slot("rate", 3)], checked: [slot("rate", 3)] },
  {
    change: "changes a shared slot's number type",
    applied: [slot("rate", 3), slot("rate", "x", "text", "TaxUnit")],
    checked: [slot("rate", 3, "integer"), slot("rate", "x", "text", "TaxUnit")],
  },
])("withdraws a registry name when the catalog $change", ({ applied, checked }) => {
  const loaded = withRuntimeInputs(censusInputMeta([]), applied);
  expect(withdrawMovedDefaults(loaded, applied, checked).unconfirmed).toEqual({ rate: true });
});

// The registry's records are plain objects: an input named after an
// Object.prototype member must read only its own entries.
it("reads an input named after an Object.prototype member by its own entries", () => {
  const loaded = withRuntimeInputs(censusInputMeta([]), [slot("constructor", 3)]);
  expect(inspectorInputValue("constructor", "Person", 11, loaded)).toEqual({ label: "Default", value: 3 });
  expect(inspectorInputValue("toString", "Person", 5, censusInputMeta([]))).toEqual({ label: "Sample", value: 5 });
  expect(inspectorInputValue("toString", "Person", 5, { defaults: {} })).toEqual({ label: "Sample", value: 5 });
  const seeded = censusInputMeta([{ name: "constructor", sample: 2 }]);
  expect(Object.hasOwn(seeded.dtypes, "constructor")).toBe(true);
  expect(seeded.unconfirmed).toEqual({ constructor: true });
  expect(inspectorInputValue("constructor", "Person", 2, seeded)).toEqual({ label: "Sample", value: 2 });
  render(<AnswerControl entity="Person" name="constructor" value={undefined} meta={loaded} onChange={vi.fn()} placeholder="answer…" />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).placeholder).toBe("default — 3");
  cleanup();
  render(<AnswerControl entity="Person" name="toString" value={undefined} meta={{ dtypes: { toString: "number" }, defaults: {}, options: {} }} onChange={vi.fn()} placeholder="answer…" />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).placeholder).toBe("answer…");
});

// The same rule for selects and plain (Run tab) fields as for the number
// field's placeholder: only a confirmed default may stand for "unanswered".
const options = () => within(screen.getByRole("combobox")).getAllByRole("option").map((option) => option.textContent);
const choice = (value: number, choices = [{ value: 1, label: "One" }, { value: 2, label: "Two" }]) => ({ ...slot("size", value, "integer"), choices });

it.each([true, false])("offers every answer, none as the default, while a select's default is unconfirmed (plain: %s)", (plainDefaults) => {
  const onChange = vi.fn();
  const applied = [slot("flag", true, "bool"), choice(1)];
  const loaded = withRuntimeInputs(censusInputMeta([]), applied);
  const moved = withdrawMovedDefaults(loaded, applied, [slot("flag", false, "bool"), choice(2)]);
  const control = (name: string, current: typeof loaded, value?: number | boolean) => {
    cleanup();
    render(<AnswerControl entity="Person" name={name} value={value} meta={current} onChange={onChange} plainDefaults={plainDefaults} />);
    return screen.getByRole("combobox") as HTMLSelectElement;
  };
  for (const [name, current, labels, answer] of [
    ["flag", censusInputMeta([{ name: "flag", sample: true }]), ["—", "false", "true"], true],
    ["flag", moved, ["—", "false", "true"], true],
    ["size", moved, ["—", "One", "Two"], 1],
  ] as const) {
    const select = control(name, current);
    expect(options()).toEqual(labels);
    expect(select.value).toBe("");
    // The withdrawn value is an answer like any other: it is sent, and shown as given.
    fireEvent.change(select, { target: { value: String(answer) } });
    expect(onChange).toHaveBeenLastCalledWith(answer);
    expect(control(name, current, answer).value).toBe(String(answer));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  }
  // A confirmed default is named as before, once.
  control("flag", loaded);
  expect(options()).toEqual([plainDefaults ? "true" : "default — true", "false"]);
  control("size", loaded);
  expect(options()).toEqual([plainDefaults ? "One" : "default — One", "Two"]);
});

it("leaves a plain number field blank while its value is only a sample", () => {
  render(<AnswerControl entity="Person" name="rate" value={undefined} meta={censusInputMeta([{ name: "rate", sample: 7.25 }])} onChange={vi.fn()} plainDefaults />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("");
});

it.each([
  ["bool", undefined, "false", false],
  ["integer", [0, 1], "0", 0],
])("starts a %s input without a default blank, and takes its zero or false as an answer", (dtype, options, pick, answer) => {
  const onChange = vi.fn();
  render(<AnswerControl name="slot" value={undefined} plainDefaults onChange={onChange} meta={{
    dtypes: { slot: dtype }, defaults: { slot: undefined }, unconfirmed: { slot: true }, ...(options ? { options: { slot: options } } : {}),
  }} />);
  const select = screen.getByRole("combobox");
  expect(select).toHaveDisplayValue("—");
  fireEvent.change(select, { target: { value: pick } });
  expect(onChange).toHaveBeenCalledWith(answer);
});

it.each([
  [1, false, "true"],
  [0.5, false, "true"],
  [0, false, "default — false"],
  [0, true, "false"],
  [1, true, "default — true"],
  [1, undefined, "true"],
  [0, undefined, "false"],
])("shows the number %s on a yes/no input (default: %s) as the answer the runtime reads it as", (value, fallback, shown) => {
  render(<AnswerControl name="flag" value={value} meta={withRuntimeInputs(censusInputMeta([]), [slot("flag", fallback, "bool")])} onChange={vi.fn()} />);
  expect(screen.getByRole("combobox")).toHaveDisplayValue(shown);
});

it.each([{ required: true }, { no_default: true }])("believes the catalog's mark %o over a default sent beside it, as for a package", (mark) => {
  const meta = withRuntimeInputs(censusInputMeta([]), [{ ...slot("flag", true, "bool"), ...mark }]);
  expect([meta.defaults.flag, meta.unconfirmed]).toEqual([undefined, { flag: true }]);
});

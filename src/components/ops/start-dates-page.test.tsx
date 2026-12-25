import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { knownDifferences, type KnownDifferences } from "@/lib/axiom/known-differences";
import { ARIZONA_ROLES, START_DATES_HREF, startDates } from "@/lib/axiom/start-dates";
import { KnownDifferencesPage } from "./known-differences-page";
import { StartDatesPage } from "./start-dates-page";

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe("start dates data", () => {
  it("counts every file once", () => {
    const { modules, placeholder, classes } = startDates;
    expect(sum(classes.map((row) => row.modules))).toBe(modules.refused);
    expect(modules.checked + modules.notCheckable).toBe(modules.all);
    expect(modules.refused).toBeLessThan(modules.checked);
    const checkedPlaceholder = classes.find((row) => row.id === "placeholder")!.modules;
    expect(checkedPlaceholder + placeholder.notCheckable).toBe(placeholder.all);
    for (const row of classes) expect(row.readByProgram).toBeLessThanOrEqual(row.modules);
  });

  it("gives each Arizona row a known role, and lists every Arizona file on the list", () => {
    const { arizona } = startDates;
    expect(arizona.rows.filter((row) => row.role === "arizona")).toHaveLength(arizona.refusedOutputs);
    expect(arizona.refusedOutputs).toBeLessThanOrEqual(arizona.outputs);
    for (const row of arizona.rows) expect(Object.keys(ARIZONA_ROLES)).toContain(row.role);
    for (const row of arizona.test.rows) expect(row.answers).toBeLessThanOrEqual(arizona.test.households);
  });

  it("holds no file path", () => {
    expect(JSON.stringify(startDates)).not.toMatch(/\/Users\/|\.yaml|\.jsonl/);
  });
});

describe("StartDatesPage", () => {
  it("says that a date without support is not the same as a wrong date", () => {
    render(<StartDatesPage list={startDates} />);
    const warning = screen.getByRole("region", { name: "Before you use an older month" });
    expect(warning).toHaveTextContent("2,697 of 4,716 rule files that we could check");
    expect(warning).toHaveTextContent("This does not mean that the date is wrong.");
  });

  it("shows the effect and the count of each class", () => {
    const { container } = render(<StartDatesPage list={startDates} />);
    expect(container.querySelector("#placeholder")).toHaveTextContent("1,291");
    expect(container.querySelector("#capture")).toHaveTextContent("Earlier months can have no answer.");
    expect(container.querySelector("#not-stated")).toHaveTextContent("Not known, and the date can be right.");
  });

  it("says what the supported dates would do to the Arizona answers", () => {
    render(<StartDatesPage list={startDates} />);
    const arizona = screen.getByRole("region", { name: "Arizona SNAP" });
    expect(arizona).toHaveTextContent("The result uses 7 Arizona rule files. 6 of them are on this list.");
    expect(arizona).toHaveTextContent("Today all 21 test households have an answer in each month from October 2025.");
    expect(screen.getByRole("row", { name: /October 2025 to February 2026 4 of 21/ })).toBeInTheDocument();
    const medical = screen.getByRole("row", { name: /^Medical deduction/ });
    expect(medical).toHaveTextContent("Arizona rule file that the result uses");
    expect(medical).toHaveTextContent("October 1, 2016None");
    expect(screen.getByRole("row", { name: /^Benefit amount/ })).toHaveTextContent("Not used by the result");
  });

  it("is linked from the Arizona list", () => {
    render(<KnownDifferencesPage list={knownDifferences("us-az/snap") as KnownDifferences} />);
    const link = screen.getByRole("link", { name: "Rules whose source does not state their start date" });
    expect(link).toHaveAttribute("href", `${START_DATES_HREF}#arizona`);
  });
});

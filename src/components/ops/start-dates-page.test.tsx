import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { knownDifferences, type KnownDifferences } from "@/lib/axiom/known-differences";
import { START_DATES_HREF, startDates } from "@/lib/axiom/start-dates";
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

  it("lists each refused output module of Arizona SNAP", () => {
    const { arizona } = startDates;
    expect(arizona.rows.filter((row) => row.role === "output")).toHaveLength(arizona.refusedOutputs);
    expect(arizona.refusedOutputs).toBeLessThanOrEqual(arizona.outputs);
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
    expect(container.querySelector("#capture")).toHaveTextContent("There is no answer for earlier months.");
    expect(container.querySelector("#not-stated")).toHaveTextContent("Not known. The date can be right.");
    expect(screen.getByRole("region", { name: "Arizona SNAP" })).toHaveTextContent("6 of the 7 output modules");
  });

  it("is linked from the Arizona list", () => {
    render(<KnownDifferencesPage list={knownDifferences("us-az/snap") as KnownDifferences} />);
    const link = screen.getByRole("link", { name: "Rules whose source does not state their start date" });
    expect(link).toHaveAttribute("href", `${START_DATES_HREF}#arizona`);
  });
});

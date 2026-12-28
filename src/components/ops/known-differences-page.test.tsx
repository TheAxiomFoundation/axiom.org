import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import OpsKnownDifferencesPage, { generateMetadata, generateStaticParams } from "@/app/ops/known-differences/[...id]/page";
import { knownDifferences, knownDifferencesHref, type KnownDifferences } from "@/lib/axiom/known-differences";
import { KnownDifferencesPage } from "./known-differences-page";

const list = knownDifferences("us-az/snap") as KnownDifferences;
const params = (id: string) => ({ params: Promise.resolve({ id: id.split("/") }) });

describe("known differences data", () => {
  it("finds a list by its bundle id only", () => {
    expect(knownDifferencesHref("us-az/snap")).toBe("/ops/known-differences/us-az/snap");
    expect(knownDifferencesHref("us-tx/snap")).toBeNull();
  });

  it("numbers every row in order and says what to enter, or that nothing can be entered", () => {
    expect(list.rules.map((row) => row.n)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(list.situations.map((row) => row.n)).toEqual(Array.from({ length: 46 }, (_, i) => i + 1));
    for (const row of [...list.rules, ...list.situations]) {
      expect(row.entry.length > 0).toBe(row.hasEntry);
      expect(row.examples.length).toBeGreaterThan(0);
      for (const example of row.examples) expect(example.program).not.toBe(example.correct);
    }
    expect(list.rules.filter((row) => !row.hasEntry).map((row) => row.n)).toEqual([3, 7]);
    expect(list.situations.filter((row) => !row.hasEntry).map((row) => row.n)).toEqual([9, 11, 46]);
  });
});

describe("KnownDifferencesPage", () => {
  it("puts the warning before the tables", () => {
    render(<KnownDifferencesPage list={list} />);
    const warning = screen.getByRole("region", { name: "Before you use the program" });
    expect(warning).toHaveTextContent(/^Since December 27, 2026, the API’s current Arizona program gives no SNAP eligibility or benefit amount,/);
    expect(warning).toHaveTextContent("Do not use the program for October 2026 or later.");
    expect(warning).toHaveTextContent("Program $298");
    expect(warning).toHaveTextContent("Correct $306");
    expect(warning).toHaveTextContent("The program has only the amount of $145. From October 2026 it is $160 when the proved costs are $35.01 to $195 a month");
    expect(warning).toHaveTextContent("do not rely on its result, unless the row says which entry to use.");
    expect(warning.compareDocumentPosition(screen.getAllByRole("table")[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows a rule's amounts, entry and fix, and says when no entry is correct", () => {
    const { container } = render(<KnownDifferencesPage list={list} />);
    const wage = container.querySelector<HTMLElement>("#rule-2")!;
    expect(wage).toHaveTextContent("Program $0");
    expect(wage).toHaveTextContent("Correct $197");
    expect(wage).toHaveTextContent("Enter $7.25 as the minimum wage.");
    expect(wage).toHaveTextContent("Mid-January 2027 at the earliest");
    expect(wage).not.toHaveTextContent("No correct entry");
    const large = container.querySelector<HTMLElement>("#rule-7")!;
    expect(large).toHaveTextContent("No correct entry. Do not rely on the program’s result.");
    expect(large).toHaveTextContent("No fix date yet");
  });

  it("marks the amounts that the rounding of cents can lower by $1", () => {
    const marked = list.situations.filter((row) => row.examples.some((e) => e.note?.includes("can be $1 lower")));
    expect(marked.map((row) => row.n)).toEqual([3, 10, 11, 14, 15, 20, 21, 22, 23, 24, 25]);
    expect(list.rules.filter((row) => row.examples.some((e) => e.note?.includes("can be $1 lower"))).map((row) => row.n)).toEqual([15]);
  });

  it("counts the rows an entry can correct", () => {
    render(<KnownDifferencesPage list={list} />);
    const rules = screen.getByRole("region", { name: "Rules that give a wrong result" });
    expect(rules).toHaveTextContent("16 rules. For 14 of them, an entry gives the correct result under the conditions stated.");
    const situations = screen.getByRole("region", { name: "Situations with no rule or no question yet" });
    expect(situations).toHaveTextContent("46 situations. For 43 of them");
    expect(within(situations).getAllByRole("row")).toHaveLength(47);
  });
});

describe("/ops/known-differences/[...id]", () => {
  it("is built for every list", () => {
    expect(generateStaticParams()).toEqual([{ id: ["us-az", "snap"] }]);
  });

  it("renders the program's list and keeps it out of search", async () => {
    render(await OpsKnownDifferencesPage(params("us-az/snap")));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Arizona SNAP: where our program and the law differ");
    expect((await generateMetadata(params("us-az/snap"))).robots).toEqual({ index: false, follow: false });
  });

  it("is not found for a program without a list", async () => {
    await expect(OpsKnownDifferencesPage(params("us-co/snap"))).rejects.toThrow();
    expect((await generateMetadata(params("us-co/snap"))).alternates).toBeUndefined();
  });
});

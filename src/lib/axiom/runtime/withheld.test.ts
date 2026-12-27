import { describe, expect, it } from "vitest";
import { contradictsItself, withheldBy } from "./withheld";

const list = [{ outputs: ["na_benefit", "benefit_amount"], reason: "Waits for a table." }];
const partial = { status: "partial", withheld: list };

describe("withheldBy", () => {
  it("gives the list of a partial package as it came, and none for another", () => {
    expect(withheldBy(partial)).toBe(list);
    expect(withheldBy({ status: "partial" })).toEqual([]);
    expect(withheldBy({ status: "ready", withheld: list })).toEqual([]);
    expect(withheldBy(null)).toEqual([]);
  });
});

describe("contradictsItself", () => {
  it.each<[string, Parameters<typeof contradictsItself>[0], Parameters<typeof contradictsItself>[1], boolean]>([
    ["a ready package with a number", { status: "ready" }, { outputs: { benefit_amount: 413 } }, false],
    ["today's package, without a status", {}, { outputs: { benefit_amount: 413 }, trace: [] }, false],
    ["a partial package that keeps to its list", partial, { outputs: { gross_income: 900 }, trace: [{ variable: "gross_income", value: 900 }] }, false],
    ["a partial package without a list", { status: "partial" }, { outputs: { gross_income: 900 } }, true],
    ["a partial package with an empty list", { status: "partial", withheld: [] }, { outputs: { gross_income: 900 } }, true],
    ["a number under a listed name", partial, { outputs: { benefit_amount: 413 } }, true],
    ["a zero under a listed name", partial, { outputs: { na_benefit: 0 } }, true],
    ["a listed name in the trace", partial, { outputs: {}, trace: [{ variable: "na_benefit", value: 413 }] }, true],
    ["a listed name without a value", partial, { outputs: { benefit_amount: null }, trace: [{ variable: "na_benefit" }] }, false],
    ["a number that the answer itself refuses", null, { outputs: { benefit_amount: 413 }, withheld: list }, true],
    ["an answer that leaves out what it refuses", null, { outputs: { gross_income: 900 }, withheld: list }, false],
    ["another file's rule of the same name", null, { outputs: { "us:b#limit": 71 }, withheld: [{ outputs: ["us:a#limit"], reason: "Open." }] }, false],
  ])("reads %s", (_, pkg, answer, contradictory) => {
    expect(contradictsItself(pkg, answer)).toBe(contradictory);
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";
import { joinWithheld, reasonsFor, refusalReasons, settleRun, splitWithheld, withheldBy } from "./withheld";

const benefit = { outputs: ["snap_benefit_amount"], reason: "made-up reason one." };
const income = { outputs: ["snap_net_income"], reason: "made-up reason two" };
const output_aliases = { snap_benefit_amount: "na_regular_month_allotment", snap_net_income: "na_net_income" };
const partial = { status: "partial", withheld: [benefit, income], output_aliases };

describe("settleRun", () => {
  const answer = {
    outputs: { snap_benefit_amount: 0, "us-az:made/up#na_net_income": 5, snap_gross_income: 870, deduction: 0 },
    trace: [
      { variable: "na_regular_month_allotment", value: 0 },
      { variable: "snap_gross_income", value: 870, dependencies: [{ variable: "na_net_income", value: 5 }, { variable: "wages", value: 870 }] },
    ],
    provenance: { certificates: [
      { variable: "snap_benefit_amount", legal_id: "us-az:made/up#na_regular_month_allotment" },
      { variable: "snap_gross_income", legal_id: "us:made/up#snap_gross_income" },
    ] },
  };

  it("leaves a result with a reason no value, step, mention or certificate, by any of its names", () => {
    expect(settleRun(answer, partial)).toEqual({
      // A 0 that nothing withholds is an answer.
      outputs: { snap_gross_income: 870, deduction: 0 },
      trace: [{ variable: "snap_gross_income", value: 870, dependencies: [{ variable: "wages", value: 870 }] }],
      provenance: { certificates: [{ variable: "snap_gross_income", legal_id: "us:made/up#snap_gross_income" }] },
      withheld: [
        { outputs: ["snap_benefit_amount", "na_regular_month_allotment"], reason: "made-up reason one" },
        { outputs: ["snap_net_income", "na_net_income"], reason: "made-up reason two" },
      ],
    });
  });

  it("counts a reason that comes with the answer, whatever the package says, and keeps every one", () => {
    const own = { outputs: ["us-az:made/up#snap_net_income"], reason: "a question to answer" };
    const settled = settleRun({ ...answer, withheld: [own] }, partial);
    expect(reasonsFor(settled.withheld, "na_net_income")).toEqual(["made-up reason two", "a question to answer"]);
    expect(settleRun({ ...answer, withheld: [own] }, null).outputs).toEqual({
      // Without the package's names, the answer's one is all there is to go by.
      snap_benefit_amount: 0, "us-az:made/up#na_net_income": 5, snap_gross_income: 870, deduction: 0,
    });
  });

  it("knows a step by its one source", () => {
    const outputs = { benefit: 0 };
    const step = { variable: "benefit", value: 0, sources: ["us:made/up#allotment"] };
    const withheld = [{ outputs: ["allotment"], reason: "x" }];
    expect(settleRun({ outputs, trace: [step], withheld }, null)).toMatchObject({ outputs: {}, trace: [] });
    expect(settleRun({ outputs, trace: [{ ...step, sources: ["us:made/up#allotment", "us:made/up#rate"] }], withheld }, null)).toMatchObject({ outputs });
  });

  it("returns an answer with nothing withheld as it is, and a settled one unchanged", () => {
    expect(settleRun(answer, { ...partial, status: "ready" })).toBe(answer);
    expect(settleRun(answer, null)).toBe(answer);
    const settled = settleRun(answer, partial);
    expect(settleRun(settled, partial)).toEqual(settled);
  });
});

it("goes by a package's list only while its status says that it withholds", () => {
  expect(withheldBy(partial)).toEqual([benefit, income]);
  expect(withheldBy({ ...partial, status: "ready" })).toEqual([]);
  expect(withheldBy({ withheld: [benefit] })).toEqual([]);
  expect(withheldBy(null)).toEqual([]);
  for (const withheld of [undefined, []]) {
    expect(withheldBy({ status: "partial", withheld })).toEqual([{ outputs: [], reason: "this program gives no answer for some of its results" }]);
  }
});

it("splits requested outputs by name or legal id, with every reason", () => {
  const both = { status: "partial", withheld: [benefit, income, { outputs: ["snap_net_income", "other"], reason: "made-up reason three" }] };
  expect(splitWithheld(both, ["gross", "us:made/up#snap_net_income"])).toEqual({
    answered: ["gross"],
    withheld: [{ outputs: ["snap_net_income"], reason: "made-up reason two" }, { outputs: ["snap_net_income"], reason: "made-up reason three" }],
  });
  expect(splitWithheld({ ...both, status: "ready" }, ["snap_net_income"])).toEqual({ answered: ["snap_net_income"], withheld: [] });
});

it("joins lists by reason, each name once", () => {
  expect(joinWithheld([{ outputs: ["us:made/up#a", "b"], reason: "one" }], undefined, [{ outputs: ["a", "c"], reason: "one." }, { outputs: ["a"], reason: "two" }]))
    .toEqual([{ outputs: ["a", "b", "c"], reason: "one" }, { outputs: ["a"], reason: "two" }]);
});

describe("refusalReasons", () => {
  it("reads the outputs and the reason of each sentence", () => {
    expect(refusalReasons(
      "Outputs snap_benefit_amount, us:made/up#snap_eligible are not served by package us-az/snap: amounts are withheld: made-up reason. " +
      "Output na_net_income is not served by package us-az/snap: the size counts as one. Four can be wrong.", [],
    )).toEqual([
      { outputs: ["snap_benefit_amount", "snap_eligible"], reason: "amounts are withheld: made-up reason" },
      { outputs: ["na_net_income"], reason: "the size counts as one. Four can be wrong" },
    ]);
  });
  it.each([
    ["Other words.", ["us:made/up#rent"], [{ outputs: ["rent"], reason: "Other words" }]],
    ["Other words.", ["rent", "wages"], [{ outputs: [], reason: "Other words" }]],
    [null, [], [{ outputs: [], reason: "this program gives no answer for some of its results" }]],
  ])("goes by what was asked where the message names nothing: %j, %j", (message, asked, reasons) => {
    expect(refusalReasons(message, asked)).toEqual(reasons);
  });
});

import { describe, it, expect } from "vitest";
import {
  composeRootOutput,
  leadRuleFor,
  tiedRootOutputs,
  filterStandaloneRules,
  focusedComposeRule,
} from "./compose-filter";
import type { ProgramGraph, RuleNode } from "./types";

function rule(overrides: Partial<RuleNode>): RuleNode {
  return {
    legalId: "us:statutes/1#rule",
    name: "rule",
    fileLegalId: "us:statutes/1",
    kind: "derived",
    entity: null,
    dtype: null,
    period: null,
    unit: null,
    source: null,
    ruleDeps: [],
    inputDeps: [],
    relationDeps: [],
    ...overrides,
  };
}

function graph(rules: RuleNode[], outputs?: string[]): ProgramGraph {
  return {
    rules,
    inputs: [],
    relations: [],
    ownOutputs: outputs ?? rules.map((r) => r.legalId),
    terminalOutputs: outputs ?? rules.map((r) => r.legalId),
  };
}

describe("filterStandaloneRules", () => {
  const fosterCare = rule({
    legalId: "f#foster_care",
    name: "foster_care",
  });
  const netIncome = rule({
    legalId: "f#net_income",
    name: "net_income",
    ruleDeps: ["f#gross_income"],
  });
  const grossIncome = rule({
    legalId: "f#gross_income",
    name: "gross_income",
    inputDeps: ["f#input.wages"],
  });

  it("hides zero-dep zero-dependent rules and reports the count", () => {
    const { graph: filtered, hiddenCount } = filterStandaloneRules(
      graph([fosterCare, netIncome, grossIncome]),
    );
    expect(hiddenCount).toBe(1);
    expect(filtered.rules.map((r) => r.legalId)).toEqual([
      "f#net_income",
      "f#gross_income",
    ]);
    // Outputs lists shed the hidden ids too.
    expect(filtered.ownOutputs).not.toContain("f#foster_care");
  });

  it("keeps referenced no-dep rules (parameters someone consumes)", () => {
    const parameter = rule({
      legalId: "f#max_allotment",
      name: "max_allotment",
      kind: "parameter",
    });
    const consumer = rule({
      legalId: "f#allotment",
      name: "allotment",
      ruleDeps: ["f#max_allotment"],
    });
    const { graph: filtered, hiddenCount } = filterStandaloneRules(
      graph([parameter, consumer, fosterCare]),
    );
    expect(hiddenCount).toBe(1);
    expect(filtered.rules.map((r) => r.legalId)).toContain(
      "f#max_allotment",
    );
  });

  it("keeps input-fed rules even with no rule deps", () => {
    const { hiddenCount } = filterStandaloneRules(
      graph([grossIncome, fosterCare]),
    );
    expect(hiddenCount).toBe(1);
  });

  it("keeps relation-fed rules", () => {
    const relationFed = rule({
      legalId: "f#member_count",
      name: "member_count",
      relationDeps: ["f#relation.members"],
    });
    const { graph: filtered } = filterStandaloneRules(
      graph([relationFed, fosterCare, netIncome, grossIncome]),
    );
    expect(filtered.rules.map((r) => r.legalId)).toContain(
      "f#member_count",
    );
  });

  it("filters nothing when EVERY rule is standalone — a glossary page must still render", () => {
    const glossary = graph([
      fosterCare,
      rule({ legalId: "f#household", name: "household" }),
    ]);
    const { graph: filtered, hiddenCount } =
      filterStandaloneRules(glossary);
    expect(hiddenCount).toBe(0);
    expect(filtered).toBe(glossary);
  });

  it("keeps the rule a #rule focus names, however standalone", () => {
    // A literal credit nothing feeds or consumes, beside a helper that
    // reads an input: the focus is the view's subject, not wallpaper.
    const credit = rule({ legalId: "f#credit", name: "credit", formula: "4321" });
    const { graph: filtered, hiddenCount } = filterStandaloneRules(
      graph([credit, grossIncome], ["f#credit"]),
      "f#credit",
    );
    expect(hiddenCount).toBe(0);
    expect(filtered.rules.map((r) => r.legalId)).toEqual(["f#credit", "f#gross_income"]);
    expect(filtered.ownOutputs).toEqual(["f#credit"]);
    // Without the focus, the same rule is hidden with its outputs entry.
    const unfocused = filterStandaloneRules(graph([credit, grossIncome], ["f#credit"]));
    expect(unfocused.hiddenCount).toBe(1);
    expect(unfocused.graph.ownOutputs).toEqual([]);
  });

  it("filters nothing in a glossary whose focus is one of its definitions", () => {
    const glossary = graph([
      fosterCare,
      rule({ legalId: "f#household", name: "household" }),
      rule({ legalId: "f#dependent", name: "dependent" }),
    ]);
    const { graph: filtered, hiddenCount } = filterStandaloneRules(glossary, "f#household");
    expect(hiddenCount).toBe(0);
    expect(filtered).toBe(glossary);
  });

  it("is a no-op on graphs with no standalone rules", () => {
    const clean = graph([netIncome, grossIncome]);
    const { graph: filtered, hiddenCount } = filterStandaloneRules(clean);
    expect(hiddenCount).toBe(0);
    expect(filtered).toBe(clean);
  });
});

describe("composeRootOutput (root-first selection)", () => {
  const leafA = rule({ legalId: "f#rate", name: "rate" });
  const leafB = rule({ legalId: "f#floor", name: "floor" });
  const mid = rule({
    legalId: "f#creditable",
    name: "creditable",
    ruleDeps: ["f#rate"],
  });
  const root = rule({
    legalId: "f#cdcc",
    name: "cdcc",
    ruleDeps: ["f#creditable", "f#floor"],
  });

  it("picks the terminal root with the largest closure — never array order", () => {
    // Composed graphs list EVERY rule as an output, leaves first —
    // the root must still win.
    const g = graph([leafA, leafB, mid, root]);
    expect(composeRootOutput(g)).toBe("f#cdcc");
  });

  it("falls back to ownOutputs, then to the rule list", () => {
    const g = graph([leafA, mid, root]);
    g.terminalOutputs = [];
    expect(composeRootOutput(g)).toBe("f#cdcc");
    g.ownOutputs = [];
    expect(composeRootOutput(g)).toBe("f#cdcc");
  });

  it("breaks closure-size ties by declaration order", () => {
    expect(composeRootOutput(graph([leafA, leafB]))).toBe("f#rate");
    expect(composeRootOutput(graph([leafB, leafA]))).toBe("f#floor");
  });

  it("opens parallel filing-status rules on the first one declared", () => {
    // NYC § 11-1701 declares one tax per filing status, each with the
    // same closure shape. The header names the first; the canvas must
    // draw it too, not the alphabetically earlier head-of-household.
    const statuses = ["joint_or_surviving_spouse", "head_of_household", "other_resident"];
    const rules = statuses.flatMap((status) => [
      rule({ legalId: `nyc#${status}_rate`, name: `${status}_rate` }),
      rule({
        legalId: `nyc#subdivision_a_${status}_tax`,
        name: `subdivision_a_${status}_tax`,
        ruleDeps: [`nyc#${status}_rate`],
      }),
    ]);
    expect(composeRootOutput(graph(rules))).toBe(
      "nyc#subdivision_a_joint_or_surviving_spouse_tax",
    );
  });

  it("lists every rule tied for the pick, in declaration order, led by the pick", () => {
    expect(tiedRootOutputs(graph([leafB, leafA]))).toEqual(["f#floor", "f#rate"]);
    const other = rule({ legalId: "f#other", name: "other", ruleDeps: ["f#rate"] });
    const g = graph([leafA, leafB, mid, other]);
    expect(tiedRootOutputs(g)).toEqual(["f#creditable", "f#other"]);
    expect(composeRootOutput(g)).toBe("f#creditable");
    // A dependency reached twice counts once and doesn't end the count.
    const twice = rule({ legalId: "f#twice", name: "twice", ruleDeps: ["f#floor", "f#rate", "f#rate"] });
    expect(tiedRootOutputs(graph([leafA, leafB, other, twice]))).toEqual(["f#twice"]);
    // An id listed twice doesn't tie with itself.
    expect(tiedRootOutputs({ ...graph([leafA]), terminalOutputs: ["f#rate", "f#rate"] })).toEqual(["f#rate"]);
  });

  it("lists one rule when one leads or the file has one", () => {
    expect(tiedRootOutputs(graph([leafA, leafB, mid, root]))).toEqual(["f#cdcc"]);
    expect(tiedRootOutputs(graph([leafA]))).toEqual(["f#rate"]);
  });

  it("returns null for an empty graph", () => {
    expect(composeRootOutput(graph([]))).toBeNull();
    expect(tiedRootOutputs(graph([]))).toEqual([]);
  });
});

describe("focusedComposeRule", () => {
  // 26 USC 24(d): the non-refundable credit consumes the refundable
  // one, so the summit (largest closure) is non_refundable_ctc even
  // when the reader asked for refundable_ctc.
  const refundable = rule({
    legalId: "us:statutes/26/24/d#refundable_ctc",
    name: "refundable_ctc",
    fileLegalId: "us:statutes/26/24/d",
    ruleDeps: ["us:statutes/26/24/d#ctc_refundable_cap"],
  });
  const cap = rule({
    legalId: "us:statutes/26/24/d#ctc_refundable_cap",
    name: "ctc_refundable_cap",
    fileLegalId: "us:statutes/26/24/d",
  });
  const nonRefundable = rule({
    legalId: "us:statutes/26/24/d#non_refundable_ctc",
    name: "non_refundable_ctc",
    fileLegalId: "us:statutes/26/24/d",
    ruleDeps: [refundable.legalId],
  });
  const g = graph([cap, refundable, nonRefundable], [
    refundable.legalId,
    nonRefundable.legalId,
  ]);

  it("names the rule a #fragment focus points at", () => {
    expect(focusedComposeRule(g, "us:statutes/26/24/d#refundable_ctc")).toBe(
      "us:statutes/26/24/d#refundable_ctc",
    );
  });

  it("never matches by suffix", () => {
    // "#refundable_ctc" is a suffix of "#non_refundable_ctc"; only the
    // exact legal id counts.
    expect(focusedComposeRule(g, "us:statutes/26/24/d#undable_ctc")).toBeNull();
    expect(
      focusedComposeRule(g, "us:statutes/26/24/d#refundable_ctc"),
    ).not.toBe(nonRefundable.legalId);
  });

  it("ignores a file-level focus (compose already scopes the file)", () => {
    expect(focusedComposeRule(g, "us:statutes/26/24/d")).toBeNull();
  });

  it("ignores a rule the composed graph does not carry", () => {
    expect(focusedComposeRule(g, "us:statutes/26/24/d#missing")).toBeNull();
    expect(focusedComposeRule(g, null)).toBeNull();
  });

  it("is what the opening flight needs: the summit is the consumer", () => {
    expect(composeRootOutput(g)).toBe(nonRefundable.legalId);
  });
});

describe("leadRuleFor (what a tied file's view leads with)", () => {
  const step = rule({ legalId: "f#step", name: "step", ruleDeps: ["f#rate"] });
  const rate = rule({ legalId: "f#rate", name: "rate", kind: "parameter" });
  const orphan = rule({ legalId: "f#orphan", name: "orphan", kind: "parameter" });
  const first = rule({ legalId: "f#first", name: "first", ruleDeps: ["f#a", "f#b"] });
  const second = rule({ legalId: "f#second", name: "second", ruleDeps: ["f#step"], relationDeps: ["f#member"] });
  const g: ProgramGraph = {
    ...graph([rate, orphan, step, first, second]),
    ownOutputs: ["f#first", "f#second"], terminalOutputs: ["f#first", "f#second"],
    inputs: ["age", "unread"].map((name) => ({ legalId: `f#input.${name}`, name, fileLegalId: "f" })),
    relations: [{ legalId: "f#member", name: "member", fileLegalId: "f", memberInputIds: ["f#input.age"] }],
  };

  it.each([
    ["a computed rule, itself", "f#step", "f#step"],
    ["a parameter, the tied rule that reads it", "f#rate", "f#second"],
    ["a relation's member input, the tied rule that reads the relation", "f#input.age", "f#second"],
    ["a parameter no tied rule reads, itself", "f#orphan", "f#orphan"],
    ["an input no tied rule reads, the first tied rule", "f#input.unread", "f#first"],
  ])("names, for %s", (_, id, lead) => {
    expect(tiedRootOutputs(g)).toEqual(["f#first", "f#second"]);
    expect(leadRuleFor(g, id)).toBe(lead);
  });
});

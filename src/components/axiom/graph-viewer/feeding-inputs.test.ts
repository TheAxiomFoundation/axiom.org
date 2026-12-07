import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { DISPUTE_CEASE_INPUTS, regF1006_26, regF1006_38 } from "@/test/reg-f-graph";
import { inputsFeeding } from "./feeding-inputs";
import type { ProgramGraph, RuleNode } from "./types";

const root = "us:regulations/12-cfr/1006/38";

describe("inputsFeeding", () => {
  it("finds exactly the five facts 1006.38(d)(2) reads, out of the module's eighteen", () => {
    expect(regF1006_38.inputs).toHaveLength(18);
    expect([...inputsFeeding(regF1006_38, `${root}#dispute_collection_must_cease`)!].sort()).toEqual([...DISPUTE_CEASE_INPUTS].sort());
  });

  it("finds every fact a rule reads through the rules it depends on", () => {
    // legal_action_prohibited reads time_barred_debt, which reads
    // statute_of_limitations_expired, which reads the limitations fact.
    expect([...inputsFeeding(regF1006_26, "us:regulations/12-cfr/1006/26#legal_action_prohibited")!].sort()).toEqual(
      regF1006_26.inputs.map((input) => input.name).sort(),
    );
    expect([...inputsFeeding(regF1006_26, "us:regulations/12-cfr/1006/26#time_barred_debt")!]).toEqual(["applicable_statute_of_limitations_has_expired"]);
  });

  it("returns an empty set for a derived rule that reads no inputs", () => {
    expect(inputsFeeding(regF1006_38, `${root}#failure_to_dispute_is_legal_admission`)).toEqual(new Set());
  });

  it("narrows nothing for an input, a parameter or an id outside the graph", () => {
    expect(inputsFeeding(regF1006_38, `${root}#dispute_received_by_debt_collector`)).toBeNull();
    expect(inputsFeeding(regF1006_38, `${root}#not_in_scope`)).toBeNull();
    const parameter: RuleNode = { ...regF1006_38.rules[0]!, legalId: `${root}#rate`, name: "rate", kind: "parameter", inputDeps: [] };
    expect(inputsFeeding({ ...regF1006_38, rules: [...regF1006_38.rules, parameter] }, parameter.legalId)).toBeNull();
  });

  it("follows relation members and the name bridge across module seams", () => {
    const other = "us:statutes/7/2014";
    const graph: ProgramGraph = {
      rules: [
        // The root reads `earned_income` as an input; another module
        // computes a rule of that name from wages.
        { ...regF1006_38.rules[0]!, legalId: `${root}#benefit`, name: "benefit", ruleDeps: [], inputDeps: [`${root}#input.earned_income`], relationDeps: [`${root}#member_of_unit`] },
        { ...regF1006_38.rules[0]!, legalId: `${other}#earned_income`, name: "earned_income", fileLegalId: other, ruleDeps: [], inputDeps: [`${other}#input.wages`], relationDeps: [] },
        { ...regF1006_38.rules[0]!, legalId: `${root}#unrelated`, name: "unrelated", ruleDeps: [], inputDeps: [`${root}#input.unrelated_fact`], relationDeps: [] },
      ],
      inputs: [
        { legalId: `${root}#input.earned_income`, name: "earned_income", fileLegalId: root },
        { legalId: `${other}#input.wages`, name: "wages", fileLegalId: other },
        { legalId: `${root}#input.member_age`, name: "member_age", fileLegalId: root, relationLegalId: `${root}#member_of_unit` },
        { legalId: `${root}#input.unrelated_fact`, name: "unrelated_fact", fileLegalId: root },
      ],
      relations: [{ legalId: `${root}#member_of_unit`, name: "member_of_unit", fileLegalId: root, memberInputIds: [`${root}#input.member_age`] }],
      ownOutputs: [`${root}#benefit`],
      terminalOutputs: [`${root}#benefit`],
    };
    expect([...inputsFeeding(graph, `${root}#benefit`)!].sort()).toEqual(["earned_income", "member_age", "wages"]);
  });

  it("keeps the inputs reachable through both records when a rule and relation share an ID", () => {
    const memberFacts = fc.shuffledSubarray(["age", "residency", "citizenship", "employment"], { minLength: 1 });
    fc.assert(fc.property(memberFacts, (members) => {
      const relationId = `${root}#member_of_unit`;
      const benefitId = `${root}#benefit`;
      const inputId = (name: string) => `${root}#input.${name}`;
      const base = regF1006_38.rules[0]!;
      const graph: ProgramGraph = {
        rules: [
          { ...base, legalId: benefitId, name: "benefit", inputDeps: [], relationDeps: [relationId] },
          { ...base, legalId: relationId, name: "member_of_unit", inputDeps: [inputId("income")] },
        ],
        inputs: ["income", ...members, "unrelated"].map(name => ({ legalId: inputId(name), name, fileLegalId: root })),
        relations: [{ legalId: relationId, name: "member_of_unit", fileLegalId: root, memberInputIds: members.map(inputId) }],
        ownOutputs: [benefitId],
        terminalOutputs: [benefitId],
      };
      expect(inputsFeeding(graph, benefitId)).toEqual(new Set(["income", ...members]));
    }), { examples: [[["age"]]], numRuns: 32 });
  });

  it("includes the input that selects an allotment table row", () => {
    const file = "us:statutes/7/2017";
    const eligible = { legalId: `${file}#input.eligible`, name: "eligible", fileLegalId: file };
    const householdSize = { legalId: `${file}#input.household_size`, name: "household_size", fileLegalId: file };
    const table: RuleNode = {
      ...regF1006_38.rules[0]!,
      legalId: `${file}#snap_maximum_allotment_table`,
      name: "snap_maximum_allotment_table",
      fileLegalId: file,
      kind: "parameter",
      formula: null,
      ruleDeps: [],
      inputDeps: [],
      relationDeps: [],
      table: {
        indexedBy: householdSize.name,
        rows: [{ key: "2", value: 546 }, { key: "3", value: 785 }],
        rowCount: 2,
      },
    };
    const reader: RuleNode = {
      ...regF1006_38.rules[0]!,
      legalId: `${file}#snap_maximum_allotment`,
      name: "snap_maximum_allotment",
      fileLegalId: file,
      ruleDeps: [table.legalId],
      inputDeps: [eligible.legalId],
      relationDeps: [],
    };
    const graph: ProgramGraph = {
      rules: [table, reader],
      inputs: [eligible, householdSize],
      relations: [],
      ownOutputs: [reader.legalId],
      terminalOutputs: [reader.legalId],
    };
    expect(inputsFeeding(graph, reader.legalId)).toEqual(new Set(["eligible", "household_size"]));
  });

  it("terminates on a self-referencing seam", () => {
    // A prior-period reading: the rule consumes an input bearing its own name.
    const graph: ProgramGraph = {
      ...regF1006_38,
      rules: [{ ...regF1006_38.rules[0]!, legalId: `${root}#balance`, name: "balance", inputDeps: [`${root}#input.balance`, `${root}#input.deposit`] }],
      inputs: [
        { legalId: `${root}#input.balance`, name: "balance", fileLegalId: root },
        { legalId: `${root}#input.deposit`, name: "deposit", fileLegalId: root },
      ],
    };
    expect([...inputsFeeding(graph, `${root}#balance`)!].sort()).toEqual(["balance", "deposit"]);
  });
});

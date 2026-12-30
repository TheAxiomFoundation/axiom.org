import fc from "fast-check";
import { expect, it } from "vitest";
import { factOwners, underOwnNames } from "./fact-owners";

type Answers = Record<string, number | boolean>;
type Body = { facts: Answers; people: Record<string, Answers> };
type Kind = "person" | "household" | "both" | "neither" | "related";

function fixture(names: Record<string, Kind>) {
  const inputs = Object.keys(names).map(name => ({ name, legalId: "input." + name }));
  const deps = (...kinds: Kind[]) => inputs.filter(i => kinds.includes(names[i.name])).map(i => i.legalId);
  const rules = [
    { entity: "Person", inputDeps: deps("person", "both") },
    { entity: "Household", inputDeps: deps("household", "both", "related") },
  ];
  const list = { data: { inputs: inputs.map(({ name }) => ({
    name, entity: ["related", "neither"].includes(names[name]) ? "Person" : "Household",
  })) } };
  return { compose: { data: { graph: { inputs, rules } } }, list };
}

it.each([
  ["person", {}, { x: false }],
  ["household", { x: false }, {}],
  ["both", { x: false }, { x: false }],
  ["neither", { x: false }, {}],
] as const)("places a name read by %s", (kind, facts, first) => {
  const { compose, list } = fixture({ x: kind });
  expect(underOwnNames({ x: false }, undefined, factOwners(compose, list)!))
    .toEqual({ facts, people: { person_1: first } });
});

it("counts a null entity among the other readers", () => {
  const inputs = [{ legalId: "i", name: "rent" }];
  const rules = [{ entity: null, inputDeps: ["i"] }];
  expect(factOwners({ data: { graph: { inputs, rules } } })?.others).toEqual(new Set(["rent"]));
});

it("moves a related answer only with the list", () => {
  const { compose, list } = fixture({ age: "related" });
  const facts = { age: 0 };
  expect(underOwnNames(facts, undefined, factOwners(compose)!)).toEqual({ facts, people: { person_1: {} } });
  expect(underOwnNames(facts, undefined, factOwners(compose, list)!)).toEqual({ facts: {}, people: { person_1: facts } });
});

it("puts an empty first person before the other people in their original order", () => {
  const facts = Object.freeze({ rent: 900 });
  const people = Object.freeze({ person_3: Object.freeze({}), person_2: Object.freeze({ age: 66 }) });
  const result = underOwnNames(facts, people, factOwners(fixture({ rent: "household" }).compose)!);
  expect(Object.keys(result.people)).toEqual(["person_1", "person_3", "person_2"]);
  expect(result).toEqual({ facts, people: { person_1: {}, ...people } });
});

it("needs both rules and inputs", () => {
  const { inputs, rules } = fixture({ x: "both" }).compose.data.graph;
  for (const graph of [undefined, { inputs }, { rules }, { rules: [], inputs }, { rules, inputs: [] }]) {
    expect(factOwners({ data: { graph } })).toBeNull();
  }
});

// Flat values reach the household and the first person. A member's own
// values reach only that member, and only for names a person takes.
function read({ facts, people }: Body, names: Record<string, Kind>) {
  const select = (answers: Answers, kinds: Kind[]) =>
    Object.fromEntries(Object.entries(answers).filter(([name]) => kinds.includes(names[name])));
  return {
    household: select(facts, ["household", "both"]),
    people: Object.entries(people).map(([id, answers]) => [
      id, select(id === "person_1" ? { ...facts, ...answers } : answers, ["person", "both", "related"]),
    ]),
  };
}

it("keeps every household and person value and names the first person's answers", () => {
  const answer = fc.option(fc.oneof(fc.boolean(), fc.integer()), { nil: undefined });
  const group = fc.array(fc.tuple(answer, answer, answer, answer), { minLength: 1, maxLength: 8 });
  const groups = fc.record({ person: group, household: group, both: group, neither: group, related: group });
  fc.assert(fc.property(groups, fc.integer({ min: 0, max: 3 }), (draw, count) => {
    const names: Record<string, Kind> = {};
    const answers: Answers[] = Array.from({ length: count + 1 }, () => ({}));
    for (const kind of Object.keys(draw) as Kind[]) {
      draw[kind].forEach((values, i) => {
        const name = kind + i;
        names[name] = kind;
        answers.forEach((record, j) => {
          const value = values[j];
          if (value !== undefined) record[name] = value;
        });
      });
    }
    const facts = answers[0];
    const people = Object.fromEntries(answers.slice(1).map((record, i) => ["person_" + (i + 2), record]));
    const { compose, list } = fixture(names);
    const before = { facts, people: { person_1: {}, ...people } };
    const after = underOwnNames(facts, people, factOwners(compose, list)!);
    expect(read(after, names)).toEqual(read(before, names));
    for (const [name, kind] of Object.entries(names)) {
      if (kind === "person" || kind === "related") expect(after.facts).not.toHaveProperty(name);
      if (["person", "related", "both"].includes(kind) && Object.hasOwn(facts, name)) {
        expect(after.people.person_1[name]).toBe(facts[name]);
      }
    }
  }), { seed: 9999 });
});

const statute = "us:statutes/26/9999#input.income";
const regulation = "us:regulations/26-cfr/9999#input.income";
const income = { income: 42 };
const personList = { data: { inputs: [{ name: "income", entity: "Person" }] } };

function placeIncome(ids: string[], rules: { entity: string; inputDeps: string[] }[], list?: typeof personList) {
  const inputs = ids.map(legalId => ({ legalId, name: "income" }));
  const owners = factOwners({ data: { graph: { inputs, rules } } }, list);
  return underOwnNames(income, undefined, owners!);
}

it("keeps both answers when a person and a household read income at different addresses", () => {
  const rules = [
    { entity: "Person", inputDeps: [statute] },
    { entity: "Household", inputDeps: [regulation] },
  ];
  for (const list of [undefined, personList]) {
    expect(placeIncome([statute, regulation], rules, list))
      .toEqual({ facts: income, people: { person_1: income } });
  }
});

it("keeps household income when the list names a person and household rules read two addresses", () => {
  const rules = [
    { entity: "Household", inputDeps: [statute] },
    { entity: "Household", inputDeps: [regulation] },
  ];
  expect(placeIncome([statute, regulation], rules)).toEqual({ facts: income, people: { person_1: {} } });
  expect(placeIncome([statute, regulation], rules, personList))
    .toEqual({ facts: income, people: { person_1: income } });
});

it("moves income to the person when two household rules read one address", () => {
  const rules = [
    { entity: "Household", inputDeps: [statute] },
    { entity: "Household", inputDeps: [statute] },
  ];
  expect(placeIncome([statute], rules, personList)).toEqual({ facts: {}, people: { person_1: income } });
});

it("moves income to the person when the second address is unread", () => {
  const rules = [{ entity: "Household", inputDeps: [statute] }];
  expect(placeIncome([statute, regulation], rules, personList))
    .toEqual({ facts: {}, people: { person_1: income } });
});

type Answers = Record<string, number | boolean>;
type Owners = { person: Set<string>; others: Set<string> };
type Graph = {
  inputs: { legalId: string; name: string }[];
  rules: { entity: string | null; inputDeps: string[] }[];
};

export function factOwners(compose: unknown, list?: unknown): Owners | null {
  const graph = (compose as { data?: { graph?: Graph } })?.data?.graph;
  if (!graph?.rules?.length || !graph.inputs?.length) return null;

  const names = new Map(graph.inputs.map(({ legalId, name }) => [legalId, name]));
  const person = new Set<string>();
  const others = new Set<string>();
  for (const rule of graph.rules) {
    const readers = rule.entity === "Person" ? person : others;
    for (const id of rule.inputDeps) {
      const name = names.get(id);
      if (name) readers.add(name);
    }
  }

  // The list names just one entity. It can resolve a read through a
  // relation, but cannot rule out a second reader in the graph.
  const inputs = (list as { data?: { inputs?: { name: string; entity: string }[] } })?.data?.inputs;
  if (Array.isArray(inputs)) {
    for (const input of inputs) {
      if (input?.entity === "Person" && !person.has(input.name) && others.delete(input.name)) {
        person.add(input.name);
      }
    }
  }
  return { person, others };
}

export function underOwnNames(facts: Answers, people: Record<string, Answers> | undefined, owners: Owners) {
  const first: Answers = {};
  const remaining: Answers = {};
  for (const [name, value] of Object.entries(facts)) {
    if (owners.person.has(name)) first[name] = value;
    if (owners.others.has(name) || !owners.person.has(name)) remaining[name] = value;
  }
  return { facts: remaining, people: { person_1: first, ...people } };
}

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
  const otherIds = new Map<string, Set<string>>();
  for (const rule of graph.rules) {
    for (const id of rule.inputDeps) {
      const name = names.get(id);
      if (!name) continue;
      if (rule.entity === "Person") {
        person.add(name);
      } else {
        const ids = otherIds.get(name) ?? new Set<string>();
        ids.add(id);
        otherIds.set(name, ids);
      }
    }
  }

  const others = new Set(otherIds.keys());
  const inputs = (list as { data?: { inputs?: { name: string; entity: string }[] } })?.data?.inputs;
  if (Array.isArray(inputs)) {
    // The list can identify a person's answer read through a relation.
    // It names no address, so another ID read under the same name may
    // still belong to the household.
    for (const input of inputs) {
      if (input?.entity === "Person" && !person.has(input.name) && others.has(input.name)) {
        person.add(input.name);
        if (otherIds.get(input.name)?.size === 1) others.delete(input.name);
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

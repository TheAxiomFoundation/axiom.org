import type { ProgramGraph } from "./types";

/**
 * The names of the inputs a derived rule reads, directly or through the
 * rules it depends on: the questions whose answers can change its value.
 *
 * The walk follows every edge the Run picker's outline follows, so it
 * never hides an input that feeds the rule: rule and input dependencies,
 * relation dependencies (a relation's member inputs feed whoever reads
 * it), and the name bridge across module seams (an input named like a
 * rule in another module stands for that rule's whole chain).
 *
 * Returns null when `ruleId` is not a derived rule in the graph (an
 * input, a parameter, a relation, or an id outside the loaded scope):
 * nothing to narrow the Run form to.
 */
export function inputsFeeding(graph: ProgramGraph, ruleId: string): Set<string> | null {
  const ruleById = new Map(graph.rules.map((rule) => [rule.legalId, rule]));
  if (ruleById.get(ruleId)?.kind !== "derived") return null;
  const inputById = new Map(graph.inputs.map((input) => [input.legalId, input]));
  const relationById = new Map(graph.relations.map((relation) => [relation.legalId, relation]));
  const ruleIdByName = new Map(graph.rules.map((rule) => [rule.name, rule.legalId]));
  const names = new Set<string>();
  const seen = new Set<string>();
  const stack = [ruleId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const rule = ruleById.get(id);
    if (rule) {
      stack.push(...rule.ruleDeps, ...rule.inputDeps, ...rule.relationDeps);
      continue;
    }
    const relation = relationById.get(id);
    if (relation) {
      stack.push(...(relation.memberInputIds ?? []));
      continue;
    }
    const input = inputById.get(id);
    if (!input) continue;
    names.add(input.name);
    const bridged = ruleIdByName.get(input.name);
    if (bridged) stack.push(bridged);
  }
  return names;
}

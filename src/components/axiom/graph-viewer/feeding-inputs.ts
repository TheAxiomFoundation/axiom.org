import { tableIndexId } from "./parameter-table";
import type { ProgramGraph } from "./types";

/**
 * The names of the inputs reachable from a derived rule in the loaded graph.
 *
 * The walk follows rule and input dependencies and matching rule names
 * across modules. It also follows relation dependencies to their member
 * inputs and resolves the index that selects each parameter-table row.
 *
 * Returns null when `ruleId` is not a derived rule in the loaded graph.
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
      const indexId = tableIndexId(graph, rule);
      if (indexId) stack.push(indexId);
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

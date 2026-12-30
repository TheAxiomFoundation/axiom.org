import type { LegalId, ProgramGraph, RuleNode } from "./types";

/**
 * Isolated-node filter for composed graphs: a rule with zero deps
 * (no rules, no inputs, no relations) that nothing else references
 * is a standalone definition — the "Foster Care" glossary class. On
 * a composed canvas they're wallpaper; hide them and report how
 * many, so the view can say so honestly.
 *
 * Three honest exceptions:
 * - A subtree that is ENTIRELY standalone definitions (a glossary
 *   page opened from the field) filters nothing — an empty canvas
 *   would be a lie.
 * - Rules the workspace entry explicitly names are kept so the graph
 *   and Run can open on the requested rule.
 * - Program (?program=) graphs never come through here; they're
 *   already frontier-pruned upstream.
 */
export function filterStandaloneRules(
  graph: ProgramGraph,
  ...keep: (LegalId | null)[]
): {
  graph: ProgramGraph;
  hiddenCount: number;
} {
  const referenced = new Set<string>();
  for (const rule of graph.rules) {
    for (const dep of rule.ruleDeps) referenced.add(dep);
  }
  const isStandalone = (rule: RuleNode) =>
    rule.ruleDeps.length === 0 &&
    rule.inputDeps.length === 0 &&
    (rule.relationDeps?.length ?? 0) === 0 &&
    !referenced.has(rule.legalId);
  // The glossary exception counts the focus too: a page of nothing but
  // definitions keeps every entry, whichever one the view focuses on.
  if (graph.rules.every(isStandalone)) return { graph, hiddenCount: 0 };
  const hides = (rule: RuleNode) => !keep.includes(rule.legalId) && isStandalone(rule);

  const hiddenRules = graph.rules.filter(hides);
  if (hiddenRules.length === 0) return { graph, hiddenCount: 0 };
  const kept = graph.rules.filter((rule) => !hides(rule));
  const keptIds = new Set(kept.map((rule) => rule.legalId));
  return {
    graph: {
      ...graph,
      rules: kept,
      hiddenRuleIds: [...(graph.hiddenRuleIds ?? []), ...hiddenRules.map((rule) => rule.legalId)],
      ownOutputs: graph.ownOutputs.filter((id) => keptIds.has(id)),
      terminalOutputs: graph.terminalOutputs.filter((id) =>
        keptIds.has(id),
      ),
    },
    hiddenCount: hiddenRules.length,
  };
}

/**
 * Root-first selection for a composed graph: the terminal root with
 * the largest dependency closure — the box the subtree rolls up
 * into (matches the census's headlineRule when present, but always
 * computed from the graph itself, never trusted from an index).
 * Ties go to the first one declared — the statute's own order, so
 * NYC § 11-1701 opens on the joint-return tax (a)(1)(A), not on the
 * alphabetically earlier head-of-household one. The viewer's summit
 * is this same pick: the canvas scopes to it while the header and
 * inspector name it, so a different tie-break splits the two.
 */
export function composeRootOutput(graph: ProgramGraph): string | null {
  return tiedRootOutputs(graph)[0] ?? null;
}

/** Everything reached from `id`, itself included. */
function closure(id: LegalId, depsOf: (id: LegalId) => LegalId[]): Set<LegalId> {
  const seen = new Set<LegalId>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...depsOf(current));
  }
  return seen;
}

/** Every output whose closure is as large as composeRootOutput's pick,
 *  in declaration order: one when a rule leads, more when they tie. */
export function tiedRootOutputs(graph: ProgramGraph): LegalId[] {
  const byId = new Map(graph.rules.map((rule) => [rule.legalId, rule]));
  const candidates = (
    graph.terminalOutputs.length > 0
      ? graph.terminalOutputs
      : graph.ownOutputs
  ).filter((id) => byId.has(id));
  const pool =
    candidates.length > 0 ? candidates : graph.rules.map((r) => r.legalId);
  let best: LegalId[] = [];
  let bestSize = -1;
  for (const id of new Set(pool)) {
    const { size } = closure(id, (current) => byId.get(current)?.ruleDeps ?? []);
    if (size > bestSize) {
      bestSize = size;
      best = [id];
    } else if (size === bestSize) {
      best.push(id);
    }
  }
  return best;
}

/** The node a tied file's address names: the first of `ids` the graph
 *  holds, whatever its kind. Null means the reader has to choose a rule. */
export function addressedNode(graph: ProgramGraph, ids: readonly (LegalId | null)[]): LegalId | null {
  const nodes = new Set([...graph.rules, ...graph.inputs, ...graph.relations].map((node) => node.legalId));
  return ids.find((id) => id && nodes.has(id)) ?? null;
}

/** The rule a tied file's view leads with when it opens on `id`: that rule,
 *  or the first tied one that reads it when it isn't a computed rule. */
export function leadRuleFor(graph: ProgramGraph, id: LegalId): LegalId {
  const rules = new Map(graph.rules.map((rule) => [rule.legalId, rule]));
  if (rules.get(id)?.kind === "derived") return id;
  const relations = new Map(graph.relations.map((relation) => [relation.legalId, relation]));
  const tied = tiedRootOutputs(graph);
  const reader = tied.find((root) => closure(root, (current) => {
    const rule = rules.get(current);
    return rule ? [...rule.ruleDeps, ...rule.inputDeps, ...rule.relationDeps] : relations.get(current)?.memberInputIds ?? [];
  }).has(id));
  return reader ?? (rules.has(id) ? id : tied[0]!);
}

/**
 * The rule a ``?focus=`` deep link names inside a composed graph:
 * ``us:statutes/26/24/d#refundable_ctc`` is that rule's legal id when
 * the composed (already filtered) graph carries it, else null. The
 * match is exact — a fragment never selects by suffix, so
 * ``#refundable_ctc`` can't land on ``#non_refundable_ctc``. A focus
 * without a ``#`` fragment names a file; compose mode already scopes
 * to the file, so there is nothing further to select.
 */
export function focusedComposeRule(
  graph: ProgramGraph,
  focus: string | null,
): LegalId | null {
  if (!focus || !focus.includes("#")) return null;
  return graph.rules.some((rule) => rule.legalId === focus) ? focus : null;
}

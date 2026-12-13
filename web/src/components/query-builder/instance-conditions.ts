/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { AutomationInput, GlobalInstance, InstanceReference, RuleCondition } from "@/types"

export interface InstanceScope {
  choices?: GlobalInstance[]
  sources: GlobalInstance[]
  negated?: boolean
}

function canMatch(node: RuleCondition, wanted: boolean, possible: (leaf: RuleCondition, wanted: boolean) => boolean): boolean {
  const positive = wanted !== Boolean(node.negate)
  const children = node.conditions
  if (!children?.length || (node.operator !== "AND" && node.operator !== "OR")) return possible(node, positive)
  const matches = (child: RuleCondition) => canMatch(child, positive, possible)
  return (node.operator === "AND") === positive ? children.every(matches) : children.some(matches)
}

export function groupScope(scope: InstanceScope, group: RuleCondition): InstanceScope {
  const negated = Boolean(scope.negated) !== Boolean(group.negate)
  const requireAll = (group.operator === "AND") !== negated
  const sources = requireAll ? scope.sources.filter(({ key }) =>
    canMatch(group, !scope.negated, (leaf, wanted) => {
      if (leaf.field !== "INSTANCE") return true
      const listed = leaf.instances?.some(ref => ref.key === key) ?? false
      return (listed !== (leaf.operator === "NOT_EQUAL")) === wanted
    })) : scope.sources
  return { ...scope, sources, negated }
}

export function canDeleteWithoutTorrent(condition: RuleCondition): boolean {
  return canMatch(condition, true, ({ field }) => field === "INSTANCE" || field === "FREE_SPACE" || !!field?.startsWith("SYSTEM_"))
}

export function instanceConditions(node?: RuleCondition | null): RuleCondition[] {
  if (node?.field === "INSTANCE") return [node]
  return node?.conditions?.flatMap(instanceConditions) ?? []
}

export function missingReferences(nodes: RuleCondition[], choices?: GlobalInstance[]) {
  const current = choices && new Set(choices.map(instance => instance.key))
  const missing = new Map<string, InstanceReference>()
  for (const node of nodes) {
    for (const ref of node.instances ?? []) {
      if (current ? !current.has(ref.key) : ref.missing) missing.set(ref.key, ref)
    }
  }
  return [...missing.values()]
}

export function ruleInstanceConditions(rule: AutomationInput) {
  const { tags, tag, schemaVersion: _, grouping: _grouping, ...actions } = rule.conditions
  const nodes = [...Object.values(actions), ...(tags?.length ? tags : [tag])].flatMap(action => instanceConditions(action?.condition))
  if (rule.sortingConfig?.type === "score") {
    for (const score of rule.sortingConfig.scoreRules) {
      if (score.type === "conditional") nodes.push(...instanceConditions(score.conditional.condition))
    }
  }
  return nodes
}

export function suggestionKind(condition: RuleCondition) {
  if (condition.operator === "EXISTS_IN" || condition.operator === "CONTAINS_IN" || condition.field === "CATEGORY") return "category"
  if (condition.field === "TAGS" || condition.field === "CROSS_SEED_TAGS") return "tag"
  if (condition.field === "TRACKER" || condition.field === "TRACKERS") return "tracker"
}

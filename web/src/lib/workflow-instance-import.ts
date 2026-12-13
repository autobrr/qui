/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { AutomationInput, InstanceReference } from "@/types"
import { z } from "zod"

const reference = z.strictObject({
  key: z.string().min(1),
  name: z.string().optional(),
  missing: z.boolean().optional(),
})

export type InstanceMatches = ReadonlyMap<string, InstanceReference | "skip">

export function matchId(ref: InstanceReference): string {
  return JSON.stringify([ref.key, ref.name, !!ref.missing])
}

export function instanceReferences(rule: AutomationInput) {
  const refs: InstanceReference[] = []
  const lists: InstanceReference[][] = []
  let globalOnly = rule.instanceSelection !== undefined
  let invalid = false
  const pending: unknown[] = [rule.instanceSelection, rule.conditions, rule.sortingConfig]
  while (pending.length) {
    const node = pending.pop()
    if (!node || typeof node !== "object") continue
    if ("field" in node && node.field === "INSTANCE") globalOnly = true
    if ("instances" in node) {
      globalOnly = true
      if (!Array.isArray(node.instances)) invalid = true
      else {
        const keys = node.instances.length > 1 ? new Set<string>() : undefined
        for (const ref of node.instances) {
          if (!reference.safeParse(ref).success || keys?.has(ref.key)) invalid = true
          else {
            keys?.add(ref.key)
            refs.push(ref)
          }
        }
        if (keys) lists.push(node.instances)
      }
    }
    for (const child of Object.values(node)) {
      if (child && typeof child === "object" && (!("instances" in node) || child !== node.instances)) pending.push(child)
    }
  }
  return { refs, lists, globalOnly, invalid }
}

export type InstanceProblem = "globalOnly" | "invalidReference" | "mappingFailed" | "unmapped" | "selectionOff"

export function mapWorkflowInstances<T extends AutomationInput>(
  rule: T,
  global: boolean,
  matches?: InstanceMatches,
  references = instanceReferences(rule)
): { data: T; problem?: never } | { data?: never; problem: InstanceProblem | "skipped" } {
  const { refs, globalOnly, invalid } = references
  if (!globalOnly) return { data: rule }
  if (!global) return { problem: "globalOnly" }
  if (invalid) return { problem: "invalidReference" }
  if (!matches) return { problem: "selectionOff" }
  if (!refs.length) return { data: rule }
  const destinations = refs.map(ref => matches.get(matchId(ref)))
  if (destinations.includes("skip")) return { problem: "skipped" }
  if (destinations.includes(undefined)) return { problem: "unmapped" }
  let data: T
  try {
    data = structuredClone(rule)
  } catch {
    return { problem: "mappingFailed" }
  }
  const mapped = instanceReferences(data)
  for (const [index, ref] of mapped.refs.entries()) {
    delete ref.missing
    Object.assign(ref, destinations[index])
  }
  for (const list of mapped.lists) {
    const seen = new Set<string>()
    let count = 0
    for (const ref of list) {
      if (seen.has(ref.key)) continue
      seen.add(ref.key)
      list[count++] = ref
    }
    list.length = count
  }
  return { data }
}

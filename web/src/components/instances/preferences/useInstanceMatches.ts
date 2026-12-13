/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { instanceReferences, mapWorkflowInstances, matchId, type InstanceMatches } from "@/lib/workflow-instance-import"
import type { AutomationInput, InstanceReference, InstanceResponse } from "@/types"
import { useCallback, useMemo, useState } from "react"
import { useGlobalInstanceSelection } from "./useGlobalInstanceSelection"

export function useInstanceMatches(workflows: AutomationInput[], instances?: InstanceResponse[], stored?: AutomationInput) {
  const [picks, setPicks] = useState(new Map<string, string>())
  const [confirmation, setConfirmation] = useState<InstanceMatches>()
  const { existing, sources, inspected } = useMemo(() => {
    const existing = new Map<string, InstanceReference>()
    const sources = new Map<string, InstanceReference>()
    if (stored) {
      for (const ref of instanceReferences(stored).refs) existing.set(matchId(ref), ref)
    }
    const inspected = workflows.map(workflow => ({ workflow, references: instanceReferences(workflow) }))
    for (const { references: { refs, invalid } } of inspected) {
      if (invalid) continue
      for (const ref of refs) {
        const id = matchId(ref)
        if (!existing.has(id)) sources.set(id, ref)
      }
    }
    return { existing, sources, inspected }
  }, [workflows, stored])
  const { choices, selectionEnabled } = useGlobalInstanceSelection(sources.size > 0, true, instances)
  const { rows, matches, destinations } = useMemo(() => {
    const destinations = choices.data ?? []
    const byKey = new Map(destinations.map(choice => [choice.key, choice]))
    const byName = new Map<string, string>()
    for (const choice of destinations) {
      const name = choice.name.toLowerCase()
      byName.set(name, byName.has(name) ? "" : choice.key)
    }
    const names = new Map<string, number>()
    for (const { name } of sources.values()) {
      if (name) names.set(name, (names.get(name) ?? 0) + 1)
    }
    const matches = new Map<string, InstanceReference | "skip">(existing)
    const rows = Array.from(sources, ([id, ref]) => {
      const named = ref.name && !ref.missing ? byName.get(ref.name.toLowerCase()) : undefined
      const pick = picks.get(id) ?? named ?? ""
      const local = byKey.get(pick)
      if (local) matches.set(id, { key: local.key, name: local.name })
      else if (pick === "skip") matches.set(id, "skip")
      const duplicate = ref.name && (names.get(ref.name) ?? 0) > 1
      const name = ref.name ? (duplicate ? `${ref.name} (${ref.key})` : ref.name) : ref.key
      return { id, name, value: local?.key ?? (pick === "skip" ? "skip" : "") }
    })
    return { rows, matches, destinations }
  }, [choices.data, existing, sources, picks])
  const required = selectionEnabled && rows.length > 0
  const available = selectionEnabled ? matches : undefined
  const { ready, skipped, previews } = useMemo(() => {
    let ready = true
    let skipped = 0
    const previews: AutomationInput[] = []
    for (const { workflow, references } of inspected) {
      const mapped = mapWorkflowInstances(workflow, true, available, references)
      if (mapped.problem === "unmapped") ready = false
      if (mapped.problem === "skipped") skipped++
      if (mapped.data) previews.push(mapped.data)
    }
    return { ready, skipped, previews }
  }, [inspected, available])
  const pick = useCallback((id: string, value: string) => {
    setPicks(previous => new Map(previous).set(id, value))
  }, [])
  const confirmed = ready && confirmation === matches
  return {
    matches: available,
    previews,
    skipped,
    required,
    blocked: required && !confirmed,
    destinations,
    rows,
    ready,
    confirmed,
    loading: choices.isLoading,
    error: choices.error,
    retry: choices.refetch,
    pick,
    confirm: (checked: boolean) => setConfirmation(checked ? matches : undefined),
  }
}

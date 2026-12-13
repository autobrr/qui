/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useDebounce } from "@/hooks/useDebounce"
import { api, APIError } from "@/lib/api"
import type { AutomationInput, GlobalRuleSkip, InstanceResponse } from "@/types"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

export interface GlobalImportSkipEntry {
  name: string
  skips: GlobalRuleSkip[]
}

const GLOBAL_SKIP_CONCURRENCY = 5

function isClientValidationError(error: unknown): boolean {
  return error instanceof APIError && error.status >= 400 && error.status < 500
}

function skipShapeKey(workflow: AutomationInput): string {
  return JSON.stringify({
    instanceSelection: workflow.instanceSelection,
    conditions: workflow.conditions,
    freeSpaceSource: workflow.freeSpaceSource,
    sortingConfig: workflow.sortingConfig,
  })
}

function skipCheckPayload(workflow: AutomationInput): AutomationInput {
  const payload: AutomationInput = {
    name: workflow.name,
    instanceSelection: workflow.instanceSelection,
    conditions: workflow.conditions,
  }
  if (workflow.freeSpaceSource !== undefined) payload.freeSpaceSource = workflow.freeSpaceSource
  if (workflow.sortingConfig !== undefined) payload.sortingConfig = workflow.sortingConfig
  return payload
}

export function useGlobalRuleSkips(draft: AutomationInput | null): GlobalRuleSkip[] {
  const checkedDraft = useDebounce(draft ? JSON.stringify(draft) : "", 400)
  const check = useQuery({
    queryKey: ["automations", "global", "check", checkedDraft],
    queryFn: ({ signal }) => api.checkGlobalAutomation(JSON.parse(checkedDraft), signal),
    enabled: checkedDraft !== "",
    placeholderData: keepPreviousData,
  })
  return checkedDraft === "" ? [] : check.data?.willNotRunOn ?? []
}

export function useGlobalImportSkips(
  workflows: readonly AutomationInput[],
  instances: readonly InstanceResponse[],
  enabled: boolean
): GlobalImportSkipEntry[] {
  const instancesKey = useMemo(
    () => JSON.stringify(instances.map(instance => [
      instance.id,
      instance.name,
      instance.filesystemMode,
      instance.hasLocalFilesystemAccess,
      instance.capabilities,
    ])),
    [instances]
  )
  const rawKey = useMemo(
    () => enabled && instances.length > 0 && workflows.length > 0
      ? JSON.stringify(workflows.map(skipCheckPayload))
      : "",
    [enabled, instances.length, workflows]
  )
  const checkedKey = useDebounce(rawKey, 400)
  const ready = rawKey !== "" && checkedKey === rawKey
  const check = useQuery({
    queryKey: ["automations", "global-import-check", instancesKey, checkedKey],
    staleTime: 0,
    queryFn: async ({ signal }): Promise<GlobalImportSkipEntry[]> => {
      const parsed: AutomationInput[] = JSON.parse(checkedKey)
      const uniqueByKey = new Map<string, AutomationInput>()
      const keys = parsed.map(workflow => {
        const key = skipShapeKey(workflow)
        if (!uniqueByKey.has(key)) uniqueByKey.set(key, workflow)
        return key
      })

      const queue = [...uniqueByKey.entries()]
      const results = new Map<string, GlobalRuleSkip[]>()
      let cursor = 0
      await Promise.all(
        Array.from({ length: Math.min(GLOBAL_SKIP_CONCURRENCY, queue.length) }, async () => {
          while (cursor < queue.length && !signal.aborted) {
            const [key, workflow] = queue[cursor++]
            try {
              const result = await api.checkGlobalAutomation(workflow, signal)
              results.set(key, result.willNotRunOn.filter(skip => !skip.excluded))
            } catch (error) {
              if (signal.aborted) return
              if (isClientValidationError(error)) {
                results.set(key, [])
                continue
              }
              throw error
            }
          }
        })
      )
      if (signal.aborted) return []

      const entries: GlobalImportSkipEntry[] = []
      for (let index = 0; index < parsed.length; index++) {
        const willNotRunOn = results.get(keys[index]) ?? []
        if (willNotRunOn.length > 0) entries.push({ name: parsed[index].name, skips: willNotRunOn })
      }
      return entries
    },
    enabled: ready,
  })
  return ready ? check.data ?? [] : []
}

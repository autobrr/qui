/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api"
import type { InstanceCapabilities, InstanceResponse, TorrentResponse } from "@/types"

type UseInstanceCapabilitiesOptions = {
  enabled?: boolean
}

export function instanceCapabilitiesQuery(instanceId: number) {
  return {
    queryKey: ["instance-capabilities", instanceId],
    queryFn: () => api.getInstanceCapabilities(instanceId),
    staleTime: 60_000,
  }
}

export function useInstanceCapabilities(
  instanceId: number | null | undefined,
  options: UseInstanceCapabilitiesOptions = {}
) {
  const shouldEnable = options.enabled ?? true

  return useQuery<InstanceCapabilities>({
    ...instanceCapabilitiesQuery(instanceId!),
    enabled: shouldEnable && instanceId !== null && instanceId !== undefined,
    refetchInterval: (query) => {
      const data = query.state.data as InstanceCapabilities | undefined
      if (!data?.webAPIVersion) {
        return 5_000
      }
      return false
    },
  })
}

export type CapabilityFlag = {
  [K in keyof InstanceCapabilities]-?: InstanceCapabilities[K] extends boolean | undefined ? K : never
}[keyof InstanceCapabilities]

const EMPTY_INSTANCE_IDS: readonly number[] = []

export function useInstancesCapabilities(
  instanceIds: readonly number[] | undefined,
  options: UseInstanceCapabilitiesOptions = {}
): {
  capabilitiesByInstance: Readonly<Record<number, InstanceCapabilities | undefined>>
  activeInstanceIds: readonly number[]
} {
  const shouldEnable = options.enabled ?? true
  const { data: activeInstanceIds } = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.getInstances(),
    enabled: false,
    select: (instances: InstanceResponse[]) => instances.filter(instance => instance.isActive).map(instance => instance.id),
  })
  const resolvedActiveIds = activeInstanceIds ?? EMPTY_INSTANCE_IDS
  const ids = instanceIds ?? resolvedActiveIds

  const capabilitiesByInstance = useQueries({
    queries: ids.map(id => ({ ...instanceCapabilitiesQuery(id), enabled: shouldEnable, refetchOnMount: false })),
    combine: (results): Record<number, InstanceCapabilities | undefined> => {
      const capabilities: Record<number, InstanceCapabilities | undefined> = {}
      ids.forEach((id, index) => {
        capabilities[id] = results[index]?.data
      })
      return capabilities
    },
  })

  return { capabilitiesByInstance, activeInstanceIds: resolvedActiveIds }
}

export function useInstancesSupport(
  instanceIds: readonly number[] | undefined,
  capability: CapabilityFlag
): boolean {
  const { capabilitiesByInstance, activeInstanceIds } = useInstancesCapabilities(instanceIds)
  const ids = instanceIds ?? activeInstanceIds
  return ids.length > 0 && ids.every(id => capabilitiesByInstance[id]?.[capability] === true)
}

export function refreshChangedCapabilities(
  queryClient: QueryClient,
  source: Pick<TorrentResponse, "webAPIVersions">
) {
  for (const [instanceId, version] of Object.entries(source.webAPIVersions ?? {})) {
    const queryKey = ["instance-capabilities", Number(instanceId)]
    const loaded = queryClient.getQueryData<InstanceCapabilities>(queryKey)
    if (loaded && (loaded.webAPIVersion ?? "") !== version) {
      void queryClient.invalidateQueries({ queryKey, exact: true }, { cancelRefetch: false })
    }
  }
}

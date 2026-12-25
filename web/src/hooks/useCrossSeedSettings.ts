/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import { GAZELLE_SITES_KEY } from "@/lib/site-pick"
import type {
  Category,
  CrossSeedAutomationSettings,
  CrossSeedAutomationSettingsPatch,
  CrossSeedAutomationStatus,
  CrossSeedSearchStatus
} from "@/types"
import { queryOptions, useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export const CROSS_SEED_SETTINGS_KEY = ["cross-seed", "settings"] as const
export const CROSS_SEED_STATUS_KEY = ["cross-seed", "status"] as const
export const CROSS_SEED_SEARCH_SETTINGS_KEY = ["cross-seed", "search", "settings"] as const

export const CROSS_SEED_RUNS_KEY = ["cross-seed", "runs"] as const
export const CROSS_SEED_RUN_LIST_KEY = [...CROSS_SEED_RUNS_KEY, "list"] as const
export const CROSS_SEED_RUN_LIVE_KEY = [...CROSS_SEED_RUNS_KEY, "live"] as const

export const LIBRARY_RUNS_KEY = ["cross-seed", "search-runs"] as const
export const LIBRARY_RUN_LIST_KEY = [...LIBRARY_RUNS_KEY, "list"] as const
export const LIBRARY_RUN_LIVE_KEY = [...LIBRARY_RUNS_KEY, "live"] as const

export const crossSeedSettingsQuery = queryOptions({
  queryKey: CROSS_SEED_SETTINGS_KEY,
  queryFn: () => api.getCrossSeedSettings(),
  staleTime: 5 * 60 * 1000,
  gcTime: 10 * 60 * 1000,
})

export function useCrossSeedSettings() {
  return useQuery(crossSeedSettingsQuery)
}

export const crossSeedStatusQuery = queryOptions({
  queryKey: CROSS_SEED_STATUS_KEY,
  queryFn: async ({ client, signal }) => {
    const wasRunning = client.getQueryData<CrossSeedAutomationStatus>(CROSS_SEED_STATUS_KEY)?.running ?? false
    const status = await api.getCrossSeedStatus()
    if (wasRunning && !status.running && !signal.aborted) {
      void client.invalidateQueries({ queryKey: CROSS_SEED_RUNS_KEY, refetchType: "none" })
      void client.invalidateQueries({ queryKey: CROSS_SEED_RUN_LIST_KEY })
      void client.invalidateQueries({ queryKey: CROSS_SEED_RUN_LIVE_KEY })
    }
    return status
  },
  refetchInterval: (query) => query.state.data?.running ? 5_000 : false,
})

export function useCrossSeedStatus() {
  return useQuery(crossSeedStatusQuery)
}

export const crossSeedSearchSettingsQuery = queryOptions({
  queryKey: CROSS_SEED_SEARCH_SETTINGS_KEY,
  queryFn: () => api.getCrossSeedSearchSettings(),
  staleTime: 5 * 60 * 1000,
  gcTime: 10 * 60 * 1000,
})

export function useCrossSeedSearchSettings() {
  return useQuery(crossSeedSearchSettingsQuery)
}

export const seasonPackRunsQuery = queryOptions({
  queryKey: ["cross-seed", "season-pack", "runs"],
  queryFn: () => api.listSeasonPackRuns({ limit: 400 }),
})

export function settingsWithPatch(current: CrossSeedAutomationSettings, patch: CrossSeedAutomationSettingsPatch): CrossSeedAutomationSettings {
  const { seasonPackTvdbApiKey, seasonPackTvdbPin, orpheusApiKey, redactedApiKey, ...plain } = patch
  return { ...current, ...plain }
}

export function usePatchCrossSeedSettings() {
  const { t } = useTranslation("crossseed")
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CrossSeedAutomationSettingsPatch) => api.patchCrossSeedSettings(payload),
    onMutate: (payload) => patchCache<CrossSeedAutomationSettings>(queryClient, CROSS_SEED_SETTINGS_KEY, (current) => settingsWithPatch(current, payload)),
    onSuccess: ({ warning, ...data }) => {
      if (warning) {
        toast.warning(t("toast.settingsSavedKeyUnchecked"), { description: warning })
      }
      queryClient.setQueryData(CROSS_SEED_SETTINGS_KEY, data)
      void queryClient.refetchQueries({ queryKey: CROSS_SEED_STATUS_KEY })
      void queryClient.invalidateQueries({ queryKey: GAZELLE_SITES_KEY })
      void queryClient.invalidateQueries({ queryKey: ["cross-seed", "analysis"] })
    },
    onError: (error: Error, _payload, rollback) => {
      rollback?.()
      void queryClient.invalidateQueries({ queryKey: CROSS_SEED_SETTINGS_KEY })
      toast.error(t("toast.failedToSaveSettings"), { description: error.message })
    },
  })
}

const CROSS_SEED_SEARCH_STATUS_KEY = ["cross-seed", "search-status"] as const

function runningRun(status: CrossSeedSearchStatus | undefined) {
  return status?.running ? status.run : undefined
}

export const crossSeedSearchStatusQuery = queryOptions({
  queryKey: CROSS_SEED_SEARCH_STATUS_KEY,
  queryFn: async ({ client, signal }) => {
    const endedRun = runningRun(client.getQueryData<CrossSeedSearchStatus>(CROSS_SEED_SEARCH_STATUS_KEY))
    const status = await api.getCrossSeedSearchStatus()
    if (endedRun && !runningRun(status) && !signal.aborted) {
      void client.invalidateQueries({ queryKey: LIBRARY_RUNS_KEY, refetchType: "none", predicate: query => query.queryKey[2] !== "list" })
      void client.invalidateQueries({ queryKey: LIBRARY_RUN_LIST_KEY })
      void client.invalidateQueries({ queryKey: LIBRARY_RUN_LIVE_KEY })
    }
    return status
  },
  refetchInterval: (query) => query.state.data?.running ? 5_000 : false,
})

export function useCrossSeedSearchStatus() {
  return useQuery(crossSeedSearchStatusQuery)
}

export function useActiveInstances() {
  const { data: instances } = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.getInstances(),
  })
  const activeInstances = useMemo(
    () => (instances ?? []).filter(instance => instance.isActive),
    [instances]
  )
  const activeInstanceIds = useMemo(() => activeInstances.map(instance => instance.id), [activeInstances])
  return { instances, activeInstances, activeInstanceIds }
}

const instanceMetadataQuery = (instanceId: number) => queryOptions({
  queryKey: ["cross-seed", "instance-metadata", instanceId],
  queryFn: async () => {
    const [categories, tags] = await Promise.all([api.getCategories(instanceId), api.getTags(instanceId)])
    return { categories, tags }
  },
  staleTime: 5 * 60 * 1000,
})

type InstanceMetadataResult = UseQueryResult<{ categories: Record<string, Category>; tags: string[] }>

function combineInstanceMetadata(results: InstanceMetadataResult[]) {
  const loaded = results.flatMap(result => result.data ?? [])
  return {
    data: loaded.length === 0 ? undefined : {
      categories: loaded.reduce<Record<string, Category>>((all, { categories }) => Object.assign(all, categories), {}),
      tags: Array.from(new Set(loaded.flatMap(({ tags }) => tags))),
    },
    failed: results.map(result => result.isError && result.data === undefined),
  }
}

export function useAggregatedInstanceMetadata(instanceIds: number[]) {
  const { data, failed } = useQueries({ queries: instanceIds.map(instanceMetadataQuery), combine: combineInstanceMetadata })
  return { data, failedInstanceIds: instanceIds.filter((_, index) => failed[index]) }
}

export function useFormatDateValue() {
  const { formatDate } = useDateTimeFormatters()
  return useCallback((value?: string | Date | null) => {
    if (!value) {
      return "—"
    }
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) {
      return "—"
    }
    return formatDate(date)
  }, [formatDate])
}

export function useMissingIndexersToast() {
  const { t } = useTranslation("crossseed")
  const notifyMissingIndexers = useCallback((context: string) => {
    toast.error(t("toast.noIndexersConfigured"), {
      description: t("toast.noIndexersConfiguredDescription", { context }),
    })
  }, [t])

  const handleIndexerError = useCallback((error: Error, context: string) => {
    const normalized = error.message?.toLowerCase?.() ?? ""
    if (normalized.includes("torznab indexers")) {
      notifyMissingIndexers(context)
      return true
    }
    return false
  }, [notifyMissingIndexers])

  return { notifyMissingIndexers, handleIndexerError }
}

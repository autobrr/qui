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
import { infiniteQueryOptions, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export const CROSS_SEED_SETTINGS_KEY = ["cross-seed", "settings"] as const
export const CROSS_SEED_STATUS_KEY = ["cross-seed", "status"] as const
export const CROSS_SEED_SEARCH_SETTINGS_KEY = ["cross-seed", "search", "settings"] as const

export const CROSS_SEED_RUNS_KEY = ["cross-seed", "runs"] as const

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
      void client.invalidateQueries({ queryKey: CROSS_SEED_RUNS_KEY })
    }
    return status
  },
  refetchInterval: (query) => query.state.data?.running ? 5_000 : false,
})

export function useCrossSeedStatus() {
  return useQuery(crossSeedStatusQuery)
}

export const crossSeedRunsQuery = queryOptions({
  queryKey: CROSS_SEED_RUNS_KEY,
  queryFn: () => api.listCrossSeedRuns({ limit: 10 }),
})

export const RUN_RESULTS_PAGE_SIZE = 100

interface RunResultsCursor {
  offset: number
  upTo?: number
}

const firstRunResultsPage: RunResultsCursor = { offset: 0 }

export function crossSeedRunResultsQuery(runId: number) {
  return infiniteQueryOptions({
    queryKey: [...CROSS_SEED_RUNS_KEY, runId, "results"] as const,
    queryFn: ({ pageParam }) => api.listCrossSeedRunResults(runId, { limit: RUN_RESULTS_PAGE_SIZE, offset: pageParam.offset, upTo: pageParam.upTo }),
    initialPageParam: firstRunResultsPage,
    getNextPageParam: (lastPage, pages): RunResultsCursor | undefined => {
      const loaded = pages.reduce((sum, page) => sum + page.results.length, 0)
      if (lastPage.results.length === 0 || loaded >= lastPage.total) {
        return undefined
      }
      return { offset: loaded, upTo: pages[0].upTo }
    },
  })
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

function runningInstanceId(status: CrossSeedSearchStatus | undefined): number | undefined {
  return status?.running ? status.run?.instanceId : undefined
}

export const crossSeedSearchStatusQuery = queryOptions({
  queryKey: CROSS_SEED_SEARCH_STATUS_KEY,
  queryFn: async ({ client, signal }) => {
    const endedInstanceId = runningInstanceId(client.getQueryData<CrossSeedSearchStatus>(CROSS_SEED_SEARCH_STATUS_KEY))
    const status = await api.getCrossSeedSearchStatus()
    if (endedInstanceId != null && runningInstanceId(status) == null && !signal.aborted) {
      void client.invalidateQueries({ queryKey: ["cross-seed", "search-runs", endedInstanceId] })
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

type AggregatedInstanceMetadata = { categories: Record<string, Category>; tags: string[] }

export function useAggregatedInstanceMetadata(instanceIds: number[]) {
  return useQuery({
    queryKey: ["cross-seed", "instance-metadata", instanceIds],
    queryFn: async (): Promise<AggregatedInstanceMetadata> => {
      const results = await Promise.all(
        instanceIds.map(async (instanceId) => {
          const [categories, tags] = await Promise.all([
            api.getCategories(instanceId),
            api.getTags(instanceId),
          ])
          return { categories, tags }
        })
      )
      const categories: AggregatedInstanceMetadata["categories"] = {}
      const tags = new Set<string>()
      for (const result of results) {
        Object.assign(categories, result.categories)
        for (const tag of result.tags) tags.add(tag)
      }
      return { categories, tags: Array.from(tags) }
    },
    enabled: instanceIds.length > 0,
    placeholderData: (previous) => instanceIds.length > 0 ? previous : undefined,
    staleTime: 5 * 60 * 1000,
  })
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

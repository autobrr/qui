/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { useActivityStream } from "@/contexts/SyncStreamContext"
import { api } from "@/lib/api"
import { patchCache, patchCaches } from "@/lib/optimistic"
import type {
  OrphanScanRun,
  OrphanScanRunWithFiles,
  OrphanScanSettings,
  OrphanScanSettingsUpdate
} from "@/types"

const settingsKey = (instanceId: number) => ["orphan-scan", instanceId, "settings"] as const
const runsKey = (instanceId: number) => ["orphan-scan", instanceId, "runs"] as const

export const orphanScanSettingsUpdateKey = (instanceId: number) => [...settingsKey(instanceId), "update"] as const

export const ORPHAN_SCAN_RUNS_PAGE_SIZE = 5

export function orphanScanSettingsQueryOptions(instanceId: number) {
  return queryOptions({
    queryKey: settingsKey(instanceId),
    queryFn: () => api.getOrphanScanSettings(instanceId),
    staleTime: 30_000,
  })
}

export function orphanScanRunsQueryOptions(instanceId: number, limit?: number) {
  return queryOptions({
    queryKey: [...runsKey(instanceId), limit ?? null],
    queryFn: () => api.listOrphanScanRuns(instanceId, limit !== undefined ? { limit } : {}),
  })
}

export function useOrphanScanSettings(instanceId: number, options?: { enabled?: boolean }) {
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0

  return useQuery({
    ...orphanScanSettingsQueryOptions(instanceId),
    enabled: shouldEnable,
  })
}

export function useUpdateOrphanScanSettings(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: orphanScanSettingsUpdateKey(instanceId),
    mutationFn: (data: OrphanScanSettingsUpdate) =>
      api.updateOrphanScanSettings(instanceId, data),
    onSuccess: (settings: OrphanScanSettings) => {
      queryClient.setQueryData<OrphanScanSettings>(settingsKey(instanceId), settings)
    },
  })
}

export function useToggleOrphanScan(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (enabled: boolean) => api.updateOrphanScanSettings(instanceId, { enabled }),
    onMutate: (enabled) => patchCache<OrphanScanSettings>(queryClient, settingsKey(instanceId), (settings) => ({ ...settings, enabled })),
    onError: (_error, _enabled, rollback) => rollback?.(),
    onSuccess: (settings) => {
      queryClient.setQueryData<OrphanScanSettings>(settingsKey(instanceId), settings)
    },
  })
}

export function useTriggerOrphanScan(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.triggerOrphanScan(instanceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
    },
  })
}

export function useOrphanScanRuns(
  instanceId: number,
  options?: { limit?: number; enabled?: boolean }
) {
  const limit = options?.limit
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0

  useActivityStream(shouldEnable)

  return useQuery({
    ...orphanScanRunsQueryOptions(instanceId, limit),
    enabled: shouldEnable,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      const runs = query.state.data
      if (!runs) {
        return false
      }
      const hasActiveRun = runs.some(
        (run) =>
          run.status === "pending" ||
          run.status === "scanning" ||
          run.status === "deleting"
      )
      return hasActiveRun ? 1_000 : false
    },
  })
}

export function orphanScanRunQueryOptions(instanceId: number, runId: number, page: { limit: number; offset: number }) {
  return queryOptions({
    queryKey: ["orphan-scan", instanceId, "run", runId, page.limit, page.offset],
    queryFn: () => api.getOrphanScanRun(instanceId, runId, page),
  })
}

export const ORPHAN_SCAN_PREVIEW_PAGE_SIZE = 200

export function usePrefetchOrphanScanPreview(instanceId: number) {
  const queryClient = useQueryClient()
  return (runId: number) => {
    void queryClient.prefetchQuery(orphanScanRunQueryOptions(instanceId, runId, { limit: ORPHAN_SCAN_PREVIEW_PAGE_SIZE, offset: 0 }))
  }
}

export function useOrphanScanRun(
  instanceId: number,
  runId: number,
  page: { limit: number; offset: number },
  options?: { enabled?: boolean }
) {
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0

  useActivityStream(shouldEnable)

  return useQuery({
    ...orphanScanRunQueryOptions(instanceId, runId, page),
    enabled: shouldEnable,
    refetchInterval: (query) => {
      const run = query.state.data as OrphanScanRunWithFiles | undefined
      if (!run) {
        return false
      }
      const isActive =
        run.status === "pending" ||
        run.status === "scanning" ||
        run.status === "deleting"
      return isActive ? 1_000 : false
    },
  })
}

export function useOrphanScanRunPaths(run: OrphanScanRun, enabled: boolean) {
  return useQuery({
    queryKey: ["orphan-scan-run-paths", run.instanceId, run.id, run.linkBaseDirCount],
    queryFn: () => api.getOrphanScanRun(run.instanceId, run.id, { limit: 1 }),
    enabled,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    select: ({ scanPaths = [], linkBaseDirs = [] }) => ({ scanPaths, linkBaseDirs }),
  })
}

export function useConfirmOrphanScanDeletion(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (runId: number) => api.confirmOrphanScanDeletion(instanceId, runId),
    onSuccess: (_data, runId) => {
      queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
      queryClient.invalidateQueries({ queryKey: ["orphan-scan", instanceId, "run", runId] })
    },
  })
}

export function useCancelOrphanScanRun(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (runId: number) => api.cancelOrphanScanRun(instanceId, runId),
    onSuccess: (_data, runId) => {
      queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
      queryClient.invalidateQueries({ queryKey: ["orphan-scan", instanceId, "run", runId] })
    },
  })
}

export function useDiscardOrphanScanResults(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (runId: number) => api.cancelOrphanScanRun(instanceId, runId),
    onMutate: (runId) => patchCaches<OrphanScanRun[]>(queryClient, runsKey(instanceId), (runs) =>
      runs.map((run) => run.id === runId ? { ...run, status: "canceled" } : run)
    ),
    onError: (_error, _runId, rollback) => rollback?.(),
    onSettled: (_data, _error, runId) => {
      queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
      queryClient.invalidateQueries({ queryKey: ["orphan-scan", instanceId, "run", runId] })
    },
  })
}

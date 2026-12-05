/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"

import { useActivityStream } from "@/contexts/SyncStreamContext"
import { api } from "@/lib/api"
import type { BackupRun, BackupRunKind, BackupRunsResponse, BackupSettings, RestoreMode, RestorePlan, RestoreResult } from "@/types"

const runsKey = (instanceId: number) => ["instance-backups", instanceId, "runs"] as const

export const deleteBackupRunKey = (instanceId: number) => ["instance-backups", instanceId, "delete"] as const

export function backupSettingsQueryOptions(instanceId: number) {
  return queryOptions({
    queryKey: ["instance-backups", instanceId, "settings"],
    queryFn: () => api.getBackupSettings(instanceId),
    staleTime: 30_000,
  })
}

export const BACKUPS_PER_PAGE = 10

export function backupRunsQueryOptions(instanceId: number, page: { limit?: number; offset?: number } = {}) {
  return queryOptions({
    queryKey: [...runsKey(instanceId), page.limit ?? null, page.offset ?? null],
    queryFn: () => api.listBackupRuns(instanceId, page),
  })
}

export function useBackupSettings(instanceId: number, options?: { enabled?: boolean }) {
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0

  return useQuery({
    ...backupSettingsQueryOptions(instanceId),
    enabled: shouldEnable,
  })
}

export function useUpdateBackupSettings(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: {
      enabled: boolean
      hourlyEnabled: boolean
      dailyEnabled: boolean
      weeklyEnabled: boolean
      monthlyEnabled: boolean
      keepHourly: number
      keepDaily: number
      keepWeekly: number
      keepMonthly: number
      includeCategories: boolean
      includeTags: boolean
      includeSavePaths: boolean
    }) => api.updateBackupSettings(instanceId, data),
    onSuccess: (settings: BackupSettings) => {
      queryClient.setQueryData<BackupSettings>(["instance-backups", instanceId, "settings"], settings)
    },
  })
}

function shiftTotal(total: number | undefined, by: number) {
  return total === undefined ? undefined : total + by
}

function prependRun(queryClient: QueryClient, instanceId: number, run: BackupRun) {
  queryClient.setQueriesData<BackupRunsResponse>(
    {
      queryKey: runsKey(instanceId),
      predicate: (query) => !query.queryKey[4],
    },
    (existing) => {
      if (!existing) {
        return { runs: [run], hasMore: false }
      }
      const filtered = existing.runs.filter(item => item.id !== run.id)
      const added = filtered.length === existing.runs.length ? 1 : 0
      return { ...existing, runs: [run, ...filtered], total: shiftTotal(existing.total, added) }
    }
  )
}

function removeRun(queryClient: QueryClient, instanceId: number, runId: number) {
  queryClient.setQueriesData<BackupRunsResponse>({ queryKey: runsKey(instanceId) }, (existing) => {
    if (!existing) return existing
    const runs = existing.runs.filter((run) => run.id !== runId)
    const removed = existing.runs.length - runs.length
    return { ...existing, runs, total: shiftTotal(existing.total, -removed) }
  })
}

export function useTriggerBackup(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (payload: { kind: BackupRunKind; requestedBy: string }) => api.triggerBackup(instanceId, payload),
    onMutate: async ({ kind, requestedBy }) => {
      await queryClient.cancelQueries({ queryKey: runsKey(instanceId) })
      const queued: BackupRun = { id: -Date.now(), instanceId, kind, status: "pending", requestedBy, requestedAt: new Date().toISOString(), totalBytes: 0, torrentCount: 0 }
      prependRun(queryClient, instanceId, queued)
      return queued.id
    },
    onError: (_error, _payload, queuedId) => {
      if (queuedId !== undefined) removeRun(queryClient, instanceId, queuedId)
    },
    onSuccess: (run: BackupRun, _payload, queuedId) => {
      removeRun(queryClient, instanceId, queuedId)
      prependRun(queryClient, instanceId, run)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: runsKey(instanceId) }),
  })
}

export function useBackupRuns(
  instanceId: number,
  options?: { limit?: number; offset?: number; enabled?: boolean; restoring?: boolean }
) {
  const limit = options?.limit
  const offset = options?.offset
  const restoring = options?.restoring ?? false
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0

  useActivityStream(shouldEnable)

  return useQuery({
    ...backupRunsQueryOptions(instanceId, {
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    }),
    enabled: shouldEnable,
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === instanceId ? previous : undefined,
    refetchInterval: (query) => {
      if (restoring) {
        return 500
      }
      const response = query.state.data as BackupRunsResponse | undefined
      const runs = response?.runs
      if (!runs) {
        return false
      }
      const hasActiveRun = runs.some((run: BackupRun) => run.status === "pending" || run.status === "running")
      return hasActiveRun || response?.restore ? 500 : false
    },
  })
}

export function useBackupManifest(instanceId: number, runId?: number, options?: { enabled?: boolean }) {
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0 && !!runId

  return useQuery({
    queryKey: ["instance-backups", instanceId, "manifest", runId],
    queryFn: () => api.getBackupManifest(instanceId, runId as number),
    enabled: shouldEnable,
  })
}

export function useDeleteBackupRun(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: deleteBackupRunKey(instanceId),
    mutationFn: (runId: number) => api.deleteBackupRun(instanceId, runId),
    onSuccess: async (_data, runId) => {
      await queryClient.cancelQueries({ queryKey: runsKey(instanceId) })
      removeRun(queryClient, instanceId, runId)
      void queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
    },
  })
}

export function useDeleteAllBackupRuns(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.deleteAllBackups(instanceId),
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey: runsKey(instanceId) })
      queryClient.setQueriesData<BackupRunsResponse>({ queryKey: runsKey(instanceId) }, (existing) => existing && { runs: [], hasMore: false, total: existing.total === undefined ? undefined : 0 })
      void queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
    },
  })
}

export function usePreviewRestore(instanceId: number) {
  return useMutation<RestorePlan, Error, { runId: number; mode: RestoreMode; excludeHashes?: string[] }>({
    mutationFn: ({ runId, mode, excludeHashes }) => api.previewRestore(instanceId, runId, { mode, excludeHashes }),
  })
}

export function useExecuteRestore(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation<RestoreResult, Error, { runId: number; mode: RestoreMode; dryRun: boolean; excludeHashes?: string[]; startPaused?: boolean; skipHashCheck?: boolean; autoResumeVerified?: boolean }>({
    mutationFn: ({ runId, mode, dryRun, excludeHashes, startPaused, skipHashCheck, autoResumeVerified }) =>
      api.executeRestore(instanceId, runId, { mode, dryRun, excludeHashes, startPaused, skipHashCheck, autoResumeVerified }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
    },
  })
}

export function useImportBackupManifest(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (manifestFile: File) => api.importBackupManifest(instanceId, manifestFile),
    onSuccess: (run: BackupRun) => {
      queryClient.invalidateQueries({ queryKey: runsKey(instanceId) })
      prependRun(queryClient, instanceId, run)
    },
  })
}

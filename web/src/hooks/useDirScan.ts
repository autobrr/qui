/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"

import { useActivityStream } from "@/contexts/SyncStreamContext"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import type {
  DirScanDirectory,
  DirScanDirectoryCreate,
  DirScanDirectoryUpdate,
  DirScanRun,
  DirScanRunInjection,
  DirScanRunStatus,
  DirScanSettings,
  DirScanSettingsUpdate
} from "@/types"

const ACTIVE_STATUSES: DirScanRunStatus[] = ["queued", "scanning", "searching", "injecting"]

export function isRunActive(run: DirScanRun): boolean {
  return ACTIVE_STATUSES.includes(run.status)
}

export const DIR_SCAN_SETTINGS_KEY = ["dir-scan", "settings"] as const
export const DIR_SCAN_DIRECTORIES_KEY = ["dir-scan", "directories"] as const

export const dirScanSettingsQuery = queryOptions({
  queryKey: DIR_SCAN_SETTINGS_KEY,
  queryFn: () => api.getDirScanSettings(),
  staleTime: 30_000,
})

export const dirScanDirectoriesQuery = queryOptions({
  queryKey: DIR_SCAN_DIRECTORIES_KEY,
  queryFn: () => api.listDirScanDirectories(),
  staleTime: 30_000,
})

export function useDirScanSettings(options?: { enabled?: boolean }) {
  return useQuery({ ...dirScanSettingsQuery, enabled: options?.enabled ?? true })
}

export function useUpdateDirScanSettings() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: DirScanSettingsUpdate) => api.updateDirScanSettings(data),
    onMutate: (data) => patchCache<DirScanSettings>(queryClient, DIR_SCAN_SETTINGS_KEY, (current) => ({ ...current, ...data })),
    onError: (_error, _data, rollback) => {
      rollback?.()
      void queryClient.invalidateQueries({ queryKey: DIR_SCAN_SETTINGS_KEY })
    },
    onSuccess: (settings: DirScanSettings) => {
      queryClient.setQueryData<DirScanSettings>(DIR_SCAN_SETTINGS_KEY, settings)
    },
  })
}

export function useDirScanDirectories(options?: { enabled?: boolean }) {
  return useQuery({ ...dirScanDirectoriesQuery, enabled: options?.enabled ?? true })
}

export function useCreateDirScanDirectory() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: DirScanDirectoryCreate) => api.createDirScanDirectory(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directories"] })
    },
  })
}

export function useUpdateDirScanDirectory(directoryId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: DirScanDirectoryUpdate) =>
      api.updateDirScanDirectory(directoryId, data),
    onSuccess: (directory: DirScanDirectory) => {
      queryClient.setQueryData<DirScanDirectory>(
        ["dir-scan", "directory", directoryId],
        directory
      )
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directories"] })
    },
  })
}

export function useDeleteDirScanDirectory() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (directoryId: number) => api.deleteDirScanDirectory(directoryId),
    onMutate: (directoryId) => patchCache<DirScanDirectory[]>(queryClient, DIR_SCAN_DIRECTORIES_KEY, (directories) => directories.filter((directory) => directory.id !== directoryId)),
    onError: (_error, _directoryId, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: DIR_SCAN_DIRECTORIES_KEY }),
  })
}

export function useResetDirScanFiles(directoryId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.resetDirScanFiles(directoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directory", directoryId, "files"] })
    },
  })
}

export function useRequeueDirScanNoMatch(directoryId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.requeueDirScanNoMatch(directoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directory", directoryId, "files"] })
    },
  })
}

export function useTriggerDirScan(directoryId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.triggerDirScan(directoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directory", directoryId, "status"] })
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directory", directoryId, "runs"] })
    },
  })
}

export function useCancelDirScan(directoryId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.cancelDirScan(directoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directory", directoryId, "status"] })
      queryClient.invalidateQueries({ queryKey: ["dir-scan", "directory", directoryId, "runs"] })
    },
  })
}

export function dirScanStatusQuery(directoryId: number) {
  return queryOptions({
    queryKey: ["dir-scan", "directory", directoryId, "status"],
    queryFn: () => api.getDirScanStatus(directoryId),
    enabled: directoryId > 0,
    refetchInterval: (query) => (query.state.data?.runs.some(isRunActive) ? 1_000 : false),
  })
}

export function useDirScanStatus(directoryId: number, options?: { enabled?: boolean }) {
  const shouldEnable = (options?.enabled ?? true) && directoryId > 0

  useActivityStream(shouldEnable)

  return useQuery({ ...dirScanStatusQuery(directoryId), enabled: shouldEnable })
}

export function useDirScanRunning(): boolean {
  const { data: directories } = useDirScanDirectories()
  return useQueries({
    queries: (directories ?? []).map((directory) => dirScanStatusQuery(directory.id)),
    combine: (results) => results.some((result) => result.data?.runs.some(isRunActive) ?? false),
  })
}

export function useDirScanRuns(
  directoryId: number,
  options?: { limit?: number; enabled?: boolean }
) {
  const limit = options?.limit
  const shouldEnable = (options?.enabled ?? true) && directoryId > 0

  useActivityStream(shouldEnable)

  return useQuery({
    queryKey: ["dir-scan", "directory", directoryId, "runs", limit ?? null],
    queryFn: () =>
      api.listDirScanRuns(directoryId, {
        ...(limit !== undefined ? { limit } : {}),
      }),
    enabled: shouldEnable,
    refetchInterval: (query) => {
      const runs = query.state.data as DirScanRun[] | undefined
      if (!runs) {
        return false
      }
      return runs.some(isRunActive) ? 1_000 : false
    },
  })
}

export function useDirScanRunInjections(
  directoryId: number,
  runId: number,
  options?: { limit?: number; offset?: number; enabled?: boolean; active?: boolean }
) {
  const { limit, offset, enabled, active } = options ?? {}
  const shouldEnable = (enabled ?? true) && directoryId > 0 && runId > 0

  useActivityStream(shouldEnable)

  return useQuery({
    queryKey: ["dir-scan", "directory", directoryId, "run", runId, "injections", { limit, offset }],
    queryFn: () =>
      api.listDirScanRunInjections(directoryId, runId, {
        ...(limit !== undefined ? { limit } : {}),
        ...(offset !== undefined ? { offset } : {}),
      }),
    enabled: shouldEnable,
    refetchInterval: shouldEnable && active ? 2_000 : false,
    placeholderData: (previousData: DirScanRunInjection[] | undefined) => previousData ?? [],
  })
}

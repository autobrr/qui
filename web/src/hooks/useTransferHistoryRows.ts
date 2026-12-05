/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { getBootCacheGeneration, readCachedTransferHistoryStatus, saveCachedTransferHistoryStatus } from "@/lib/boot-cache"
import { HISTORY_WRITE_MS } from "@/lib/statistics"
import { transferHistoryStatusQuery, transferRowsKey, transferRowsQuery } from "@/lib/statistics-queries"
import type { TransferHistoryInstance, TransferHistoryQuery, TransferHistoryRow } from "@/types"
import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { useCallback } from "react"

export interface InstanceRows {
  rows?: TransferHistoryRow[][]
  error?: Error
  failed: UseQueryResult<TransferHistoryRow[]>[]
  pending: boolean
}

function transferQuery(instanceId: number, query: TransferHistoryQuery | undefined) {
  return {
    queryKey: transferRowsKey(instanceId, query),
    queryFn: () => api.getTransferHistory(instanceId, query!),
  }
}

export function useTransferHistoryRows(instances: TransferHistoryInstance[], query: TransferHistoryQuery | undefined): InstanceRows {
  const enabled = query !== undefined
  const combine = useCallback((results: UseQueryResult<TransferHistoryRow[]>[]): InstanceRows => ({
    rows: enabled && results.every(result => result.data) ? results.map(result => result.data!) : undefined,
    error: results.find(result => result.error)?.error ?? undefined,
    failed: results.filter(result => result.error),
    pending: enabled && results.some(result => result.isPending),
  }), [enabled])
  return useQueries({
    queries: instances.map(instance => ({ ...transferQuery(instance.instanceId, query), enabled })),
    combine,
  })
}

export function usePrefetchTransferHistoryRows() {
  const queryClient = useQueryClient()
  return useCallback((instances: TransferHistoryInstance[], query: TransferHistoryQuery) => {
    for (const instance of instances) {
      void queryClient.prefetchQuery(transferRowsQuery(instance.instanceId, query))
    }
  }, [queryClient])
}

export function useTransferHistoryStatus() {
  const { queryKey, queryFn } = transferHistoryStatusQuery()
  return useQuery({
    queryKey,
    queryFn: async () => {
      const generation = getBootCacheGeneration()
      const data = await queryFn()
      saveCachedTransferHistoryStatus(data, generation)
      return data
    },
    initialData: () => readCachedTransferHistoryStatus(),
    initialDataUpdatedAt: 0,
    refetchInterval: HISTORY_WRITE_MS,
  })
}

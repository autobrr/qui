/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient, QueryKey } from "@tanstack/react-query"

export type Rollback = () => void

export async function patchCache<T>(queryClient: QueryClient, queryKey: QueryKey, patch: (current: T) => T): Promise<Rollback> {
  await queryClient.cancelQueries({ queryKey, exact: true })
  const previous = queryClient.getQueryData<T>(queryKey)
  if (previous === undefined || previous === null) return () => {}
  const wasBootSnapshot = queryClient.getQueryState(queryKey)?.dataUpdatedAt === 0
  const bootOption = wasBootSnapshot ? { updatedAt: 0 } : undefined
  queryClient.setQueryData<T>(queryKey, patch(previous), bootOption)
  return () => {
    const currentUpdatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt
    if (wasBootSnapshot && currentUpdatedAt !== undefined && currentUpdatedAt !== 0) return
    queryClient.setQueryData<T>(queryKey, previous, bootOption)
  }
}

export async function patchCaches<T>(queryClient: QueryClient, queryKey: QueryKey, patch: (current: T) => T): Promise<Rollback> {
  await queryClient.cancelQueries({ queryKey })
  const previous = queryClient.getQueriesData<T>({ queryKey }).flatMap(([key, data]) =>
    data === undefined || data === null ? [] : [{ key, data, wasBootSnapshot: queryClient.getQueryState(key)?.dataUpdatedAt === 0 }]
  )
  for (const { key, data, wasBootSnapshot } of previous) {
    queryClient.setQueryData<T>(key, patch(data), wasBootSnapshot ? { updatedAt: 0 } : undefined)
  }
  return () => {
    for (const { key, data, wasBootSnapshot } of previous) {
      const currentUpdatedAt = queryClient.getQueryState(key)?.dataUpdatedAt
      if (wasBootSnapshot && currentUpdatedAt !== undefined && currentUpdatedAt !== 0) continue
      queryClient.setQueryData<T>(key, data, wasBootSnapshot ? { updatedAt: 0 } : undefined)
    }
  }
}

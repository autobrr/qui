/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient, QueryKey } from "@tanstack/react-query"

export type Rollback = () => void

export async function patchCache<T>(queryClient: QueryClient, queryKey: QueryKey, patch: (current: T) => T): Promise<Rollback> {
  await queryClient.cancelQueries({ queryKey, exact: true })
  const previous = queryClient.getQueryData<T>(queryKey)
  if (previous === undefined) return () => {}
  queryClient.setQueryData<T>(queryKey, patch(previous))
  return () => queryClient.setQueryData<T>(queryKey, previous)
}

export async function patchCaches<T>(queryClient: QueryClient, queryKey: QueryKey, patch: (current: T) => T): Promise<Rollback> {
  await queryClient.cancelQueries({ queryKey })
  const previous = queryClient.getQueriesData<T>({ queryKey })
  for (const [key, data] of previous) {
    if (data !== undefined) queryClient.setQueryData<T>(key, patch(data))
  }
  return () => {
    for (const [key, data] of previous) queryClient.setQueryData<T>(key, data)
  }
}

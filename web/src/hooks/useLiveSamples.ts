/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { getBootCacheGeneration, readCachedLiveSamples, saveCachedLiveSamples } from "@/lib/boot-cache"
import { LIVE_SLOT_MS } from "@/lib/dashboard-overview"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

export function liveSamplesQuery() {
  return {
    queryKey: ["live-samples"],
    queryFn: async () => {
      const generation = getBootCacheGeneration()
      const data = await api.getLiveSamples()
      saveCachedLiveSamples(data, generation)
      return data
    },
    staleTime: LIVE_SLOT_MS,
  }
}

export function useLiveSamples(enabled: boolean) {
  return useQuery({
    ...liveSamplesQuery(),
    enabled,
    initialData: () => readCachedLiveSamples(),
    initialDataUpdatedAt: 0,
    staleTime: 0,
    refetchInterval: LIVE_SLOT_MS,
    refetchOnWindowFocus: true,
  })
}

export function usePrefetchLiveSamples() {
  const queryClient = useQueryClient()
  return useCallback(() => void queryClient.prefetchQuery(liveSamplesQuery()), [queryClient])
}

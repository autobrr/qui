/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api"
import { WARM_STALE_MS } from "@/lib/query-client"
import type { AppPreferences, PreferenceField } from "@/types"

interface UseInstancePreferencesOptions {
  enabled?: boolean
}

export const valuesOf = (fields: PreferenceField[]) => Object.fromEntries(fields.map(field => [field.key, field.value]))

const preferencesOf = (fields: PreferenceField[]) => valuesOf(fields) as unknown as AppPreferences

export const instancePreferencesQuery = (instanceId: number) => ({
  queryKey: ["instance-preferences", instanceId] as const,
  queryFn: async () => preferencesOf(await api.getInstancePreferenceView(instanceId)),
  gcTime: 1800000,
})

export function warmAddTorrent(queryClient: QueryClient, instanceId: number) {
  void queryClient.prefetchQuery({ ...instancePreferencesQuery(instanceId), staleTime: WARM_STALE_MS })
}

export function useInstancePreferences(
  instanceId: number | undefined,
  options: UseInstancePreferencesOptions = {}
) {
  const { enabled = true } = options
  const queryClient = useQueryClient()
  const query = instancePreferencesQuery(instanceId ?? 0)
  const queryKey = query.queryKey

  const { data: preferences } = useQuery({
    ...query,
    enabled: enabled && instanceId !== undefined && instanceId > 0,
  })

  const updateMutation = useMutation<
    AppPreferences,
    Error,
    Partial<AppPreferences>,
    { previousPreferences?: AppPreferences }
  >({
    mutationFn: async (partialPreferences: Partial<AppPreferences>) => {
      if (instanceId === undefined) throw new Error("No instance ID")
      return preferencesOf(await api.updateInstancePreferences(instanceId, partialPreferences))
    },
    onMutate: async (newPreferences) => {
      await queryClient.cancelQueries({ queryKey })

      const previousPreferences = queryClient.getQueryData<AppPreferences>(queryKey)
      if (previousPreferences) {
        queryClient.setQueryData(queryKey, { ...previousPreferences, ...newPreferences })
      }

      return { previousPreferences }
    },
    onError: (_err, _newPreferences, context) => {
      if (context?.previousPreferences) {
        queryClient.setQueryData(queryKey, context.previousPreferences)
      }
    },
    onSuccess: (updatedPreferences) => {
      queryClient.setQueryData(queryKey, updatedPreferences)
    },
  })

  return {
    preferences,
    updatePreferences: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,
  }
}

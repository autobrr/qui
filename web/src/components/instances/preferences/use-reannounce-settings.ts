/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query"

import { instanceTrackersQueryOptions } from "@/hooks/useInstanceTrackers"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import type { Instance, InstanceFormData, InstanceReannounceSettings, InstanceResponse } from "@/types"

const instancesKey = ["instances"] as const

const reannounceKey = ["instances", "reannounce"] as const
export const reannounceToggleKey = [...reannounceKey, "toggle"] as const
export const reannounceSaveKey = [...reannounceKey, "save"] as const

export interface ReannounceSave {
  id: number
  instance: Instance
  settings: InstanceReannounceSettings
}

export function reannounceCategoriesQueryOptions(instanceId: number) {
  return {
    queryKey: ["instance-categories", instanceId],
    queryFn: () => api.getCategories(instanceId),
    staleTime: 1000 * 60 * 5,
  }
}

export function reannounceTagsQueryOptions(instanceId: number) {
  return {
    queryKey: ["instance-tags", instanceId],
    queryFn: () => api.getTags(instanceId),
    staleTime: 1000 * 60 * 5,
  }
}

export function prefetchReannounceScope(queryClient: QueryClient, instanceId: number) {
  void queryClient.prefetchQuery(reannounceCategoriesQueryOptions(instanceId))
  void queryClient.prefetchQuery(reannounceTagsQueryOptions(instanceId))
  void queryClient.prefetchQuery(instanceTrackersQueryOptions(instanceId))
}

function toPayload({ instance, settings }: ReannounceSave): Partial<InstanceFormData> {
  return {
    name: instance.name,
    host: instance.host,
    username: instance.username,
    tlsSkipVerify: instance.tlsSkipVerify,
    reannounceSettings: settings,
    ...(instance.basicUsername !== undefined ? { basicUsername: instance.basicUsername } : {}),
  }
}

function patchInstance(queryClient: QueryClient, id: number, patch: (instance: InstanceResponse) => InstanceResponse) {
  queryClient.setQueryData<InstanceResponse[]>(instancesKey, (instances) => instances?.map((instance) => instance.id === id ? patch(instance) : instance))
}

function useSaved() {
  const queryClient = useQueryClient()
  return {
    onSuccess: (updated: InstanceResponse) => {
      patchInstance(queryClient, updated.id, (instance) => ({ ...updated, connected: instance.connected }))
      api.testConnection(updated.id).then(
        (status) => patchInstance(queryClient, updated.id, (instance) => ({ ...instance, connected: status.connected })),
        () => undefined
      )
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: reannounceKey }) <= 1) void queryClient.invalidateQueries({ queryKey: instancesKey })
    },
  }
}

export function useToggleReannounce() {
  const queryClient = useQueryClient()
  const saved = useSaved()

  return useMutation({
    mutationKey: reannounceToggleKey,
    mutationFn: (save: ReannounceSave) => api.updateInstance(save.id, toPayload(save)),
    onMutate: (save) => patchCache<InstanceResponse[]>(queryClient, instancesKey, (instances) =>
      instances.map((instance) => instance.id === save.id ? { ...instance, reannounceSettings: save.settings } : instance)
    ),
    onError: (_error, _save, rollback) => rollback?.(),
    ...saved,
  })
}

export function useSaveReannounceSettings() {
  const saved = useSaved()

  return useMutation({
    mutationKey: reannounceSaveKey,
    mutationFn: (save: ReannounceSave) => api.updateInstance(save.id, toPayload(save)),
    ...saved,
  })
}

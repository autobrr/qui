/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { crossSeedRoutesKey } from "@/hooks/useCrossSeedRoutes"
import { api } from "@/lib/api"
import { getBootCacheGeneration, readCachedInstances, saveCachedInstances } from "@/lib/boot-cache"
import { formatErrorMessage } from "@/lib/format-error-message"
import { connectionTestReason, markInstanceConnected } from "@/lib/instances"
import { patchCache } from "@/lib/optimistic"
import type { InstanceFormData, InstanceResponse } from "@/types"
import { queryOptions, useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query"
import i18n from "@/i18n"
import { toast } from "sonner"

export const instancesKey = ["instances"] as const
export const instanceStatusKey = ["instances", "status"] as const
export const instanceTestKey = ["instances", "test"] as const

export const instancesQuery = queryOptions({
  queryKey: instancesKey,
  queryFn: async () => {
    const generation = getBootCacheGeneration()
    const data = await api.getInstances()
    saveCachedInstances(data, generation)
    return data
  },
  initialData: () => readCachedInstances(),
  initialDataUpdatedAt: 0,
})

interface ConnectionTest {
  id: number
  announce: "always" | "failure"
}

const checkingOf = (variables: unknown) => typeof variables === "object" && variables !== null && "id" in variables && typeof variables.id === "number" ? variables.id : undefined

export function useInstancesChecking(): ReadonlySet<number> {
  const testing = useMutationState({ filters: { mutationKey: instanceTestKey, status: "pending" }, select: (mutation) => checkingOf(mutation.state.variables) })
  const toggling = useMutationState({ filters: { mutationKey: instanceStatusKey, status: "pending" }, select: (mutation) => checkingOf(mutation.state.variables) })
  return new Set([...testing, ...toggling].filter((id) => id !== undefined))
}

export function useInstances() {
  const queryClient = useQueryClient()
  const t = (key: string) => i18n.t(key, { ns: "instances" })

  const { data: instances, dataUpdatedAt, isLoading, isFetching, error, refetch } = useQuery({ ...instancesQuery, refetchInterval: 2 * 60 * 1000 })
  const isBootSnapshot = Boolean(instances && dataUpdatedAt === 0)
  const preserveBootTimestamp = () =>
    queryClient.getQueryState(instancesKey)?.dataUpdatedAt === 0 ? { updatedAt: 0 } : undefined

  const writeConnected = async (id: number, connected: boolean) => {
    await queryClient.cancelQueries({ queryKey: instancesKey, exact: true })
    queryClient.setQueryData<InstanceResponse[]>(
      instancesKey,
      (old) => old && markInstanceConnected(old, id, connected),
      preserveBootTimestamp()
    )
  }

  const testMutation = useMutation<{ connected: boolean; message: string }, Error, ConnectionTest>({
    mutationKey: instanceTestKey,
    mutationFn: ({ id }) => api.testConnection(id),
    onSuccess: async (result, { id, announce }) => {
      await writeConnected(id, result.connected)
      const reason = connectionTestReason(result)
      if (!result.connected) {
        toast.error(t("card.toast.testFailedTitle"), { description: reason ? formatErrorMessage(reason) : t("card.toast.testFailedDescription") })
      } else if (announce === "always") {
        toast.success(t("card.toast.testSuccessTitle"), { description: t("card.toast.testSuccessDescription") })
      }
    },
    onError: async (testError, { id }) => {
      await writeConnected(id, false)
      toast.error(t("card.toast.testFailedTitle"), { description: formatErrorMessage(testError.message) })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: instancesKey }),
  })

  const checkConnection = (instance: InstanceResponse, announce: ConnectionTest["announce"]) => {
    if (instance.isActive) testMutation.mutate({ id: instance.id, announce })
  }

  const createMutation = useMutation({
    mutationFn: (data: InstanceFormData) => api.createInstance(data),
    onSuccess: (newInstance) => {
      const bootOption = preserveBootTimestamp()
      const hadExistingRows = (queryClient.getQueryData<InstanceResponse[]>(instancesKey)?.length ?? 0) > 0
      queryClient.setQueryData<InstanceResponse[]>(
        instancesKey,
        (old) => [...(old ?? []).filter(i => i.id !== newInstance.id), newInstance],
        hadExistingRows ? bootOption : undefined
      )
      if (hadExistingRows && bootOption) {
        void queryClient.invalidateQueries({ queryKey: instancesKey })
      }
      checkConnection(newInstance, "always")
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: {
      id: number
      data: Partial<InstanceFormData>
    }) => api.updateInstance(id, data),
    onSuccess: (updatedInstance) => {
      const bootOption = preserveBootTimestamp()
      const hadOtherRows = queryClient.getQueryData<InstanceResponse[]>(instancesKey)?.some(i => i.id !== updatedInstance.id) ?? false
      queryClient.setQueryData<InstanceResponse[]>(instancesKey, (old) => {
        if (!old) return [updatedInstance]
        return old.map(i => i.id === updatedInstance.id ? { ...updatedInstance, connected: i.connected } : i)
      }, hadOtherRows ? bootOption : undefined)
      checkConnection(updatedInstance, "failure")
    },
  })

  const statusMutation = useMutation<InstanceResponse, Error, { id: number; isActive: boolean }, { previousInstances?: InstanceResponse[]; wasBootSnapshot: boolean }>({
    mutationKey: instanceStatusKey,
    mutationFn: ({ id, isActive }) => api.updateInstanceStatus(id, isActive),
    onMutate: async ({ id, isActive }) => {
      await queryClient.cancelQueries({ queryKey: instancesKey })
      const previousInstances = queryClient.getQueryData<InstanceResponse[]>(instancesKey)
      const wasBootSnapshot = queryClient.getQueryState(instancesKey)?.dataUpdatedAt === 0

      if (previousInstances) {
        queryClient.setQueryData<InstanceResponse[]>(instancesKey, previousInstances.map(instance =>
          instance.id === id? {
            ...instance,
            isActive,
            connected: false,
            connectionStatus: isActive ? "" : "disabled",
          }: instance
        ), wasBootSnapshot ? { updatedAt: 0 } : undefined)
      }

      return { previousInstances, wasBootSnapshot }
    },
    onError: (_error, _variables, context) => {
      if (context?.previousInstances) {
        const currentUpdatedAt = queryClient.getQueryState(instancesKey)?.dataUpdatedAt
        if (context.wasBootSnapshot && currentUpdatedAt !== undefined && currentUpdatedAt !== 0) return
        queryClient.setQueryData(instancesKey, context.previousInstances, context.wasBootSnapshot ? { updatedAt: 0 } : undefined)
      }
    },
    onSuccess: (updatedInstance) => {
      queryClient.setQueryData<InstanceResponse[]>(instancesKey, (cached) => {
        if (!cached) return [updatedInstance]
        return cached.map(instance => instance.id === updatedInstance.id ? updatedInstance : instance)
      }, preserveBootTimestamp())
      checkConnection(updatedInstance, "failure")
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: instancesKey })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async ({ id, deleteHistory }: { id: number; name: string; deleteHistory?: boolean }) => {
      await api.deleteInstance(id)
      if (deleteHistory) {
        try {
          await api.deleteTransferHistory({ instanceId: id })
        } catch (historyError) {
          return { historyError }
        }
      }
      return { historyError: undefined }
    },
    onSuccess: async ({ historyError }, { id }) => {
      await patchCache<InstanceResponse[]>(queryClient, instancesKey, (cached) => cached.filter(instance => instance.id !== id))
      queryClient.invalidateQueries({ queryKey: instancesKey })
      queryClient.invalidateQueries({ queryKey: crossSeedRoutesKey })
      queryClient.invalidateQueries({ queryKey: ["transfer-history"] })
      if (historyError) {
        toast.error(t("deleteHistory.failed"), {
          description: historyError instanceof Error ? historyError.message : undefined,
        })
      }
    },
  })

  const reorderMutation = useMutation<InstanceResponse[], Error, number[], { previousInstances?: InstanceResponse[]; wasBootSnapshot: boolean }>({
    mutationFn: (instanceIds: number[]) => api.reorderInstances(instanceIds),
    onMutate: async (instanceIds) => {
      await queryClient.cancelQueries({ queryKey: instancesKey })

      const previousInstances = queryClient.getQueryData<InstanceResponse[]>(instancesKey)
      const wasBootSnapshot = queryClient.getQueryState(instancesKey)?.dataUpdatedAt === 0
      if (previousInstances) {
        const instanceMap = new Map(previousInstances.map(instance => [instance.id, instance]))
        const reorderedInstances = instanceIds
          .map((id, index) => {
            const instance = instanceMap.get(id)
            if (!instance) return null
            return { ...instance, sortOrder: index }
          })
          .filter((instance): instance is InstanceResponse => instance !== null)

        if (reorderedInstances.length === previousInstances.length) {
          queryClient.setQueryData<InstanceResponse[]>(instancesKey, reorderedInstances, wasBootSnapshot ? { updatedAt: 0 } : undefined)
        }
      }

      return { previousInstances, wasBootSnapshot }
    },
    onError: (_error, _instanceIds, context) => {
      if (context?.previousInstances) {
        const currentUpdatedAt = queryClient.getQueryState(instancesKey)?.dataUpdatedAt
        if (context.wasBootSnapshot && currentUpdatedAt !== undefined && currentUpdatedAt !== 0) return
        queryClient.setQueryData(instancesKey, context.previousInstances, context.wasBootSnapshot ? { updatedAt: 0 } : undefined)
      }
    },
    onSuccess: (data) => {
      queryClient.setQueryData<InstanceResponse[]>(instancesKey, data)
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: instancesKey })
    },
  })

  const updatingStatusId = statusMutation.isPending? statusMutation.variables?.id ?? null: null

  return {
    instances,
    isBootSnapshot,
    isLoading,
    isFetching,
    error,
    refetch,
    createInstance: createMutation.mutate,
    updateInstance: updateMutation.mutate,
    deleteInstance: deleteMutation.mutate,
    testConnection: (id: number) => testMutation.mutate({ id, announce: "always" }),
    isCreating: createMutation.isPending,
    isUpdating: updateMutation.isPending,
    isDeleting: deleteMutation.isPending,
    reorderInstances: reorderMutation.mutate,
    reorderInstancesAsync: reorderMutation.mutateAsync,
    isReordering: reorderMutation.isPending,
    setInstanceStatus: statusMutation.mutate,
    isUpdatingStatus: statusMutation.isPending,
    updatingStatusId,
  }
}

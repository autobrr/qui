/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import type { TrackerCustomization, TrackerCustomizationInput } from "@/types"
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const QUERY_KEY = ["tracker-customizations"]
const UPDATE_KEY = ["tracker-customizations", "update"]

export const trackerCustomizationsQuery = queryOptions({
  queryKey: QUERY_KEY,
  queryFn: () => api.listTrackerCustomizations(),
  staleTime: 30000,
  gcTime: 300000,
})

let nextTemporaryId = -1
const latestUpdates = new Map<number, symbol>()

export function useTrackerCustomizations() {
  return useQuery(trackerCustomizationsQuery)
}

export function useCreateTrackerCustomization() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: TrackerCustomizationInput) => api.createTrackerCustomization(data),
    onMutate: async (data) => {
      const temporaryId = nextTemporaryId--
      const rollback = await patchCache<TrackerCustomization[]>(queryClient, QUERY_KEY, (list) => [
        ...list,
        { id: temporaryId, displayName: data.displayName, domains: data.domains, createdAt: "", updatedAt: "" },
      ])
      return { rollback, temporaryId }
    },
    onSuccess: (created, _data, context) => {
      queryClient.setQueryData<TrackerCustomization[]>(QUERY_KEY, (old) => old?.map((c) => c.id === context.temporaryId ? created : c))
    },
    onError: (error, _data, context) => {
      context?.rollback()
      console.error("[TrackerCustomization] Create failed:", error)
      toast.error(t("trackerCustomizations.toasts.createFailed"))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    },
  })
}

export function useUpdateTrackerCustomization() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()

  return useMutation({
    scope: { id: "tracker-customizations-update" },
    mutationKey: UPDATE_KEY,
    mutationFn: ({ id, data }: { id: number; data: TrackerCustomizationInput }) =>
      api.updateTrackerCustomization(id, data),
    onMutate: async ({ id, data }) => {
      const update = Symbol(`tracker-customization-${id}`)
      latestUpdates.set(id, update)
      await queryClient.cancelQueries({ queryKey: QUERY_KEY, exact: true })
      const before = queryClient.getQueryData<TrackerCustomization[]>(QUERY_KEY)?.find((c) => c.id === id)
      queryClient.setQueryData<TrackerCustomization[]>(QUERY_KEY, (list) => list?.map((c) => c.id === id ? { ...c, ...data } : c))
      return () => {
        if (!before || latestUpdates.get(id) !== update) return
        queryClient.setQueryData<TrackerCustomization[]>(QUERY_KEY, (list) => list?.map((c) => c.id === id ? before : c))
      }
    },
    onSuccess: (updated) => {
      if (queryClient.isMutating({ mutationKey: UPDATE_KEY }) > 1) return
      queryClient.setQueryData<TrackerCustomization[]>(QUERY_KEY, (old) => old?.map((c) => c.id === updated.id ? updated : c))
    },
    onError: (error, _variables, rollback) => {
      rollback?.()
      console.error("[TrackerCustomization] Update failed:", error)
      toast.error(t("trackerCustomizations.toasts.updateFailed"))
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: UPDATE_KEY }) > 1) return
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    },
  })
}

export function useDeleteTrackerCustomization() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: number) => api.deleteTrackerCustomization(id),
    onMutate: (id) => patchCache<TrackerCustomization[]>(queryClient, QUERY_KEY, (list) => list.filter((c) => c.id !== id)),
    onError: (error, _id, rollback) => {
      rollback?.()
      console.error("[TrackerCustomization] Delete failed:", error)
      toast.error(t("trackerCustomizations.toasts.deleteFailed"))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    },
  })
}

export interface TrackerCustomizationEntry {
  displayName: string
  domains: string[]
  id: number
}

export interface TrackerCustomizationMaps {
  domainToCustomization: Map<string, TrackerCustomizationEntry>
  secondaryDomains: Set<string>
}

export function buildTrackerCustomizationMaps(customizations?: TrackerCustomization[] | null): TrackerCustomizationMaps {
  const domainToCustomization = new Map<string, TrackerCustomizationEntry>()
  const secondaryDomains = new Set<string>()

  for (const custom of customizations ?? []) {
    const domains: string[] = []
    const seen = new Set<string>()
    for (const rawDomain of custom.domains) {
      const normalized = rawDomain.trim().toLowerCase()
      if (!normalized) continue
      if (seen.has(normalized)) continue
      seen.add(normalized)
      domains.push(normalized)
    }
    if (domains.length === 0) continue

    for (let i = 0; i < domains.length; i++) {
      const domain = domains[i]
      domainToCustomization.set(domain, {
        displayName: custom.displayName,
        domains,
        id: custom.id,
      })
      if (i > 0) {
        secondaryDomains.add(domain)
      }
    }
  }

  return { domainToCustomization, secondaryDomains }
}

export function trackerGroupKey(tracker: string, domainToCustomization: Map<string, TrackerCustomizationEntry>): string {
  const lowerTracker = tracker.toLowerCase()
  const customization = domainToCustomization.get(lowerTracker)
  return customization ? `custom:${customization.id}` : lowerTracker
}

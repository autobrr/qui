/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { patchCache, type Rollback } from "@/lib/optimistic"
import type { FilterView, FilterViewInput } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export const FILTER_VIEWS_KEY = ["filter-views"]

let nextTemporaryId = -1

export function useFilterViews() {
  return useQuery<FilterView[]>({
    queryKey: FILTER_VIEWS_KEY,
    queryFn: () => api.listFilterViews(),
    staleTime: 30000,
  })
}

export function useCreateFilterView() {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()

  return useMutation<FilterView, Error, FilterViewInput, Rollback>({
    mutationFn: (data) => api.createFilterView(data),
    onMutate: (data) => {
      const now = new Date().toISOString()
      const draft: FilterView = { id: nextTemporaryId--, name: data.name, filters: data.filters, createdAt: now, updatedAt: now }
      return patchCache<FilterView[]>(queryClient, FILTER_VIEWS_KEY, views => [...views, draft])
    },
    onError: (error, _data, rollback) => {
      rollback?.()
      console.error("[FilterViews] Create failed:", error)
      toast.error(t("filterSidebar.views.toasts.createFailed"), { description: error.message })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: FILTER_VIEWS_KEY })
    },
  })
}

export function useUpdateFilterView() {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()

  return useMutation<FilterView, Error, { id: number; data: FilterViewInput }, Rollback>({
    mutationFn: ({ id, data }) => api.updateFilterView(id, data),
    onMutate: ({ id, data }) => patchCache<FilterView[]>(
      queryClient,
      FILTER_VIEWS_KEY,
      views => views.map(view => view.id === id ? { ...view, name: data.name, filters: data.filters } : view)
    ),
    onError: (error, _variables, rollback) => {
      rollback?.()
      console.error("[FilterViews] Update failed:", error)
      toast.error(t("filterSidebar.views.toasts.updateFailed"), { description: error.message })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: FILTER_VIEWS_KEY })
    },
  })
}

export function useDeleteFilterView() {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()

  return useMutation<unknown, Error, number, Rollback>({
    mutationFn: (id) => api.deleteFilterView(id),
    onMutate: (id) => patchCache<FilterView[]>(queryClient, FILTER_VIEWS_KEY, views => views.filter(view => view.id !== id)),
    onError: (error, _id, rollback) => {
      rollback?.()
      console.error("[FilterViews] Delete failed:", error)
      toast.error(t("filterSidebar.views.toasts.deleteFailed"), { description: error.message })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: FILTER_VIEWS_KEY })
    },
  })
}

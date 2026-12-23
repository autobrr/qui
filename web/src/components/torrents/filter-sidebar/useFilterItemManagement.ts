/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useInstancesSupport } from "@/hooks/useInstanceCapabilities"
import { useInstances } from "@/hooks/useInstances"
import { api } from "@/lib/api"
import type { Category, TrackerAddress } from "@/types"
import { useMutation } from "@tanstack/react-query"
import { useCallback, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { TrackerURLOption } from "../TorrentDialogs"

export interface TrackerURLProgress {
  done: number
  total: number
}

export interface FilterItemManagementInput {
  instanceId: number
  instanceIds?: number[]
  readOnly?: boolean
  subcategoriesEnabled: boolean
  categories: Record<string, Category>
  hasReceivedCategoriesData?: boolean
  tags: string[]
  torrentCounts?: Record<string, number>
}

export interface FilterItemDialogsProps {
  instanceId: number
  isReadOnly: boolean
  supportsTrackerEditing: boolean
  categories: Record<string, Category>
  tags: string[]
  torrentCounts?: Record<string, number>
  showCreateTagDialog: boolean
  setShowCreateTagDialog: (open: boolean) => void
  showDeleteTagDialog: boolean
  setShowDeleteTagDialog: (open: boolean) => void
  tagToDelete: string
  showDeleteUnusedTagsDialog: boolean
  setShowDeleteUnusedTagsDialog: (open: boolean) => void
  showCreateCategoryDialog: boolean
  setShowCreateCategoryDialog: (open: boolean) => void
  parentCategoryForNew?: string
  clearParentCategoryForNew: () => void
  categoryToEdit: Category | null
  showEditCategoryDialog: boolean
  setShowEditCategoryDialog: (open: boolean) => void
  categoryToDelete: string
  showDeleteCategoryDialog: boolean
  setShowDeleteCategoryDialog: (open: boolean) => void
  showDeleteEmptyCategoriesDialog: boolean
  setShowDeleteEmptyCategoriesDialog: (open: boolean) => void
  showEditTrackerDialog: boolean
  onEditTrackerOpenChange: (open: boolean) => void
  trackerToEdit: string
  trackerURLs: TrackerURLOption[]
  loadingTrackerURLs: boolean
  onConfirmEditTracker: (oldURL: string, newURL: string) => void
  isEditingTracker: boolean
  onConvertHttpToHttps: () => Promise<void>
  convertProgress: TrackerURLProgress | null
}

export function useFilterItemManagement({
  instanceId,
  instanceIds,
  readOnly = false,
  subcategoriesEnabled,
  categories,
  hasReceivedCategoriesData = true,
  tags,
  torrentCounts,
}: FilterItemManagementInput) {
  const { t } = useTranslation("torrents")
  const isReadOnly = readOnly || instanceId <= 0
  const isConcreteInstanceScope = instanceId > 0
  const { instances } = useInstances()
  const instanceMeta = instances?.find(instance => instance.id === instanceId)
  const isInstanceActive = !isConcreteInstanceScope || (instanceMeta?.isActive ?? true)
  const supportsTrackerEditing = useInstancesSupport(
    isConcreteInstanceScope ? (isReadOnly || !isInstanceActive ? [] : [instanceId]) : instanceIds,
    "supportsTrackerEditing"
  )

  const [showCreateTagDialog, setShowCreateTagDialog] = useState(false)
  const [showDeleteTagDialog, setShowDeleteTagDialog] = useState(false)
  const [showDeleteUnusedTagsDialog, setShowDeleteUnusedTagsDialog] = useState(false)
  const [tagToDelete, setTagToDelete] = useState("")

  const [showCreateCategoryDialog, setShowCreateCategoryDialog] = useState(false)
  const [showEditCategoryDialog, setShowEditCategoryDialog] = useState(false)
  const [showDeleteCategoryDialog, setShowDeleteCategoryDialog] = useState(false)
  const [showDeleteEmptyCategoriesDialog, setShowDeleteEmptyCategoriesDialog] = useState(false)
  const [categoryToEdit, setCategoryToEdit] = useState<Category | null>(null)
  const [categoryToDelete, setCategoryToDelete] = useState("")
  const [parentCategoryForNew, setParentCategoryForNew] = useState<string | undefined>(undefined)

  const [showEditTrackerDialog, setShowEditTrackerDialog] = useState(false)
  const [trackerToEdit, setTrackerToEdit] = useState("")
  const [trackerURLs, setTrackerURLs] = useState<TrackerURLOption[]>([])
  const [loadingTrackerURLs, setLoadingTrackerURLs] = useState(false)
  const [convertProgress, setConvertProgress] = useState<TrackerURLProgress | null>(null)
  const trackerURLScanRun = useRef(0)

  const hasEmptyCategories = useMemo(() => {
    if (!hasReceivedCategoriesData || !torrentCounts) {
      return false
    }
    return Object.keys(categories).some(categoryName => (torrentCounts[`category:${categoryName}`] || 0) === 0)
  }, [categories, hasReceivedCategoriesData, torrentCounts])

  const fetchTrackerURLs = useCallback(async (trackerDomain: string) => {
    const run = ++trackerURLScanRun.current
    setTrackerURLs([])
    setLoadingTrackerURLs(true)

    try {
      const counts = new Map<TrackerAddress, number>()
      let partialFailure = false
      if (isConcreteInstanceScope) {
        const entries = await api.getTrackerURLs(instanceId, trackerDomain)
        if (run !== trackerURLScanRun.current) return
        for (const entry of entries) {
          counts.set(entry.url, (counts.get(entry.url) ?? 0) + entry.count)
        }
      } else {
        const scopeIds = instanceIds ?? instances?.filter(instance => instance.isActive).map(instance => instance.id) ?? []
        const perInstance = await Promise.all(scopeIds.map(id =>
          api.getTrackerURLs(id, trackerDomain).catch(() => {
            partialFailure = true
            return []
          })
        ))
        if (run !== trackerURLScanRun.current) return
        if (partialFailure) {
          toast.error(t("filterSidebar.toast.fetchTrackerUrlsFailed"))
        }
        for (const entries of perInstance) {
          for (const entry of entries) {
            counts.set(entry.url, (counts.get(entry.url) ?? 0) + entry.count)
          }
        }
      }

      setTrackerURLs(
        Array.from(counts.keys())
          .sort()
          .map((url) => ({ url, count: partialFailure ? undefined : counts.get(url) }))
      )
    } catch (error) {
      if (run !== trackerURLScanRun.current) return
      console.error("Failed to fetch tracker URLs:", error)
      toast.error(t("filterSidebar.toast.fetchTrackerUrlsFailed"))
    } finally {
      if (run === trackerURLScanRun.current) {
        setLoadingTrackerURLs(false)
      }
    }
  }, [instanceId, instanceIds, instances, isConcreteInstanceScope, t])

  const editTrackersMutation = useMutation({
    mutationFn: async ({ oldURL, newURL, tracker }: { oldURL: string; newURL: string; tracker: string }) => {
      await api.bulkAction(instanceId, {
        hashes: [],
        action: "editTrackers",
        trackerOldURL: oldURL,
        trackerNewURL: newURL,
        selectAll: true,
        instanceIds,
        filters: {
          status: [],
          excludeStatus: [],
          categories: [],
          excludeCategories: [],
          tags: [],
          excludeTags: [],
          trackers: [tracker],
          excludeTrackers: [],
          expr: "",
        },
      })
    },
    onSuccess: () => {
      toast.success(t("filterSidebar.toast.trackerUpdated"))
      setShowEditTrackerDialog(false)
      setTrackerURLs([])
    },
    onError: (error: Error) => {
      toast.error(t("filterSidebar.toast.updateTrackerFailed"), {
        description: error.message,
      })
    },
  })

  const handleConvertHttpToHttps = useCallback(async () => {
    const allURLs = trackerURLs.map((entry) => entry.url)
    const httpUrls = allURLs.filter((url) => url.startsWith("http://"))
    if (httpUrls.length === 0) return
    const isIncompleteList = trackerURLs.some((entry) => entry.count === undefined)
    if (isIncompleteList) return

    if (!trackerToEdit) {
      toast.error(t("filterSidebar.toast.noTrackerSelected"))
      return
    }

    const httpsSamples = allURLs
      .filter((url) => url.startsWith("https://"))
      .map((url) => {
        try {
          return new URL(url)
        } catch {
          return null
        }
      })
      .filter((u): u is URL => u !== null)

    setConvertProgress({ done: 0, total: httpUrls.length })
    let successCount = 0
    let failCount = 0
    let firstError: string | null = null

    for (const [index, oldURL] of httpUrls.entries()) {
      let newURL: string
      try {
        const parsed = new URL(oldURL)
        parsed.protocol = "https:"

        const matchingSample = httpsSamples.find(
          (sample) =>
            sample.hostname.toLowerCase() === parsed.hostname.toLowerCase() &&
            sample.pathname === parsed.pathname
        )

        if (matchingSample) {
          parsed.port = matchingSample.port
        } else {
          parsed.port = ""
        }

        newURL = parsed.toString()
      } catch {
        newURL = oldURL.replace(/^http:\/\//, "https://")
      }
      try {
        await api.bulkAction(instanceId, {
          hashes: [],
          action: "editTrackers",
          trackerOldURL: oldURL,
          trackerNewURL: newURL,
          selectAll: true,
          instanceIds,
          filters: {
            status: [],
            excludeStatus: [],
            categories: [],
            excludeCategories: [],
            tags: [],
            excludeTags: [],
            trackers: [trackerToEdit],
            excludeTrackers: [],
            expr: "",
          },
        })
        successCount++
      } catch (err) {
        failCount++
        if (!firstError) {
          firstError = err instanceof Error ? err.message : typeof err === "string" ? err : null
        }
      }
      setConvertProgress({ done: index + 1, total: httpUrls.length })
    }

    setConvertProgress(null)

    if (successCount > 0) {
      toast.success(t("filterSidebar.toast.convertedTrackerUrls", { count: successCount }))
      await fetchTrackerURLs(trackerToEdit)
    }
    if (failCount > 0) {
      toast.error(t("filterSidebar.toast.convertTrackerFailed", { count: failCount }), {
        description: firstError ?? undefined,
      })
    }
  }, [trackerURLs, trackerToEdit, instanceId, instanceIds, fetchTrackerURLs, t])

  const openCreateTag = useCallback(() => {
    if (isReadOnly) return
    setShowCreateTagDialog(true)
  }, [isReadOnly])

  const openDeleteTag = useCallback((tag: string) => {
    if (isReadOnly) return
    setTagToDelete(tag)
    setShowDeleteTagDialog(true)
  }, [isReadOnly])

  const openDeleteUnusedTags = useCallback(() => {
    if (isReadOnly) return
    setShowDeleteUnusedTagsDialog(true)
  }, [isReadOnly])

  const openCreateCategory = useCallback(() => {
    if (isReadOnly) return
    setParentCategoryForNew(undefined)
    setShowCreateCategoryDialog(true)
  }, [isReadOnly])

  const openCreateSubcategory = useCallback((categoryName: string) => {
    if (isReadOnly || !subcategoriesEnabled) return
    setParentCategoryForNew(categoryName)
    setShowCreateCategoryDialog(true)
  }, [isReadOnly, subcategoriesEnabled])

  const openEditCategoryByName = useCallback((categoryName: string) => {
    if (isReadOnly) return
    const category = categories[categoryName]
    if (!category) return
    setCategoryToEdit(category)
    setShowEditCategoryDialog(true)
  }, [categories, isReadOnly])

  const openDeleteCategory = useCallback((categoryName: string) => {
    if (isReadOnly) return
    setCategoryToDelete(categoryName)
    setShowDeleteCategoryDialog(true)
  }, [isReadOnly])

  const openRemoveEmptyCategories = useCallback(() => {
    if (isReadOnly) return
    setShowDeleteEmptyCategoriesDialog(true)
  }, [isReadOnly])

  const openTrackerEditor = useCallback((domain: string) => {
    if (!supportsTrackerEditing) return
    setTrackerToEdit(domain)
    setShowEditTrackerDialog(true)
    void fetchTrackerURLs(domain)
  }, [supportsTrackerEditing, fetchTrackerURLs])

  const onEditTrackerOpenChange = useCallback((open: boolean) => {
    setShowEditTrackerDialog(open)
    if (!open) {
      trackerURLScanRun.current++
      setTrackerURLs([])
      setLoadingTrackerURLs(false)
    }
  }, [])

  const onConfirmEditTracker = useCallback((oldURL: string, newURL: string) => {
    editTrackersMutation.mutate({ oldURL, newURL, tracker: trackerToEdit })
  }, [editTrackersMutation, trackerToEdit])

  const clearParentCategoryForNew = useCallback(() => {
    setParentCategoryForNew(undefined)
  }, [])

  const dialogsProps: FilterItemDialogsProps = {
    instanceId,
    isReadOnly,
    supportsTrackerEditing,
    categories,
    tags,
    torrentCounts,
    showCreateTagDialog,
    setShowCreateTagDialog,
    showDeleteTagDialog,
    setShowDeleteTagDialog,
    tagToDelete,
    showDeleteUnusedTagsDialog,
    setShowDeleteUnusedTagsDialog,
    showCreateCategoryDialog,
    setShowCreateCategoryDialog,
    parentCategoryForNew,
    clearParentCategoryForNew,
    categoryToEdit,
    showEditCategoryDialog,
    setShowEditCategoryDialog,
    categoryToDelete,
    showDeleteCategoryDialog,
    setShowDeleteCategoryDialog,
    showDeleteEmptyCategoriesDialog,
    setShowDeleteEmptyCategoriesDialog,
    showEditTrackerDialog,
    onEditTrackerOpenChange,
    trackerToEdit,
    trackerURLs,
    loadingTrackerURLs,
    onConfirmEditTracker,
    isEditingTracker: editTrackersMutation.isPending,
    onConvertHttpToHttps: handleConvertHttpToHttps,
    convertProgress,
  }

  return {
    isReadOnly,
    supportsTrackerEditing,
    hasEmptyCategories,
    openCreateTag,
    openDeleteTag,
    openDeleteUnusedTags,
    openCreateCategory,
    openCreateSubcategory,
    openEditCategoryByName,
    openDeleteCategory,
    openRemoveEmptyCategories,
    openTrackerEditor,
    dialogsProps,
  }
}

export type FilterItemManagement = ReturnType<typeof useFilterItemManagement>

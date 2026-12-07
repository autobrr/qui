/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorrentFilters } from "@/types"
import { useCallback, useEffect } from "react"

function arraysEqual(a?: readonly string[], b?: readonly string[]): boolean {
  if (a === b) return true
  const aLength = a?.length ?? 0
  const bLength = b?.length ?? 0
  if (aLength !== bLength) return false
  if (!a || !b) return aLength === bLength
  for (let i = 0; i < aLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export interface CategoryExpansionInput {
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  categoryNames: readonly string[]
  allowSubcategories: boolean
  subcategoriesSettled?: boolean
  isStaleData: boolean
}

export function useCategoryExpansion({
  filters,
  onFilterChange,
  categoryNames,
  allowSubcategories,
  subcategoriesSettled = true,
  isStaleData,
}: CategoryExpansionInput) {
  const expandCategoryList = useCallback((list: string[]) => {
    if (!allowSubcategories || list.length === 0) return list
    const uniqueBase = Array.from(new Set(list))
    const parents = uniqueBase.filter((name) => name.length > 0)
    if (parents.length === 0) return uniqueBase
    const existing = new Set(uniqueBase)
    for (const name of categoryNames) {
      if (!name || existing.has(name)) continue
      if (parents.some((parent) => name.startsWith(`${parent}/`))) {
        existing.add(name)
        uniqueBase.push(name)
      }
    }
    return uniqueBase
  }, [allowSubcategories, categoryNames])

  const applyFilterChange = useCallback((next: TorrentFilters) => {
    const updated: TorrentFilters = { ...next }
    if (allowSubcategories) {
      updated.expandedCategories = expandCategoryList(next.categories)
      updated.expandedExcludeCategories = expandCategoryList(next.excludeCategories)
    } else {
      updated.expandedCategories = undefined
      updated.expandedExcludeCategories = undefined
    }
    onFilterChange(updated)
  }, [allowSubcategories, expandCategoryList, onFilterChange])

  const selectedCategories = filters.categories
  const selectedExcludeCategories = filters.excludeCategories
  const selectedExpandedCategories = filters.expandedCategories
  const selectedExpandedExcludeCategories = filters.expandedExcludeCategories

  useEffect(() => {
    if (isStaleData || !subcategoriesSettled) return

    if (!allowSubcategories) {
      if (selectedExpandedCategories !== undefined || selectedExpandedExcludeCategories !== undefined) {
        applyFilterChange({
          ...filters,
          categories: [...selectedCategories],
          excludeCategories: [...selectedExcludeCategories],
        })
      }
      return
    }

    const expandedIncluded = expandCategoryList(selectedCategories)
    const expandedExcluded = expandCategoryList(selectedExcludeCategories)
    if (!arraysEqual(selectedExpandedCategories, expandedIncluded) || !arraysEqual(selectedExpandedExcludeCategories, expandedExcluded)) {
      applyFilterChange({
        ...filters,
        categories: [...selectedCategories],
        excludeCategories: [...selectedExcludeCategories],
      })
    }
  }, [
    allowSubcategories,
    applyFilterChange,
    expandCategoryList,
    filters,
    isStaleData,
    selectedCategories,
    selectedExcludeCategories,
    selectedExpandedCategories,
    selectedExpandedExcludeCategories,
    subcategoriesSettled,
  ])

  return { applyFilterChange }
}

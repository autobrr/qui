/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorrentFilters } from "@/types"
import { useCallback, useMemo } from "react"
import { useStoredExpansion } from "./useStoredExpansion"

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

  const withExpansion = useCallback((next: TorrentFilters): TorrentFilters => ({
    ...next,
    expandedCategories: allowSubcategories ? expandCategoryList(next.categories) : undefined,
    expandedExcludeCategories: allowSubcategories ? expandCategoryList(next.excludeCategories) : undefined,
  }), [allowSubcategories, expandCategoryList])

  const applyFilterChange = useCallback(
    (next: TorrentFilters) => onFilterChange(withExpansion(next)),
    [onFilterChange, withExpansion]
  )

  const update = useMemo(() => {
    if (isStaleData || !subcategoriesSettled) return null
    if (!allowSubcategories) {
      const stored = filters.expandedCategories !== undefined || filters.expandedExcludeCategories !== undefined
      return stored ? withExpansion(filters) : null
    }
    const expanded = withExpansion(filters)
    const current = arraysEqual(filters.expandedCategories, expanded.expandedCategories)
      && arraysEqual(filters.expandedExcludeCategories, expanded.expandedExcludeCategories)
    return current ? null : expanded
  }, [allowSubcategories, filters, isStaleData, subcategoriesSettled, withExpansion])

  useStoredExpansion(update, onFilterChange)

  return { applyFilterChange }
}

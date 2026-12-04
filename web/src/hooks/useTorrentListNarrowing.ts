/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { usePersistedColumnFilters } from "@/hooks/usePersistedColumnFilters"
import { usePersistedFilters } from "@/hooks/usePersistedFilters"
import { EMPTY_SIDEBAR_FILTERS, hasSidebarFilters, toViewFilters } from "@/lib/filter-views"
import { navigateWithSearch } from "@/lib/router-search"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useCallback, useMemo } from "react"

export type Narrowing = "sidebar" | "columns" | "search"

export const ALL_NARROWINGS: readonly Narrowing[] = ["sidebar", "columns", "search"]

export interface TorrentListNarrowing {
  active: readonly Narrowing[]
  sidebarCount: number
  clear: (kinds: readonly Narrowing[]) => void
}

export function useTorrentListNarrowing(
  instanceId: number,
  applied: readonly Narrowing[] = ALL_NARROWINGS
): TorrentListNarrowing {
  const [filters, setFilters] = usePersistedFilters(instanceId)
  const [columnFilters, setColumnFilters] = usePersistedColumnFilters(instanceId)
  const navigate = useNavigate()
  const routeSearch: Record<string, unknown> = useSearch({ strict: false })

  const sidebar = hasSidebarFilters(filters)
  const sidebarCount = useMemo(
    () => Object.values(toViewFilters(filters)).reduce((sum, value) => sum + (Array.isArray(value) ? value.length : value ? 1 : 0), 0),
    [filters]
  )
  const columns = columnFilters.length > 0
  const search = typeof routeSearch.q === "string" && routeSearch.q.trim() !== ""

  const active = useMemo(() => {
    const isActive: Record<Narrowing, boolean> = { sidebar, columns, search }
    return applied.filter(kind => isActive[kind])
  }, [applied, sidebar, columns, search])

  const clear = useCallback((kinds: readonly Narrowing[]) => {
    if (kinds.includes("sidebar")) setFilters(EMPTY_SIDEBAR_FILTERS)
    if (kinds.includes("columns")) setColumnFilters([])
    if (kinds.includes("search")) {
      const next = { ...routeSearch }
      delete next.q
      navigateWithSearch({ navigate, search: next, replace: true })
    }
  }, [navigate, routeSearch, setColumnFilters, setFilters])

  return { active, sidebarCount, clear }
}

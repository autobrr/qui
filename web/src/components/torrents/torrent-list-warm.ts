/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getDefaultSortOrder, TORRENT_SORT_OPTIONS, type TorrentSortOptionValue } from "@/components/torrents/torrentSortOptions"
import { MOBILE_QUERY } from "@/hooks/useMediaQuery"
import { readGroupCopies } from "@/hooks/usePersistedGroupCopies"
import { torrentListQueryOptions, type TorrentListView } from "@/hooks/useTorrentsListQuery"
import { readClientSetting } from "@/lib/client-settings"
import { columnFiltersToExpr, type ColumnFilter } from "@/lib/column-filter-utils"
import { isAllInstancesScope, normalizeUnifiedInstanceIds, parseUnifiedInstanceIds } from "@/lib/instances"
import { getBackendSortField } from "@/lib/torrent-table/backend-sort-field"
import { combineFilterExpr, isCrossSeedExpr } from "@/lib/torrent-filters"
import type { InstanceResponse, TorrentFilters } from "@/types"
import type { QueryClient } from "@tanstack/react-query"
import type { SortingState } from "@tanstack/react-table"

type GlobalFilters = Pick<TorrentFilters, "status" | "excludeStatus">
type InstanceFilters = Omit<TorrentFilters, "status" | "excludeStatus">

const DEFAULT_GLOBAL_FILTERS: GlobalFilters = { status: [], excludeStatus: [] }
const DEFAULT_INSTANCE_FILTERS: InstanceFilters = {
  categories: [],
  excludeCategories: [],
  tags: [],
  excludeTags: [],
  trackers: [],
  excludeTrackers: [],
  expr: "",
}

function readStoredFilters(instanceId: number): TorrentFilters {
  const global = readClientSetting<GlobalFilters>("qui-filters-global", {
    defaultValue: DEFAULT_GLOBAL_FILTERS,
    parse: (raw) => ({ ...DEFAULT_GLOBAL_FILTERS, ...JSON.parse(raw) }),
  })
  const instance = readClientSetting<InstanceFilters>(`qui-filters-${instanceId}`, {
    defaultValue: DEFAULT_INSTANCE_FILTERS,
    parse: (raw) => ({ ...DEFAULT_INSTANCE_FILTERS, ...JSON.parse(raw) }),
  })
  return { ...global, ...instance }
}

function parseArray(raw: string): unknown[] {
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error("not an array")
  return parsed
}

const NO_ITEMS: unknown[] = []

function readStoredArray(key: string): unknown[] {
  return readClientSetting(key, { defaultValue: NO_ITEMS, parse: parseArray })
}

function isColumnFilter(value: unknown): value is ColumnFilter {
  return typeof value === "object" && value !== null && "columnId" in value
}

function isSort(value: unknown): value is SortingState[number] {
  return typeof value === "object" && value !== null && "id" in value
}

export function desktopListSort(sorting: SortingState): Pick<TorrentListView, "sort" | "order"> {
  return {
    sort: sorting.length > 0 ? getBackendSortField(sorting[0].id) : "added_on",
    order: sorting.length > 0 ? (sorting[0].desc ? "desc" : "asc") : "desc",
  }
}

export interface MobileSortState {
  field: TorrentSortOptionValue
  order: "asc" | "desc"
}

export const MOBILE_SORT_STORAGE_KEY = "qui:torrent-mobile-sort"

export const DEFAULT_MOBILE_SORT_STATE: MobileSortState = {
  field: "added_on",
  order: getDefaultSortOrder("added_on"),
}

function isSortField(value: unknown): value is TorrentSortOptionValue {
  return TORRENT_SORT_OPTIONS.some(option => option.value === value)
}

export function parseMobileSortState(raw: string): MobileSortState {
  const parsed: unknown = JSON.parse(raw)
  const stored = typeof parsed === "object" && parsed !== null ? parsed : {}
  const field = "field" in stored && isSortField(stored.field) ? stored.field : DEFAULT_MOBILE_SORT_STATE.field
  const order = "order" in stored && (stored.order === "asc" || stored.order === "desc") ? stored.order : getDefaultSortOrder(field)
  return { field, order }
}

export function mobileListSort({ field, order }: MobileSortState): Pick<TorrentListView, "sort" | "order"> {
  return {
    sort: field === "num_seeds" ? "num_complete" : field === "num_leechs" ? "num_incomplete" : field,
    order,
  }
}

function showsCards(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(MOBILE_QUERY).matches
}

type KnownInstance = Pick<InstanceResponse, "id" | "isActive">

function storedInstanceIds(instanceId: number, instances: readonly KnownInstance[]): number[] | undefined {
  if (!isAllInstancesScope(instanceId)) return undefined
  const picked = readClientSetting<readonly number[]>("qui-unified-instance-filter", { defaultValue: [], parse: parseUnifiedInstanceIds })
  const normalized = normalizeUnifiedInstanceIds(picked, instances.filter(instance => instance.isActive).map(instance => instance.id))
  return normalized.length > 0 ? normalized : undefined
}

export function readTorrentListView(instanceId: number, routeQuery: string, instances: readonly KnownInstance[]): TorrentListView | null {
  if (!isAllInstancesScope(instanceId) && !instances.some(instance => instance.id === instanceId && instance.isActive)) {
    return null
  }

  const filters = readStoredFilters(instanceId)
  const cards = showsCards()
  const columnFiltersExpr = cards ? null : columnFiltersToExpr(readStoredArray(`qui-column-filters-${instanceId}`).filter(isColumnFilter))
  const expr = isCrossSeedExpr(filters.expr) ? filters.expr : combineFilterExpr(columnFiltersExpr, filters.expr)
  const sort = cards
    ? mobileListSort(readClientSetting(`${MOBILE_SORT_STORAGE_KEY}:${instanceId}`, { defaultValue: DEFAULT_MOBILE_SORT_STATE, parse: parseMobileSortState }))
    : desktopListSort(readStoredArray(`qui-column-sorting:${instanceId}`).filter(isSort))

  return {
    instanceId,
    instanceIds: storedInstanceIds(instanceId, instances),
    filters: { ...filters, expr: expr || undefined },
    search: cards ? routeQuery : routeQuery.trim(),
    ...sort,
    groupCopies: readGroupCopies() && !isCrossSeedExpr(filters.expr),
  }
}

export function routeQueryOf(search: object): string {
  return "q" in search && typeof search.q === "string" ? search.q : ""
}

export function warmTorrentList(client: QueryClient, instanceId: number, routeQuery: string): void {
  const instances = client.getQueryData<InstanceResponse[]>(["instances"])
  const view = instances && readTorrentListView(instanceId, routeQuery, instances)
  if (!view) return
  const options = torrentListQueryOptions(view)
  if (client.getQueryData(options.queryKey) !== undefined) return
  void client.prefetchQuery(options)
}

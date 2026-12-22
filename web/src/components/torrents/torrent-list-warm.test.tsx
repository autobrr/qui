/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { hashKey, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TorrentSelectionProvider } from "@/contexts/TorrentSelectionContext"
import type { StreamState } from "@/contexts/SyncStreamContext"
import type { InstanceResponse } from "@/types"

const fixture = vi.hoisted(() => ({ instances: new Array<Pick<InstanceResponse, "id" | "isActive">>() }))

vi.mock("@/lib/api", () => ({
  api: {
    getTorrents: vi.fn(() => new Promise(() => {})),
    getCrossInstanceTorrents: vi.fn(() => new Promise(() => {})),
  },
}))

vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => ({ instances: fixture.instances }),
}))

vi.mock("@/hooks/useInstanceCapabilities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useInstanceCapabilities")>()),
  useInstanceCapabilities: () => ({ data: undefined }),
}))

const DISCONNECTED: StreamState = { connected: false, initialized: false, dataStalled: false, error: null, retrying: false, retryAttempt: 0 }

vi.mock("@/contexts/SyncStreamContext", () => ({
  useSyncStream: () => DISCONNECTED,
}))

import { usePersistedColumnFilters } from "@/hooks/usePersistedColumnFilters"
import { usePersistedColumnSorting } from "@/hooks/usePersistedColumnSorting"
import { usePersistedFilters } from "@/hooks/usePersistedFilters"
import { usePersistedGroupCopies } from "@/hooks/usePersistedGroupCopies"
import { usePersistedUnifiedInstanceFilter } from "@/hooks/usePersistedUnifiedInstanceFilter"
import { useTorrentListController } from "@/hooks/useTorrentListController"
import { readTorrentListView, routeQueryOf, warmTorrentList } from "@/components/torrents/torrent-list-warm"
import { torrentListQueryOptions } from "@/hooks/useTorrentsListQuery"
import { api } from "@/lib/api"
import { columnFiltersToExpr } from "@/lib/column-filter-utils"
import { ALL_INSTANCES_ID, normalizeUnifiedInstanceIds } from "@/lib/instances"
import { getBackendSortField } from "@/lib/torrent-table/backend-sort-field"

function useTableList(instanceId: number, routeQuery: string) {
  const [filters] = usePersistedFilters(instanceId)
  const [columnFilters] = usePersistedColumnFilters(instanceId)
  const [sorting] = usePersistedColumnSorting([], instanceId)
  const [groupCopies] = usePersistedGroupCopies()
  const [picked] = usePersistedUnifiedInstanceFilter()
  const normalized = normalizeUnifiedInstanceIds(picked, fixture.instances.filter(entry => entry.isActive).map(entry => entry.id))
  useTorrentListController({
    instanceId,
    instanceIds: instanceId === ALL_INSTANCES_ID && normalized.length > 0 ? normalized : undefined,
    filters,
    columnFiltersExpr: columnFiltersToExpr(columnFilters),
    search: routeQuery.trim(),
    sort: sorting.length > 0 ? getBackendSortField(sorting[0].id) : "added_on",
    order: sorting.length > 0 ? (sorting[0].desc ? "desc" : "asc") : "desc",
    groupCopies,
  })
}

function useCardList(instanceId: number, routeQuery: string, sort: string, order: "asc" | "desc") {
  const [filters] = usePersistedFilters(instanceId)
  const [groupCopies] = usePersistedGroupCopies()
  useTorrentListController({ instanceId, filters, search: routeQuery, sort, order, groupCopies })
}

function firstListKeys(render: () => void): string[] {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}><TorrentSelectionProvider>{children}</TorrentSelectionProvider></QueryClientProvider>
  renderHook(render, { wrapper })
  return queryClient.getQueryCache().findAll({ queryKey: ["torrents-list"] }).map(query => query.queryHash)
}

function loaderKey(instanceId: number, routeQuery: string): string {
  const view = readTorrentListView(instanceId, routeQuery, fixture.instances)
  if (!view) throw new Error("no view")
  return hashKey(torrentListQueryOptions(view).queryKey)
}

function store(values: Record<string, unknown>) {
  for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value))
}

function showCards() {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(api.getTorrents).mockClear()
  fixture.instances = [{ id: 7, isActive: true }, { id: 8, isActive: true }, { id: 9, isActive: false }]
})

describe("the torrent list loader", () => {
  it("builds the first key of the table from the stored filter, sort, column filter, and search", () => {
    store({
      "qui-filters-global": { status: ["downloading"], excludeStatus: [] },
      "qui-filters-7": { categories: ["tv"], tags: ["keep"], expr: "Ratio > 1" },
      "qui-column-sorting:7": [{ id: "num_seeds", desc: false }],
      "qui-column-filters-7": [{ columnId: "size", operation: "gt", value: "1", sizeUnit: "GiB" }],
      "qui-group-copies": true,
    })

    const keys = firstListKeys(() => useTableList(7, " ember "))

    expect(keys).toEqual([loaderKey(7, " ember ")])
  })

  it("builds the first key of the cards from the stored phone sort, without column filters", () => {
    showCards()
    store({
      "qui-filters-7": { categories: ["tv"] },
      "qui:torrent-mobile-sort:7": { field: "num_seeds", order: "asc" },
      "qui-column-filters-7": [{ columnId: "size", operation: "gt", value: "1", sizeUnit: "GiB" }],
    })

    const keys = firstListKeys(() => useCardList(7, "ember", "num_complete", "asc"))

    expect(keys).toEqual([loaderKey(7, "ember")])
  })

  it("builds the first key of the unified list from the stored instance pick", () => {
    store({
      "qui-unified-instance-filter": "8",
      "qui-column-sorting:0": [{ id: "name", desc: true }],
    })

    const keys = firstListKeys(() => useTableList(ALL_INSTANCES_ID, ""))

    expect(keys).toEqual([loaderKey(ALL_INSTANCES_ID, "")])
  })

  it("warms nothing for a disabled or unknown instance", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["instances"], fixture.instances)

    warmTorrentList(queryClient, 9, "")
    warmTorrentList(queryClient, 42, "")

    expect(api.getTorrents).not.toHaveBeenCalled()
  })

  it("asks for the list once while repeated hovers wait for the answer", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["instances"], fixture.instances)

    warmTorrentList(queryClient, 7, "")
    warmTorrentList(queryClient, 7, "")

    expect(api.getTorrents).toHaveBeenCalledTimes(1)
  })

  it("asks for nothing when the page already holds the list, however old, so a move inside the page costs no request", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["instances"], fixture.instances)
    const view = readTorrentListView(7, "", fixture.instances)
    if (!view) throw new Error("instance 7 is active in the fixture")
    queryClient.setQueryData(torrentListQueryOptions(view).queryKey, { torrents: [], total: 0 }, { updatedAt: Date.now() - 3600000 })

    warmTorrentList(queryClient, 7, "")

    expect(api.getTorrents).not.toHaveBeenCalled()
  })

  it("reads the search of the route only when it is text", () => {
    expect(routeQueryOf({ q: "ember", modal: "tasks" })).toBe("ember")
    expect(routeQueryOf({ q: 123 })).toBe("")
    expect(routeQueryOf({})).toBe("")
  })
})

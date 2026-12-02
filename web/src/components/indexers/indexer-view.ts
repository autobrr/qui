/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { LIST_FILTER_ALL, useListFilter, type ListFilterState } from "@/components/kit/use-list-filter"
import type { TorznabIndexer } from "@/types"

export const STATUS_VALUES = ["enabled", "disabled"] as const
export const TEST_VALUES = ["ok", "error", "untested"] as const
export const BACKEND_VALUES = ["jackett", "prowlarr", "native"] as const satisfies readonly TorznabIndexer["backend"][]

interface IndexerFacets {
  status: typeof STATUS_VALUES[number]
  test: typeof TEST_VALUES[number]
  backend: TorznabIndexer["backend"]
}

type Facet = keyof IndexerFacets

export type IndexerFilters = { [F in Facet]: ListFilterState<IndexerFacets[F]> }

export type IndexerFilterCounts = { [F in Facet]: Record<IndexerFacets[F], number> }

export interface IndexerSort {
  field: "name" | "backend" | "priority" | "status"
  direction: "asc" | "desc"
}

export const DEFAULT_SORT: IndexerSort = { field: "priority", direction: "asc" }

export function useIndexerFilters(): IndexerFilters {
  return {
    status: useListFilter("indexers-status", STATUS_VALUES),
    test: useListFilter("indexers-test", TEST_VALUES),
    backend: useListFilter("indexers-backend", BACKEND_VALUES),
  }
}

export function activeFilterCount(filters: IndexerFilters): number {
  return [filters.status, filters.test, filters.backend].filter((filter) => filter.value !== LIST_FILTER_ALL).length
}

export function clearFilters(filters: IndexerFilters) {
  filters.status.set(LIST_FILTER_ALL)
  filters.test.set(LIST_FILTER_ALL)
  filters.backend.set(LIST_FILTER_ALL)
}

function facetsOf(indexer: TorznabIndexer): IndexerFacets {
  return {
    status: indexer.enabled ? "enabled" : "disabled",
    test: indexer.last_test_status === "ok" || indexer.last_test_status === "error" ? indexer.last_test_status : "untested",
    backend: indexer.backend,
  }
}

function passes(facets: IndexerFacets, filters: IndexerFilters, skip?: Facet): boolean {
  return (skip === "status" || filters.status.matches(facets.status)) &&
    (skip === "test" || filters.test.matches(facets.test)) &&
    (skip === "backend" || filters.backend.matches(facets.backend))
}

export function countIndexers(indexers: readonly TorznabIndexer[], filters: IndexerFilters): IndexerFilterCounts {
  const counts: IndexerFilterCounts = {
    status: { enabled: 0, disabled: 0 },
    test: { ok: 0, error: 0, untested: 0 },
    backend: { jackett: 0, prowlarr: 0, native: 0 },
  }
  for (const indexer of indexers) {
    const facets = facetsOf(indexer)
    if (passes(facets, filters, "status")) counts.status[facets.status]++
    if (passes(facets, filters, "test")) counts.test[facets.test]++
    if (passes(facets, filters, "backend")) counts.backend[facets.backend]++
  }
  return counts
}

const COMPARE: Record<IndexerSort["field"], (a: TorznabIndexer, b: TorznabIndexer) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  backend: (a, b) => a.backend.localeCompare(b.backend),
  priority: (a, b) => a.priority - b.priority,
  status: (a, b) => Number(a.enabled) - Number(b.enabled),
}

export function viewIndexers(indexers: readonly TorznabIndexer[], filters: IndexerFilters, sort: IndexerSort): TorznabIndexer[] {
  const sign = sort.direction === "asc" ? 1 : -1
  return indexers
    .filter((indexer) => passes(facetsOf(indexer), filters))
    .sort((a, b) => sign * COMPARE[sort.field](a, b))
}

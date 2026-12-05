/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { INDEXERS_KEY } from "@/components/indexers/indexer-queries"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { SearchHistoryEntry, TorznabIndexer } from "@/types"

import { PartialStatus } from "./PartialStatus"

function historyRow(indexerId: number, jobId: number): SearchHistoryEntry {
  return {
    id: indexerId, jobId, taskId: indexerId, indexerId, indexerName: `Row ${indexerId}`, query: "Sample Film", params: {},
    priority: "interactive", searchMode: "movie", status: "error", resultCount: 0, startedAt: "2026-12-04T08:00:00Z",
    completedAt: "2026-12-04T08:00:01Z", durationMs: 1000,
  }
}

function renderStatus(props: { jobId: number; missingIndexerIds?: number[] }, history: SearchHistoryEntry[]) {
  const queryClient = new QueryClient()
  queryClient.setQueryData(["searchHistory", 50], { entries: history, total: history.length, source: "memory" })
  queryClient.setQueryData<Pick<TorznabIndexer, "id" | "name">[]>(INDEXERS_KEY, [{ id: 2, name: "Cobalt" }, { id: 3, name: "Ember" }])
  const onRetry = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={0}>
        <PartialStatus {...props} retrying={false} onRetry={onRetry} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return onRetry
}

describe("PartialStatus", () => {
  it("asks again exactly the indexers the answer names, also those no longer in the history window", () => {
    const onRetry = renderStatus({ jobId: 7, missingIndexerIds: [2, 3] }, [historyRow(3, 7)])

    fireEvent.click(screen.getByRole("button", { name: /Ask these 2 again/ }))

    expect(onRetry).toHaveBeenCalledWith([2, 3])
  })

  it("asks again the indexers that the history window names when the answer names none", () => {
    const onRetry = renderStatus({ jobId: 7 }, [historyRow(3, 7)])

    fireEvent.click(screen.getByRole("button", { name: /Ask it again/ }))

    expect(onRetry).toHaveBeenCalledWith([3])
  })
})

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TorrentSelectionProvider } from "@/contexts/TorrentSelectionContext"
import type { StreamState } from "@/contexts/SyncStreamContext"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import type { TorrentResponse } from "@/types"

vi.mock("@/lib/api", () => ({
  api: {
    getTorrents: vi.fn(),
    getCrossInstanceTorrents: vi.fn(),
  },
}))

vi.mock("@/hooks/useInstances", () => ({
  useInstances: vi.fn(),
}))

vi.mock("@/hooks/useInstanceCapabilities", () => ({
  useInstanceCapabilities: vi.fn(),
  refreshChangedCapabilities: vi.fn(),
}))

const streamState: StreamState = {
  connected: false,
  initialized: false,
  dataStalled: false,
  error: null,
  retrying: false,
  retryAttempt: 0,
}

vi.mock("@/contexts/SyncStreamContext", () => ({
  useSyncStream: vi.fn(() => streamState),
}))

import { api } from "@/lib/api"
import { useInstances } from "@/hooks/useInstances"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useTorrentListController } from "@/hooks/useTorrentListController"

const mockedApi = vi.mocked(api, true)
const FILTERS = makeFilters()

function makeWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TorrentSelectionProvider>{children}</TorrentSelectionProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(useInstances).mockReturnValue({
    instances: [{ id: 1, isActive: true }],
  } as unknown as ReturnType<typeof useInstances>)
  vi.mocked(useInstanceCapabilities).mockReturnValue({
    data: { supportsSubcategories: true, supportsTorrentCreation: true },
  } as unknown as ReturnType<typeof useInstanceCapabilities>)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("useTorrentListController callback stability", () => {
  it("keeps reportNearEnd referentially stable across rerenders while using latest window state", async () => {
    const rows = Array.from({ length: 250 }, (_, index) => makeTorrent({ hash: index.toString(16).padStart(40, "0") }))
    const response: TorrentResponse = { torrents: rows, total: 250, hasMore: false }
    mockedApi.getTorrents.mockResolvedValue(response)

    const { result, rerender } = renderHook(
      ({ sort }: { sort: string }) =>
        useTorrentListController({
          instanceId: 1,
          filters: FILTERS,
          search: "",
          sort,
          order: "desc",
        }),
      { initialProps: { sort: "added_on" }, wrapper: makeWrapper() }
    )

    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
    }

    const initialReportNearEnd = result.current.reportNearEnd
    expect(result.current.loadedRows).toBe(100)

    rerender({ sort: "added_on" })
    expect(result.current.reportNearEnd).toBe(initialReportNearEnd)

    act(() => initialReportNearEnd())
    expect(result.current.loadedRows).toBe(200)
    expect(result.current.reportNearEnd).toBe(initialReportNearEnd)
  })
})

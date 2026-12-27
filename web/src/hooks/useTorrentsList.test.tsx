/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { focusManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { act, cleanup, render, renderHook } from "@testing-library/react"
import { startTransition, Suspense, useEffect } from "react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TorrentSelectionProvider, useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import { LIST_FACTS } from "@/test/mockListFacts"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import type {
  StreamParams,
  StreamState
} from "@/contexts/SyncStreamContext"
import type {
  AppPreferences,
  CrossInstanceTorrent,
  Torrent,
  TorrentCounts,
  TorrentFilters,
  TorrentResponse,
  TorrentStreamPayload
} from "@/types"

vi.mock("@/lib/api", () => ({
  api: {
    getTorrents: vi.fn(),
    getCrossInstanceTorrents: vi.fn(),
    getTorrentField: vi.fn(),
  },
}))

vi.mock("@/hooks/useInstances", () => ({
  useInstances: vi.fn(),
}))

vi.mock("@/hooks/useInstanceCapabilities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useInstanceCapabilities")>()),
  useInstanceCapabilities: vi.fn(),
}))

let streamState: StreamState
let capturedOnMessage: ((payload: TorrentStreamPayload) => void) | undefined
let lastStreamParams: StreamParams | null
let lastStreamOptions: { enabled?: boolean } | undefined
let hidden = false
let originalHiddenDescriptor: PropertyDescriptor | undefined

function setHidden(next: boolean) {
  hidden = next
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

vi.mock("@/contexts/SyncStreamContext", () => ({
  useSyncStream: vi.fn(
    (
      params: StreamParams | null,
      options: { enabled?: boolean; onMessage?: (p: TorrentStreamPayload) => void } = {}
    ) => {
      lastStreamParams = params
      lastStreamOptions = options
      capturedOnMessage = options.onMessage
      return streamState
    }
  ),
}))

import { api } from "@/lib/api"
import { useInstances } from "@/hooks/useInstances"
import { torrentListQueryOptions } from "@/hooks/useTorrentsListQuery"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useTorrentTableNotifications } from "@/hooks/torrent-table/useTorrentTableNotifications"
import { STREAM_HIDDEN_PAUSE_MS } from "@/lib/sync-stream-state"
import { beginTorrentEdit, dropTorrentEdit, resetTorrentEditsForTests } from "@/lib/pending-torrent-edits"
import { predictRowEdit } from "@/lib/torrent-edit-predictions"
import { buildActionTarget, EMPTY_ACTION_TARGET, selectAllButtonEvent, selectAllCheckboxFlags } from "@/lib/torrent-selection"
import {
  LOADED_WINDOW_POLL_INTERVAL_MS,
  TORRENT_STREAM_POLL_INTERVAL_MS,
  useTorrentsList
} from "@/hooks/useTorrentsList"

const mockedApi = vi.mocked(api, true)
const STALLED_POLL_MS = 30000
const mockedUseInstances = vi.mocked(useInstances)
const mockedUseCapabilities = vi.mocked(useInstanceCapabilities)

const DISCONNECTED: StreamState = {
  connected: false,
  initialized: false,
  dataStalled: false,
  error: null,
  retrying: false,
  retryAttempt: 0,
}

function makeResponse(overrides: Partial<TorrentResponse> = {}): TorrentResponse {
  return {
    torrents: [],
    total: 0,
    hasMore: false,
    ...overrides,
  }
}

function makeCounts(overrides: Partial<TorrentCounts> = {}): TorrentCounts {
  return {
    status: { all: 1 },
    categories: {},
    tags: {},
    trackers: { "tracker.example": 1 },
    total: 1,
    ...overrides,
  }
}

function makePreferences(overrides: Partial<AppPreferences> = {}): AppPreferences {
  return overrides as AppPreferences
}

function makeWrapper(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}><TorrentSelectionProvider>{children}</TorrentSelectionProvider></QueryClientProvider>
  )
}

async function flush(times = 8) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  resetTorrentEditsForTests()
  streamState = { ...DISCONNECTED }
  capturedOnMessage = undefined
  lastStreamParams = null
  lastStreamOptions = undefined
  hidden = false
  originalHiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden")
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  })

  mockedUseInstances.mockReturnValue({
    instances: [
      { id: 1, isActive: true },
      { id: 2, isActive: true },
    ],
  } as unknown as ReturnType<typeof useInstances>)

  mockedUseCapabilities.mockReturnValue({
    data: { supportsSubcategories: true, supportsTorrentCreation: true },
  } as unknown as ReturnType<typeof useInstanceCapabilities>)

  mockedApi.getTorrents.mockResolvedValue(makeResponse())
  mockedApi.getCrossInstanceTorrents.mockResolvedValue(
    makeResponse({ isCrossInstance: true })
  )
})

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.clearAllMocks()
  if (originalHiddenDescriptor) {
    Object.defineProperty(document, "hidden", originalHiddenDescriptor)
  } else {
    Reflect.deleteProperty(document, "hidden")
  }
})

describe("torrent selection on list updates", () => {
  const [a, b, c] = ["a", "b", "c"].map(char => makeTorrent({ hash: char.repeat(40) }))
  const initial = makeResponse({ torrents: [a, b, c], total: 3 })
  const remaining = makeResponse({ torrents: [a, b], total: 2 })

  function renderSelection(filters?: TorrentFilters) {
    return renderHook(() => {
      const list = useTorrentsList(1, { filters })
      const { selection, dispatch } = useTorrentSelectionContext()
      const target = buildActionTarget(selection, {
        instanceId: 1, filters: makeFilters(), search: "", isCrossInstance: false, columnFilters: null,
      }, { loaded: list.torrents, ticked: list.torrents.filter(row => selection.selected.has(row.hash)), totalCount: list.totalCount })
      return { selection, dispatch, target }
    }, { wrapper: makeWrapper() })
  }

  it("checks a browser-filtered cross-seed selection before and after the first poll", async () => {
    const filters = makeFilters({ expr: `Hash == "${a.hash}" || Hash == "${b.hash}"` })
    const view = { instanceId: 1, filters, search: "", sort: "added_on", order: "desc", groupCopies: false } as const
    const matches = [a, b].map((row, i) => ({ ...row, name: `Example.S01E0${i + 1}`, instanceId: 1, instanceName: "Local" }))
    const page = makeResponse({ isCrossInstance: true, crossInstanceTorrents: matches, total: 2 })
    mockedApi.getCrossInstanceTorrents.mockResolvedValue(page)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const query = torrentListQueryOptions(view)
    const warm = client.prefetchQuery(query)
    const { result } = renderHook(() => {
      const list = useTorrentsList(1, view)
      const { selection, dispatch } = useTorrentSelectionContext()
      const target = buildActionTarget(selection, {
        ...view, isCrossInstance: true, columnFilters: { inBrowser: true, expr: "Name contains \"S01E01\"" },
      }, { loaded: list.torrents.filter(row => row.name.includes("S01E01")), ticked: [], totalCount: list.totalCount })
      return { dispatch, target, verify: () => target.kind === "selectAll" && list.verifySingle(new AbortController(), target) }
    }, { wrapper: makeWrapper(client) })
    await act(async () => { await warm })
    await flush()
    act(() => result.current.dispatch({ type: "selectAll" }))
    expect(result.current.target.count).toBe(1)
    await act(async () => { expect.soft(await result.current.verify()).toBe(1) })
    await act(async () => { await client.refetchQueries({ queryKey: query.queryKey }) })
    await flush()
    await act(async () => { expect.soft(await result.current.verify()).toBe(1) })
    expect(mockedApi.getTorrentField).not.toHaveBeenCalled()
    mockedApi.getCrossInstanceTorrents.mockResolvedValue({ ...page, total: 3, hasMore: true })
    await act(async () => { await client.refetchQueries({ queryKey: query.queryKey }) })
    await flush()
    mockedApi.getTorrentField.mockResolvedValueOnce({ values: [], total: 2 })
    await act(async () => { expect(await result.current.verify()).toBe(2) })
    expect(result.current.target.count).toBe(2)
    mockedApi.getCrossInstanceTorrents.mockResolvedValue({ ...page, total: 4, hasMore: true })
    await act(async () => { await client.refetchQueries({ queryKey: query.queryKey }) })
    await flush()
    expect(result.current.target.count).toBe(2)
    act(() => result.current.dispatch({ type: "tick", keys: [`1:${c.hash}`], checked: false }))
    mockedApi.getTorrentField.mockResolvedValueOnce({ values: [], total: 1 })
    await act(async () => { expect(await result.current.verify()).toBe(1) })
    expect(result.current.target.count).toBe(1)
    expect(mockedApi.getTorrentField.mock.calls[1]?.[2]).toMatchObject({
      filters: { expr: `(Name contains "S01E01") && (${filters.expr})` },
      excludeTargets: [{ instanceId: 1, hash: c.hash }],
    })
    mockedApi.getTorrentField.mockResolvedValueOnce({ values: [], total: 2 })
    await act(async () => { expect(await result.current.verify()).toBe(2) })
    mockedApi.getCrossInstanceTorrents.mockResolvedValue(page)
    await act(async () => { await client.refetchQueries({ queryKey: query.queryKey }) })
    await flush()
    expect(result.current.target.count).toBe(1)
    mockedApi.getCrossInstanceTorrents.mockResolvedValue({ ...page, partialResults: true })
    await act(async () => { await client.refetchQueries({ queryKey: query.queryKey }) })
    await flush()
    expect(await result.current.verify()).toBeUndefined()
  })

  it("drops a removed tick from the count and request on an order-only delta", async () => {
    mockedApi.getTorrents.mockResolvedValue(initial)
    const { result } = renderSelection()
    await flush()
    act(() => capturedOnMessage?.({ type: "init", data: initial }))
    act(() => result.current.dispatch({ type: "tick", keys: [a.hash, b.hash, c.hash], checked: true }))
    act(() => capturedOnMessage?.({
      type: "delta", data: makeResponse({ total: 2 }),
      delta: { baseVersion: { major: 1, minor: 0 }, order: [a.hash, b.hash] },
    }))
    expect(result.current.target).toMatchObject({ count: 2, hashes: [a.hash, b.hash], previewTorrents: [a, b] })
  })

  it("counts only matching Exclusions on a poll but protects an unticked torrent when it returns", async () => {
    mockedApi.getTorrents.mockResolvedValueOnce(initial).mockResolvedValue(remaining)
    const { result } = renderSelection()
    await flush()
    act(() => {
      result.current.dispatch({ type: "selectAll" })
      result.current.dispatch({ type: "tick", keys: [c.hash], checked: false })
    })
    await act(async () => { await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS + 50) })
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(2)
    expect(result.current.target).toMatchObject({ count: 2, selectAll: { excludeHashes: [c.hash] }, previewTorrents: [a, b] })
    expect(selectAllCheckboxFlags(result.current.selection, [a.hash, b.hash])).toEqual({ checked: true, indeterminate: false })
    expect(selectAllButtonEvent(result.current.selection, 2)).toEqual({ type: "clear" })

    act(() => capturedOnMessage?.({ type: "init", data: initial }))
    expect(result.current.target).toMatchObject({ count: 2, previewTorrents: [a, b] })
    expect(selectAllButtonEvent(result.current.selection, 3)).toEqual({ type: "selectAll" })
  })

  it.each([false, true])("checks missing keys on a page change without losing off-page picks (Select all %s)", async all => {
    const page = makeResponse({ torrents: [a], total: 4, hasMore: true })
    mockedApi.getTorrents.mockResolvedValueOnce({ ...initial, total: 5, hasMore: true })
      .mockResolvedValue(makeResponse({ torrents: [b], total: 1 }))
    const { result } = renderSelection()
    await flush()
    act(() => {
      if (all) result.current.dispatch({ type: "selectAll" })
      result.current.dispatch({ type: "tick", keys: [b.hash, c.hash], checked: !all })
    })
    act(() => capturedOnMessage?.({ type: "init", data: page }))
    await flush()
    expect(result.current.target).toMatchObject(all
      ? { count: 3, selectAll: { excludeHashes: [b.hash, c.hash] } }
      : { count: 1, hashes: [b.hash] })
    expect(mockedApi.getTorrents.mock.calls[1][1].filters?.hashes).toEqual([b.hash, c.hash])
    act(() => capturedOnMessage?.({ type: "update", data: page }))
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(2)
  })

  it.each(["failed", "returned", "changed"])("counts a visible Exclusion while checking the other one (%s)", async outcome => {
    const d = makeTorrent({ hash: "d".repeat(40) })
    let finish!: (value: TorrentResponse) => void
    mockedApi.getTorrents.mockResolvedValueOnce({ ...initial, torrents: [a, b, c, d], total: 4 })
      .mockReturnValueOnce(new Promise(done => { finish = done }))
    const { result } = renderSelection()
    await flush()
    act(() => {
      result.current.dispatch({ type: "selectAll" })
      result.current.dispatch({ type: "tick", keys: [c.hash, d.hash], checked: false })
    })
    act(() => capturedOnMessage?.({ type: "init", data: remaining }))
    expect(result.current.selection.absentExclusions).toEqual(new Set([c.hash, d.hash]))
    const page = { ...initial, total: 5, hasMore: true }
    act(() => capturedOnMessage?.({ type: "update", data: page }))
    expect(result.current.target).toMatchObject({ count: 4, selectAll: { excludeHashes: [c.hash, d.hash] } })
    expect(selectAllCheckboxFlags(result.current.selection, [a.hash, b.hash, c.hash])).toEqual({ checked: false, indeterminate: true })
    expect(selectAllButtonEvent(result.current.selection, 5)).toEqual({ type: "selectAll" })
    if (outcome === "changed") act(() => result.current.dispatch({ type: "selectOnly", key: b.hash }))
    finish(makeResponse({ torrents: [d], total: 1, partialResults: outcome === "failed" }))
    await flush()
    if (outcome === "changed") {
      expect(result.current.target).toMatchObject({ count: 1, hashes: [b.hash] })
    } else {
      expect(result.current.target).toMatchObject({ count: outcome === "failed" ? 4 : 3, selectAll: { excludeHashes: [c.hash, d.hash] } })
    }
  })

  it("counts a missing Exclusion after another untick races the lookup", async () => {
    const page = { ...remaining, total: 5, hasMore: true }
    let resolve!: (response: TorrentResponse) => void
    mockedApi.getTorrents.mockResolvedValueOnce(initial)
      .mockReturnValueOnce(new Promise(done => { resolve = done }))
      .mockResolvedValue(makeResponse())
    const { result } = renderSelection()
    await flush()
    act(() => {
      result.current.dispatch({ type: "selectAll" })
      result.current.dispatch({ type: "tick", keys: [c.hash], checked: false })
    })
    act(() => capturedOnMessage?.({ type: "init", data: page }))
    act(() => result.current.dispatch({ type: "tick", keys: [b.hash], checked: false }))
    resolve(makeResponse())
    await flush()
    act(() => capturedOnMessage?.({ type: "update", data: page }))
    await flush()
    expect(result.current.target).toMatchObject({ count: 4, selectAll: { excludeHashes: [c.hash, b.hash] } })
  })

  it("rechecks an off-page tick when another torrent replaces it at the same total", async () => {
    const page = { ...remaining, total: 5, hasMore: true }
    mockedApi.getTorrents.mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(makeResponse({ torrents: [c], total: 1 }))
      .mockResolvedValue(makeResponse())
    const { result } = renderSelection()
    await flush()
    act(() => result.current.dispatch({ type: "tick", keys: [a.hash, c.hash], checked: true }))
    act(() => capturedOnMessage?.({ type: "init", data: page }))
    await flush()
    expect(result.current.target.count).toBe(2)
    act(() => capturedOnMessage?.({ type: "update", data: { ...page, torrents: [b, a] } }))
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(2)
    const replacement = makeTorrent({ hash: "d".repeat(40) })
    act(() => capturedOnMessage?.({ type: "update", data: { ...page, torrents: [a, replacement] } }))
    await flush()
    expect(result.current.target).toMatchObject({ count: 1, hashes: [a.hash] })
  })

  it("finishes a lookup on a moving list and limits repeated checks for the same off-page tick", async () => {
    const page = { ...remaining, total: 5, hasMore: true }
    let finish!: (response: TorrentResponse) => void
    const present = makeResponse({ torrents: [c], total: 1 })
    mockedApi.getTorrents.mockResolvedValueOnce(initial)
      .mockReturnValueOnce(new Promise(done => { finish = done })).mockResolvedValue(present)
    const { result } = renderSelection()
    await flush()
    act(() => result.current.dispatch({ type: "selectOnly", key: c.hash }))
    act(() => capturedOnMessage?.({ type: "init", data: page }))
    act(() => capturedOnMessage?.({ type: "update", data: { ...page, total: 6 } }))
    expect(mockedApi.getTorrents.mock.calls[1][2]?.aborted).toBe(false)
    finish(present)
    await flush()
    for (const hash of ["d", "e", "f"]) {
      const torrents = [a, makeTorrent({ hash: hash.repeat(40) })]
      act(() => capturedOnMessage?.({ type: "update", data: { ...page, torrents } }))
      await flush()
    }
    expect(result.current.target).toMatchObject({ count: 1, hashes: [c.hash] })
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(3)
  })

  it("keeps the tick on lookup failure and retries after a pause on an unchanged page", async () => {
    const page = { ...remaining, total: 5, hasMore: true }
    let attempts = 0
    mockedApi.getTorrents.mockResolvedValueOnce(initial).mockImplementation(async (_, params) => {
      if (!params.filters?.hashes?.length) return page
      if (++attempts === 1) throw new Error("offline")
      return makeResponse()
    })
    const { result } = renderSelection()
    await flush()
    act(() => result.current.dispatch({ type: "selectOnly", key: c.hash }))
    await act(async () => { await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS * 3) })
    await flush()
    expect(attempts).toBe(1)
    expect(result.current.target.count).toBe(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
    await flush()
    expect(result.current.target.count).toBe(0)
  })

  it("clears the last tick when a hash lookup returns the server's empty list", async () => {
    mockedApi.getTorrents.mockResolvedValueOnce(initial)
      .mockResolvedValue(JSON.parse("{\"torrents\":null,\"total\":0,\"hasMore\":false,\"partialResults\":false}"))
    const { result } = renderSelection()
    await flush()
    act(() => result.current.dispatch({ type: "selectOnly", key: c.hash }))
    act(() => capturedOnMessage?.({ type: "init", data: { ...remaining, total: 4, hasMore: true } }))
    await flush()
    expect(result.current.target).toMatchObject({ count: 0, hashes: [] })
  })

  it("keeps a tick that temporarily leaves a filter and ignores a late answer after switching scope", async () => {
    const { result } = renderSelection(makeFilters({ status: ["active"] }))
    await flush()
    act(() => capturedOnMessage?.({ type: "init", data: initial }))
    act(() => result.current.dispatch({ type: "selectOnly", key: c.hash }))
    mockedApi.getTorrents.mockResolvedValueOnce(makeResponse({ torrents: [c], total: 1 }))
    act(() => capturedOnMessage?.({ type: "update", data: remaining }))
    await flush()
    expect(result.current.target).toMatchObject({ count: 1, hashes: [c.hash] })
    expect(mockedApi.getTorrents.mock.calls[1][1].filters?.status).toEqual([])

    let resolve!: (response: TorrentResponse) => void
    mockedApi.getTorrents.mockReturnValueOnce(new Promise(done => { resolve = done }))
    act(() => capturedOnMessage?.({ type: "update", data: makeResponse() }))
    act(() => result.current.dispatch({ type: "scope", scope: "other" }))
    expect(result.current.target.count).toBe(0)
    act(() => result.current.dispatch({ type: "selectOnly", key: c.hash }))
    resolve(makeResponse())
    await flush()
    expect(result.current.target).toMatchObject({ count: 1, hashes: [c.hash] })
  })

  it("never reports fewer selected torrents than the ticks on partial results", async () => {
    mockedApi.getTorrents.mockResolvedValue(initial)
    const { result } = renderSelection()
    await flush()
    act(() => {
      result.current.dispatch({ type: "selectAll" })
      result.current.dispatch({ type: "tick", keys: [c.hash], checked: false })
    })
    act(() => capturedOnMessage?.({ type: "init", data: { ...remaining, partialResults: true } }))
    expect(result.current.target).toMatchObject({ count: 2, previewTorrents: [a, b] })
    expect(result.current.selection.excluded.has(c.hash)).toBe(true)
  })

  it("preserves a tick through a partial Unified result, then drops only the missing copy", async () => {
    const copies = [1, 2].map(instanceId => ({ ...a, instanceId, instanceName: String(instanceId) }))
    const snapshot = makeResponse({ total: 1, isCrossInstance: true, crossInstanceTorrents: [copies[0]] })
    mockedApi.getCrossInstanceTorrents.mockResolvedValue({ ...snapshot, crossInstanceTorrents: copies, total: 2 })
    const { result } = renderHook(() => {
      useTorrentsList(0)
      return useTorrentSelectionContext()
    }, { wrapper: makeWrapper() })
    await flush()
    const keys = copies.map(row => `${row.instanceId}:${row.hash}`)
    act(() => result.current.dispatch({ type: "tick", keys, checked: true }))
    act(() => capturedOnMessage?.({ type: "init", data: { ...snapshot, partialResults: true } }))
    expect([...result.current.selection.selected]).toEqual(keys)
    act(() => capturedOnMessage?.({ type: "update", data: snapshot }))
    expect([...result.current.selection.selected]).toEqual([keys[0]])
  })
})

describe("useTorrentsList", () => {
  it("loads the first single-instance page and exposes torrents/total/hasLoadedAll", async () => {
    const torrents = [
      makeTorrent({ hash: "a", name: "alpha" }),
      makeTorrent({ hash: "b", name: "beta" }),
    ]
    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({ torrents, total: 5, hasMore: true })
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    await flush()

    expect(result.current.torrents).toHaveLength(2)
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ page: 0, limit: 300 }),
      expect.any(AbortSignal)
    )
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b"])
    expect(result.current.totalCount).toBe(5)
    expect(result.current.hasLoadedAll).toBe(false)
    expect(result.current.isLoading).toBe(false)
  })

  it("flips hasLoadedAll true when the first page reports no more pages", async () => {
    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({
        torrents: [makeTorrent({ hash: "a" })],
        total: 1,
        hasMore: false,
      })
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    await flush()

    expect(result.current.torrents).toHaveLength(1)
    expect(result.current.hasLoadedAll).toBe(true)
  })

  it("clears the list and marks loaded when the first page is empty", async () => {
    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({ torrents: [], total: 0, hasMore: false })
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    await flush()

    expect(mockedApi.getTorrents).toHaveBeenCalled()
    expect(result.current.torrents).toEqual([])
    expect(result.current.hasLoadedAll).toBe(true)
    expect(result.current.isLoadingMore).toBe(false)
  })

  it("does not retain pagination loading across a view change", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.search === "new") {
        return new Promise(() => undefined)
      }
      if (params.page === 0) {
        return Promise.resolve(makeResponse({ torrents: [makeTorrent({ hash: "old" })], total: 3, hasMore: true }))
      }
      return new Promise(() => undefined)
    })
    const { result, rerender } = renderHook(
      ({ search }) => useTorrentsList(1, { search, pollingEnabled: false }),
      { wrapper: makeWrapper(), initialProps: { search: "old" } }
    )
    await flush()
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.isLoadingMore).toBe(true)
    rerender({ search: "new" })
    await flush()
    expect(result.current.isLoadingMore).toBe(false)
    act(() => capturedOnMessage?.({
      type: "init",
      data: makeResponse({ torrents: [makeTorrent({ hash: "new" })], total: 3, hasMore: true }),
    }))
    await flush()
    expect(result.current.isLoadingMore).toBe(false)
    mockedApi.getTorrents.mockClear()
    act(() => result.current.loadMore())
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(1, expect.objectContaining({ page: 1, search: "new" }), expect.any(AbortSignal))
  })

  it.each([0, 1])("allows pagination during a background refresh of page %i", async currentPage => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let refreshing = false
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (refreshing && (params.page ?? 0) <= currentPage) {
        return new Promise(() => undefined)
      }
      return Promise.resolve(makeResponse({ torrents: [makeTorrent({ hash: `page-${params.page}` })], total: 5, hasMore: true }))
    })
    const { result } = renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper(queryClient) })
    await flush()
    if (currentPage > 0) {
      act(() => result.current.loadMore())
      await flush()
    }
    await act(async () => vi.advanceTimersByTimeAsync(600))
    refreshing = true
    act(() => { void queryClient.refetchQueries({ queryKey: ["torrents-list"], type: "active" }) })
    await flush()
    expect(result.current.isFetching).toBe(true)
    expect(result.current.isLoadingMore).toBe(false)
    act(() => result.current.loadMore())
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenLastCalledWith(1, expect.objectContaining({ page: currentPage + 1 }), expect.any(AbortSignal))
    expect(result.current.torrents.at(-1)?.hash).toBe(`page-${currentPage + 1}`)
  })

  it("waits for the initial page before allowing pagination", async () => {
    mockedApi.getTorrents.mockReturnValue(new Promise(() => undefined))
    const { result } = renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper() })
    await flush()
    act(() => result.current.loadMore())
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(1)
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(1, expect.objectContaining({ page: 0 }), expect.any(AbortSignal))
  })

  it("retries a failed page without skipping it or sticking in loading", async () => {
    mockedApi.getTorrents.mockResolvedValueOnce(makeResponse({
      torrents: [makeTorrent({ hash: "a" })], total: 3, hasMore: true,
    })).mockRejectedValueOnce(new Error("offline"))
    const { result } = renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper() })
    await flush()
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.isLoadingMore).toBe(false)
    mockedApi.getTorrents.mockResolvedValue(makeResponse({ torrents: [makeTorrent({ hash: "b" })], total: 3, hasMore: true }))
    await act(async () => vi.advanceTimersByTimeAsync(600))
    act(() => result.current.loadMore())
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenLastCalledWith(1, expect.objectContaining({ page: 1 }), expect.any(AbortSignal))
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])
    expect(result.current.isLoadingMore).toBe(false)
  })

  it("appends the next page via loadMore without replacing the first page", async () => {
    const page0 = [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })]
    const page1 = [makeTorrent({ hash: "c" }), makeTorrent({ hash: "d" })]

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({ torrents: page0, total: 4, hasMore: true }))
      }
      return Promise.resolve(makeResponse({ torrents: page1, total: 4, hasMore: false }))
    })

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    await flush()
    expect(result.current.torrents).toHaveLength(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })

    act(() => {
      result.current.loadMore()
    })

    await flush()

    expect(result.current.torrents).toHaveLength(4)
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "c", "d"])
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ page: 1 }),
      expect.any(AbortSignal)
    )
    expect(result.current.hasLoadedAll).toBe(true)
  })

  it("keeps hasLoadedAll false on an appended page when total still exceeds the loaded count", async () => {
    const page0 = [makeTorrent({ hash: "a" })]
    const page1 = [makeTorrent({ hash: "b" })]

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({ torrents: page0, total: 9, hasMore: true }))
      }
      return Promise.resolve(makeResponse({ torrents: page1, total: 9, hasMore: false }))
    })

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    await flush()
    expect(result.current.torrents).toHaveLength(1)
    expect(result.current.hasLoadedAll).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()

    expect(result.current.torrents).toHaveLength(2)
    expect(result.current.totalCount).toBe(9)
    expect(result.current.hasLoadedAll).toBe(false)
  })

  it("refreshes rows on every loaded page when active queries refetch after a mutation", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
          total: 4,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: "c" }), makeTorrent({ hash: "d" })],
        total: 4,
        hasMore: false,
      }))
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper(queryClient) }
    )

    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "c", "d"])

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a", category: "tv" }), makeTorrent({ hash: "b" })],
          total: 4,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: "c", category: "tv" }), makeTorrent({ hash: "d" })],
        total: 4,
        hasMore: false,
      }))
    })

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["torrents-list", 1], exact: false, type: "active" })
    })
    await flush()

    const byHash = new Map(result.current.torrents.map(t => [t.hash, t]))
    expect(byHash.get("a")?.category).toBe("tv")
    expect(byHash.get("c")?.category).toBe("tv")
  })

  it("drops a row deleted from a later page once the post-mutation refetch lands", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
          total: 4,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: "c" }), makeTorrent({ hash: "d" })],
        total: 4,
        hasMore: false,
      }))
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper(queryClient) }
    )

    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "c", "d"])

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
          total: 3,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: "d" })],
        total: 3,
        hasMore: false,
      }))
    })

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["torrents-list", 1], exact: false, type: "active" })
    })
    await flush()

    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "d"])
    expect(result.current.totalCount).toBe(3)
  })

  it("refreshes later cross-instance pages when active queries refetch after a mutation", async () => {
    const page0Rows = [
      { ...makeTorrent({ hash: "a", name: "alpha" }), instanceId: 1, instanceName: "one" },
    ] as CrossInstanceTorrent[]
    const page1Rows = [
      { ...makeTorrent({ hash: "b", name: "beta" }), instanceId: 2, instanceName: "two" },
    ] as CrossInstanceTorrent[]

    mockedApi.getCrossInstanceTorrents.mockImplementation((params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          isCrossInstance: true,
          cross_instance_torrents: page0Rows,
          total: 2,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        isCrossInstance: true,
        cross_instance_torrents: page1Rows,
        total: 2,
        hasMore: false,
      }))
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(
      () => useTorrentsList(0, { pollingEnabled: false }),
      { wrapper: makeWrapper(queryClient) }
    )

    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b"])

    mockedApi.getCrossInstanceTorrents.mockImplementation((params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          isCrossInstance: true,
          cross_instance_torrents: page0Rows,
          total: 2,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        isCrossInstance: true,
        cross_instance_torrents: [
          { ...makeTorrent({ hash: "b", name: "beta-renamed" }), instanceId: 2, instanceName: "two" },
        ] as CrossInstanceTorrent[],
        total: 2,
        hasMore: false,
      }))
    })

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["torrents-list", 0], exact: false, type: "active" })
    })
    await flush()

    expect(result.current.torrents.find(t => t.hash === "b")?.name).toBe("beta-renamed")
  })

  it("fetches only the new page on a pagination step, not the whole loaded window", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
          total: 6,
          hasMore: true,
        }))
      }
      if (params.page === 1) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "c" }), makeTorrent({ hash: "d" })],
          total: 6,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: "e" }), makeTorrent({ hash: "f" })],
        total: 6,
        hasMore: false,
      }))
    })

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    await flush()
    const pageCalls = () => mockedApi.getTorrents.mock.calls.map(([, params]) => params.page)
    const page0CallsAfterLoad = pageCalls().filter(page => page === 0).length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()

    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "c", "d", "e", "f"])
    expect(pageCalls().filter(page => page === 0).length).toBe(page0CallsAfterLoad)
    expect(pageCalls().filter(page => page === 1).length).toBe(1)
    expect(pageCalls().filter(page => page === 2).length).toBe(1)
  })

  it("polls every loaded page regardless of row state", async () => {
    let refreshed = false
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
          total: refreshed ? 3 : 4,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: refreshed
          ? [makeTorrent({ hash: "c", state: "uploading", progress: 1, dlspeed: 0 })]
          : [makeTorrent({ hash: "c", state: "downloading", progress: 0.99, dlspeed: 1024 }), makeTorrent({ hash: "d" })],
        total: refreshed ? 3 : 4,
        hasMore: false,
      }))
    })

    const { result } = renderHook(
      () => useTorrentsList(1),
      { wrapper: makeWrapper() }
    )

    await flush()
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    act(() => capturedOnMessage?.({
      type: "init",
      data: makeResponse({
        torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
        total: 4,
        hasMore: true,
      }),
    }))
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "c", "d"])

    const pageCalls = () => mockedApi.getTorrents.mock.calls.map(([, params]) => params.page)
    const page0CallsAfterLoad = pageCalls().filter(page => page === 0).length
    const page1CallsAfterLoad = pageCalls().filter(page => page === 1).length

    refreshed = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOADED_WINDOW_POLL_INTERVAL_MS)
    })
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    await flush()
    expect(pageCalls().filter(page => page === 0).length).toBe(page0CallsAfterLoad + 1)
    expect(pageCalls().filter(page => page === 1).length).toBe(page1CallsAfterLoad + 1)
    expect(mockedApi.getTorrents.mock.calls.slice(-2).every(([, params]) => params.preferCached === true)).toBe(true)
    expect(result.current.torrents.find(t => t.hash === "c")?.state).toBe("uploading")
    expect(result.current.torrents.find(t => t.hash === "c")?.progress).toBe(1)
    expect(result.current.torrents.some(t => t.hash === "d")).toBe(false)
  })

  it.each([false, true])("keeps newer streamed rows over an older loaded window (cross-instance: %s)", async crossInstance => {
    const instanceId = crossInstance ? 0 : 1
    const listResponse = (overrides: Partial<TorrentResponse>) => {
      const response = makeResponse(overrides)
      return crossInstance ? {
        ...response,
        torrents: [],
        isCrossInstance: true,
        crossInstanceTorrents: response.torrents?.map(torrent => ({
          ...torrent,
          hash: torrent.hash === "b" ? "a" : torrent.hash,
          instanceId: torrent.hash === "b" ? 2 : 1,
          instanceName: torrent.hash === "b" ? "two" : "one",
        })),
      } : response
    }
    const oldPageZero = listResponse({
      torrents: [
        makeTorrent({ hash: "a", state: "downloading", progress: 0.99, dlspeed: 1024 }),
        makeTorrent({ hash: "b" }),
      ],
      total: 4,
      hasMore: true,
    })
    const pageOne = listResponse({
      torrents: [makeTorrent({ hash: "c" }), makeTorrent({ hash: "d" })],
      total: 4,
      hasMore: false,
    })
    let delayWindowRefresh = false
    let resolvePageZero: (response: TorrentResponse) => void = () => undefined

    const fetchPage = (params: { page?: number }) => {
      if (params.page === 0) {
        if (delayWindowRefresh) {
          return new Promise<TorrentResponse>(resolve => {
            resolvePageZero = resolve
          })
        }
        return Promise.resolve(oldPageZero)
      }
      return Promise.resolve(pageOne)
    }
    mockedApi.getTorrents.mockImplementation((_id, params) => fetchPage(params))
    mockedApi.getCrossInstanceTorrents.mockImplementation(fetchPage)

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { result, rerender, unmount } = renderHook(
      () => useTorrentsList(instanceId, { pollingEnabled: false }),
      { wrapper: makeWrapper(queryClient) }
    )

    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    const rowKeys = (rows: Torrent[]) => rows.map(torrent => crossInstance ? `${(torrent as CrossInstanceTorrent).instanceId}:${torrent.hash}` : torrent.hash)
    const expectedKeys = crossInstance ? ["1:a", "2:a", "1:c", "1:d"] : ["a", "b", "c", "d"]
    expect(rowKeys(result.current.torrents)).toEqual(expectedKeys)

    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    rerender()
    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: oldPageZero,
      })
    })
    await flush()

    delayWindowRefresh = true
    let refresh: Promise<void>
    act(() => {
      refresh = queryClient.refetchQueries({
        queryKey: ["torrents-list", instanceId],
        exact: false,
        type: "active",
      })
    })
    await flush()

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: listResponse({
          torrents: [
            makeTorrent({ hash: "a", state: "uploading", progress: 1, dlspeed: 0 }),
            makeTorrent({ hash: "b" }),
          ],
          total: 4,
          hasMore: true,
        }),
      })
    })
    expect(result.current.torrents.find(torrent => torrent.hash === "a")?.state).toBe("uploading")

    act(() => {
      resolvePageZero(oldPageZero)
    })
    await act(async () => {
      await refresh!
    })
    await flush()

    const completed = result.current.torrents.find(torrent => torrent.hash === "a")
    expect(completed?.state).toBe("uploading")
    expect(completed?.progress).toBe(1)
    expect(rowKeys(result.current.torrents)).toEqual(expectedKeys)

    if (crossInstance) {
      expect(mockedApi.getCrossInstanceTorrents.mock.calls.slice(-2).map(([params]) => params.page).sort()).toEqual([0, 1])
    } else {
      const refreshCalls = mockedApi.getTorrents.mock.calls.slice(-2)
      expect(refreshCalls).toHaveLength(2)
      expect(refreshCalls.every(([, params]) => params.preferCached)).toBe(true)
    }
    unmount()
    const remounted = renderHook(
      () => useTorrentsList(instanceId, { pollingEnabled: false }),
      { wrapper: makeWrapper(queryClient) }
    )
    await flush()
    act(() => remounted.result.current.loadMore())
    await flush()
    expect(rowKeys(remounted.result.current.torrents)).toEqual(expectedKeys)
    expect(remounted.result.current.torrents.find(torrent => torrent.hash === "a")?.state).toBe("uploading")
  })

  it("keeps an optimistic page-zero delete after a newer stream frame", async () => {
    const pageZero = makeResponse({ torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })], total: 4, hasMore: true })
    mockedApi.getTorrents.mockImplementation((_id, params) => Promise.resolve(params.page === 0 ? pageZero : makeResponse({
      torrents: [makeTorrent({ hash: "c" }), makeTorrent({ hash: "d" })], total: 4, hasMore: false,
    })))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result, rerender } = renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper(queryClient) })
    await flush()
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    rerender()
    act(() => capturedOnMessage?.({ type: "init", data: pageZero }))
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    act(() => result.current.loadMore())
    await flush()
    await act(async () => { await queryClient.refetchQueries({ queryKey: ["torrents-list", 1], type: "active" }) })
    await flush()
    act(() => capturedOnMessage?.({ type: "update", data: { ...pageZero, torrents: [makeTorrent({ hash: "a", progress: 0.8 }), makeTorrent({ hash: "b" })] } }))
    await flush()
    act(() => queryClient.setQueriesData<TorrentResponse>({ queryKey: ["torrents-list", 1] }, data => data && ({
      ...data, torrents: data.torrents.filter(torrent => torrent.hash !== "a"), total: data.total - 1,
    })))
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["b", "c", "d"])
  })

  it("preserves a stream frame received before the window effect commits", async () => {
    const pageZero = makeResponse({
      torrents: [makeTorrent({ hash: "a", state: "downloading" }), makeTorrent({ hash: "b" })],
      total: 4,
      hasMore: true,
    })
    let pageOne = makeResponse({
      torrents: [makeTorrent({ hash: "c", progress: 0.1 }), makeTorrent({ hash: "d" })],
      total: 4,
      hasMore: false,
    })
    mockedApi.getTorrents.mockImplementation((_id, params) =>
      Promise.resolve(params.page === 0 ? pageZero : pageOne)
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result, rerender, unmount } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper(queryClient) }
    )
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    act(() => result.current.loadMore())
    await flush()
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    rerender()
    act(() => capturedOnMessage?.({ type: "init", data: pageZero }))
    await flush()

    pageOne = { ...pageOne, torrents: [makeTorrent({ hash: "c", progress: 0.8 }), makeTorrent({ hash: "d" })] }
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["torrents-list", 1], type: "active" })
      capturedOnMessage?.({
        type: "update",
        data: {
          ...pageZero,
          torrents: [makeTorrent({ hash: "a", state: "uploading" }), makeTorrent({ hash: "b" })],
        },
      })
    })
    await flush()

    expect(result.current.torrents.find(torrent => torrent.hash === "a")?.state).toBe("uploading")
    expect(result.current.torrents.find(torrent => torrent.hash === "c")?.progress).toBe(0.8)
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b", "c", "d"])
    unmount()
  })

  it("keeps a row that reflows across a page boundary mid-fetch as a single entry", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })],
          total: 3,
          hasMore: true,
        }))
      }
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: "b" }), makeTorrent({ hash: "c" })],
        total: 3,
        hasMore: false,
      }))
    })

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()

    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b", "c"])
  })

  it("loadMore is a no-op while hasLoadedAll", async () => {
    mockedApi.getTorrents.mockResolvedValueOnce(
      makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 1, hasMore: false })
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    await flush()
    expect(result.current.hasLoadedAll).toBe(true)

    const callsAfterLoad = mockedApi.getTorrents.mock.calls.length

    act(() => {
      result.current.loadMore()
    })
    await flush()

    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(callsAfterLoad)
    expect(result.current.torrents).toHaveLength(1)
  })

  it("advances consecutive pages immediately once settled, while throttling error retries for 500ms", async () => {
    const page0 = [makeTorrent({ hash: "a" })]
    const page1 = [makeTorrent({ hash: "b" })]
    const page2 = [makeTorrent({ hash: "c" })]
    let failPage2 = true

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({ torrents: page0, total: 3, hasMore: true }))
      }
      if (params.page === 1) {
        return Promise.resolve(makeResponse({ torrents: page1, total: 3, hasMore: true }))
      }
      if (failPage2) {
        failPage2 = false
        return Promise.reject(new Error("page 2 failed"))
      }
      return Promise.resolve(makeResponse({ torrents: page2, total: 3, hasMore: true }))
    })

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    await flush()
    expect(result.current.torrents).toHaveLength(1)

    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents).toHaveLength(2)

    expect(result.current.isLoadingMore).toBe(false)
    expect(result.current.isFetching).toBe(false)

    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ page: 2 }),
      expect.any(AbortSignal)
    )
    expect(result.current.torrents).toHaveLength(2)
    const callsAfterFailure = mockedApi.getTorrents.mock.calls.length

    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(callsAfterFailure)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents).toHaveLength(3)
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(callsAfterFailure + 1)
  })

  it("loads one page when two scroll callbacks of one render call loadMore", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => Promise.resolve(makeResponse({
      torrents: [makeTorrent({ hash: `page-${params.page}` })],
      total: 3,
      hasMore: true,
    })))

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })

    const { loadMore } = result.current
    act(() => {
      loadMore()
      loadMore()
    })
    await flush()

    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["page-0", "page-1"])
    expect(mockedApi.getTorrents).not.toHaveBeenCalledWith(1, expect.objectContaining({ page: 2 }), expect.anything())
  })

  it("keeps pagination alive without replacing newer streamed rows or metadata", async () => {
    let pageOneSignal: AbortSignal | undefined
    let resolvePageOne: ((response: TorrentResponse) => void) | undefined
    const pageOneRequest = new Promise<TorrentResponse>(resolve => {
      resolvePageOne = resolve
    })

    mockedApi.getTorrents.mockImplementation((_instanceId, params, signal) => {
      if (params.page === 0) {
        return Promise.resolve(makeResponse({
          torrents: [makeTorrent({ hash: "a" })],
          total: 3,
          hasMore: true,
        }))
      }

      pageOneSignal = signal
      return pageOneRequest
    })

    const { result, unmount } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()

    expect(pageOneSignal).toBeInstanceOf(AbortSignal)
    expect(result.current.isLoadingMore).toBe(true)

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({
          torrents: [makeTorrent({ hash: "a", name: "streamed-a" }), makeTorrent({ hash: "b", progress: 1, state: "uploading" })],
          total: 4,
          hasMore: true,
        }),
      })
    })
    await flush()

    expect(pageOneSignal?.aborted).toBe(false)

    act(() => {
      resolvePageOne?.(makeResponse({
        torrents: [makeTorrent({ hash: "b" }), makeTorrent({ hash: "c" })],
        total: 3,
        hasMore: false,
      }))
    })
    await flush()

    expect(result.current.isLoadingMore).toBe(false)
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b", "c"])
    expect(result.current.totalCount).toBe(4)
    expect(result.current.hasLoadedAll).toBe(false)
    expect(result.current.torrents.find(torrent => torrent.hash === "b")?.progress).toBe(1)
    expect(result.current.torrents.find(torrent => torrent.hash === "b")?.state).toBe("uploading")
    unmount()
  })

  it("resets pagination state and re-fetches page 0 when filters change", async () => {
    const initial = [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })]
    const filtered = [makeTorrent({ hash: "z" })]

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.filters?.status?.includes("downloading")) {
        return Promise.resolve(makeResponse({ torrents: filtered, total: 1, hasMore: false }))
      }
      return Promise.resolve(makeResponse({ torrents: initial, total: 5, hasMore: true }))
    })

    const { result, rerender } = renderHook(
      ({ filters }: { filters?: TorrentFilters }) => useTorrentsList(1, { filters }),
      { wrapper: makeWrapper(), initialProps: { filters: undefined } as { filters?: TorrentFilters } }
    )

    await flush()
    expect(result.current.torrents).toHaveLength(2)
    expect(result.current.hasLoadedAll).toBe(false)

    rerender({ filters: { status: ["downloading"] } as TorrentFilters })

    await flush()

    expect(result.current.torrents).toEqual(
      expect.arrayContaining([expect.objectContaining({ hash: "z" })])
    )
    expect(result.current.torrents).toHaveLength(1)
    expect(result.current.hasLoadedAll).toBe(true)
  })

  it("keeps the rows of the old filter on screen until the rows of the new filter arrive", async () => {
    const initial = [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })]
    const filtered = [makeTorrent({ hash: "z" })]
    let answerFiltered: (response: TorrentResponse) => void = () => {}

    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.filters?.status?.includes("downloading")) {
        return new Promise(resolve => {
          answerFiltered = resolve
        })
      }
      return Promise.resolve(makeResponse({ torrents: initial, total: 2, hasMore: false }))
    })

    const { result, rerender } = renderHook(
      ({ filters }: { filters?: TorrentFilters }) => useTorrentsList(1, { filters }),
      { wrapper: makeWrapper(), initialProps: { filters: undefined } as { filters?: TorrentFilters } }
    )
    await flush()
    expect(result.current.showsPreviousScope).toBe(false)

    rerender({ filters: { status: ["downloading"] } as TorrentFilters })
    await flush()

    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])
    expect(result.current.showsPreviousScope).toBe(true)
    expect(result.current.isLoading).toBe(true)
    expect(result.current.totalCount).toBe(2)

    answerFiltered(makeResponse({ torrents: filtered, total: 1, hasMore: false }))
    await flush()

    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["z"])
    expect(result.current.showsPreviousScope).toBe(false)
    expect(result.current.totalCount).toBe(1)
  })

  it("shows an empty list, not the old rows, when the new filter matches nothing, and keeps none of them while the next filter loads", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => {
      if (params.filters?.status?.includes("downloading")) {
        return Promise.resolve(makeResponse({ torrents: [], total: 0, hasMore: false }))
      }
      if (params.filters?.status?.includes("seeding")) {
        return new Promise(() => {})
      }
      return Promise.resolve(makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 1, hasMore: false }))
    })

    const { result, rerender } = renderHook(
      ({ filters }: { filters?: TorrentFilters }) => useTorrentsList(1, { filters }),
      { wrapper: makeWrapper(), initialProps: { filters: undefined } as { filters?: TorrentFilters } }
    )
    await flush()

    rerender({ filters: { status: ["downloading"] } as TorrentFilters })
    await flush()
    expect(result.current.torrents).toEqual([])
    expect(result.current.showsPreviousScope).toBe(false)

    rerender({ filters: { status: ["seeding"] } as TorrentFilters })
    await flush()

    expect(result.current.torrents).toEqual([])
    expect(result.current.showsPreviousScope).toBe(false)
    expect(result.current.totalCount).toBe(0)
  })

  it("never shows the rows of another instance while a new instance loads", async () => {
    mockedApi.getTorrents.mockImplementation((instanceId) => instanceId === 1
      ? Promise.resolve(makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 1, hasMore: false }))
      : new Promise(() => {}))

    const { result, rerender } = renderHook(
      ({ instanceId }: { instanceId: number }) => useTorrentsList(instanceId),
      { wrapper: makeWrapper(), initialProps: { instanceId: 1 } }
    )
    await flush()
    expect(result.current.torrents).toHaveLength(1)

    rerender({ instanceId: 2 })
    await flush()

    expect(result.current.torrents).toEqual([])
    expect(result.current.showsPreviousScope).toBe(false)
  })

  it("shows a pending edit over the streamed rows, keeps it across a stream frame, and drops it when the request fails", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const rows = [makeTorrent({ hash: "a", state: "uploading", progress: 1, category: "old" }), makeTorrent({ hash: "b", category: "old" })]

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()
    act(() => capturedOnMessage?.({ type: "init", data: makeResponse({ torrents: rows, total: 2, hasMore: false }) }))
    await flush()

    let editId = 0
    act(() => {
      editId = beginTorrentEdit([{ instanceId: 1, hash: "a" }], predictRowEdit({ action: "setCategory", category: "tv" }))
    })
    expect(result.current.torrents.map(torrent => torrent.category)).toEqual(["tv", "old"])

    act(() => capturedOnMessage?.({ type: "update", data: makeResponse({ torrents: rows.map(row => ({ ...row, upspeed: 5 })), total: 2, hasMore: false }) }))
    await flush()
    expect(result.current.torrents.map(torrent => torrent.category)).toEqual(["tv", "old"])

    act(() => dropTorrentEdit(editId))
    expect(result.current.torrents.map(torrent => torrent.category)).toEqual(["old", "old"])
  })

  it("takes a row that a pending delete hides out of the total", async () => {
    mockedApi.getTorrents.mockResolvedValue(makeResponse({ torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })], total: 2, hasMore: false }))

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()

    act(() => {
      beginTorrentEdit([{ instanceId: 1, hash: "a" }], predictRowEdit({ action: "delete", deleteFiles: false }))
    })

    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["b"])
    expect(result.current.totalCount).toBe(1)
  })

  it("routes cross-seed filters to the cross-instance endpoint and disables streaming", async () => {
    const crossTorrents = [
      { ...makeTorrent({ hash: "a" }), instanceId: 1, instanceName: "one" },
    ] as CrossInstanceTorrent[]
    mockedApi.getCrossInstanceTorrents.mockResolvedValue(
      makeResponse({
        isCrossInstance: true,
        crossInstanceTorrents: crossTorrents,
        total: 1,
        hasMore: false,
      })
    )

    const filters: TorrentFilters = {
      expr: "Hash == \"aaaa\" || Hash == \"bbbb\"",
    } as TorrentFilters

    const { result } = renderHook(() => useTorrentsList(1, { filters }), {
      wrapper: makeWrapper(),
    })

    await flush()

    expect(result.current.torrents).toHaveLength(1)
    expect(result.current.isCrossSeedFiltering).toBe(true)
    expect(result.current.isCrossInstanceEndpoint).toBe(true)
    expect(mockedApi.getCrossInstanceTorrents).toHaveBeenCalled()
    expect(mockedApi.getTorrents).not.toHaveBeenCalled()
    expect(lastStreamParams).toBeNull()
    expect(lastStreamOptions?.enabled).toBe(false)
  })

  it("uses the cross-instance endpoint for the all-instances view with no capabilities", async () => {
    const crossTorrents = [
      { ...makeTorrent({ hash: "a" }), instanceId: 1, instanceName: "one" },
      { ...makeTorrent({ hash: "b" }), instanceId: 2, instanceName: "two" },
    ] as CrossInstanceTorrent[]
    mockedApi.getCrossInstanceTorrents.mockResolvedValue(
      makeResponse({
        isCrossInstance: true,
        cross_instance_torrents: crossTorrents,
        total: 2,
        hasMore: false,
      })
    )

    const { result } = renderHook(() => useTorrentsList(0), { wrapper: makeWrapper() })

    await flush()

    expect(result.current.torrents).toHaveLength(2)
    expect(result.current.isAllInstancesView).toBe(true)
    expect(result.current.isCrossInstanceEndpoint).toBe(true)
    expect(result.current.capabilities).toBeUndefined()
    expect(result.current.supportsTorrentCreation).toBe(false)
    expect(mockedApi.getCrossInstanceTorrents).toHaveBeenCalled()
  })

  describe("a Web API version in the torrent list", () => {
    function renderWithCapabilities() {
      const getCapabilities = vi.fn()
        .mockResolvedValueOnce({ webAPIVersion: "2.15.1" })
        .mockResolvedValue({ webAPIVersion: "2.9.3" })
      const rendered = renderHook(() => ({
        capabilities: useQuery({ queryKey: ["instance-capabilities", 1], queryFn: getCapabilities }).data,
        list: useTorrentsList(1, { pollingEnabled: false }),
      }), { wrapper: makeWrapper() })
      return { getCapabilities, ...rendered }
    }

    it("starts a capabilities request from a stream frame only when the version changes", async () => {
      streamState = { ...DISCONNECTED, connected: true, initialized: true }
      mockedApi.getTorrents.mockImplementation((_instanceId, params) => Promise.resolve(makeResponse({
        torrents: [makeTorrent({ hash: params.page === 0 ? "a" : "b" })],
        total: 2,
        hasMore: params.page === 0,
      })))
      const { getCapabilities, result } = renderWithCapabilities()
      await flush()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600)
      })
      act(() => {
        result.current.list.loadMore()
      })
      await flush()
      expect(mockedApi.getTorrents).toHaveBeenLastCalledWith(1, expect.objectContaining({ page: 1 }), expect.anything())
      expect(getCapabilities).toHaveBeenCalledTimes(1)

      act(() => {
        capturedOnMessage?.({ type: "init", data: makeResponse({ webAPIVersions: { 1: "2.15.1" } }) })
      })
      await flush()
      expect(getCapabilities).toHaveBeenCalledTimes(1)
      expect(result.current.capabilities?.webAPIVersion).toBe("2.15.1")

      act(() => {
        capturedOnMessage?.({ type: "init", data: makeResponse({ webAPIVersions: { 1: "2.9.3" } }) })
      })
      await flush()
      expect(getCapabilities).toHaveBeenCalledTimes(2)
      expect(result.current.capabilities?.webAPIVersion).toBe("2.9.3")
    })

    it("starts a capabilities request from a REST page when the version changes", async () => {
      mockedApi.getTorrents.mockResolvedValue(makeResponse({ webAPIVersions: { 1: "2.9.3" } }))
      const { getCapabilities, result } = renderWithCapabilities()
      await flush()

      expect(mockedApi.getTorrents).toHaveBeenCalled()
      expect(getCapabilities).toHaveBeenCalledTimes(2)
      expect(result.current.capabilities?.webAPIVersion).toBe("2.9.3")
    })
  })

  it("merges a streamed snapshot and disables polling while connected", async () => {
    const streamedTorrents: Torrent[] = [
      makeTorrent({ hash: "s1", name: "streamed-one" }),
      makeTorrent({ hash: "s2", name: "streamed-two" }),
    ]

    streamState = { ...DISCONNECTED, connected: true, initialized: true }

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    expect(lastStreamParams).not.toBeNull()
    expect(typeof capturedOnMessage).toBe("function")

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: streamedTorrents, total: 2, hasMore: false }),
      })
    })

    await flush()

    expect(result.current.torrents).toHaveLength(2)
    expect(result.current.torrents.map(t => t.hash)).toEqual(["s1", "s2"])
    expect(result.current.totalCount).toBe(2)
    expect(result.current.isStreaming).toBe(true)
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(1)
    expect(mockedApi.getTorrents.mock.calls[0]?.[2]?.aborted).toBe(true)
  })

  it("keeps the accepted stream cache successful and idle after cancelling REST", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let resolveRequest!: (response: TorrentResponse) => void
    mockedApi.getTorrents.mockReturnValue(new Promise(resolve => { resolveRequest = resolve }))
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper(queryClient) })
    await flush()
    const snapshot = makeResponse({ torrents: [makeTorrent({ hash: "stream" })], total: 1, hasMore: false })
    act(() => capturedOnMessage?.({ type: "init", data: snapshot }))
    await flush()
    act(() => resolveRequest(makeResponse({ torrents: [makeTorrent({ hash: "rest" })] })))
    await flush()
    const query = queryClient.getQueryCache().findAll({ queryKey: ["torrents-list"] })[0]
    expect(query.state.data).toMatchObject({ torrents: [{ hash: "stream" }] })
    expect(query.state.status).toBe("success")
    expect(query.state.fetchStatus).toBe("idle")
    expect(query.state.error).toBeNull()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["stream"])
  })

  it("keeps REST enabled when a shared stream has no baseline for this listener", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({
        torrents: [makeTorrent({ hash: "rest" })],
        total: 1,
        hasMore: false,
      })
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()

    expect(mockedApi.getTorrents).toHaveBeenCalled()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["rest"])
    expect(result.current.isStreaming).toBe(false)
  })

  it("uses REST fallback while retained stream data is stalled", async () => {
    streamState = {
      ...DISCONNECTED,
      connected: true,
      initialized: true,
    }
    let request = 0
    mockedApi.getTorrents.mockImplementation(() => {
      request += 1
      return Promise.resolve(makeResponse({
        torrents: [makeTorrent({
          hash: request === 1 ? "initial-rest" : "fallback-rest",
          name: request === 1 ? "initial REST" : "REST fallback",
        })],
        total: 1,
        hasMore: false,
      }))
    })

    const { result, rerender } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({
          torrents: [makeTorrent({ hash: "stream", name: "retained stream row" })],
          total: 1,
          hasMore: false,
        }),
      })
    })
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["stream"])

    streamState = { ...streamState, dataStalled: true }
    rerender()
    await flush()

    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(2)
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["fallback-rest"])
    expect(result.current.isStreaming).toBe(false)
    expect(result.current.streamConnected).toBe(false)
  })

  it("preserves last stream counts when a connected stream snapshot omits counts", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const counts = makeCounts()

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false, counts }),
      })
    })
    await flush()
    expect(result.current.counts).toBe(counts)

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false }),
      })
    })
    await flush()

    expect(result.current.counts).toBe(counts)
    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(1)
    expect(mockedApi.getTorrents.mock.calls[0]?.[2]?.aborted).toBe(true)
  })

  it("keeps explicit zero stream counts authoritative over preserved counts", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const previousCounts = makeCounts()
    const zeroCounts = makeCounts({
      status: { all: 0 },
      trackers: {},
      total: 0,
    })

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false, counts: previousCounts }),
      })
    })
    await flush()

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [], total: 0, hasMore: false, counts: zeroCounts }),
      })
    })
    await flush()

    expect(result.current.counts).toEqual(zeroCounts)
  })

  it("does not preserve stream counts across filter scope changes", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const counts = makeCounts()
    const downloadingFilter = { status: ["downloading"] } as TorrentFilters

    const { result, rerender } = renderHook(
      ({ filters }: { filters?: TorrentFilters }) => useTorrentsList(1, { filters }),
      { wrapper: makeWrapper(), initialProps: { filters: undefined } as { filters?: TorrentFilters } }
    )

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false, counts }),
      })
    })
    await flush()
    expect(result.current.counts).toBe(counts)

    rerender({ filters: downloadingFilter })
    await flush()
    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s2" })], total: 1, hasMore: false }),
      })
    })
    await flush()

    expect(result.current.counts).toBeUndefined()
  })

  it("ignores full stream frames from a previous scope after search changes", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }

    const { result, rerender } = renderHook(
      ({ search }: { search?: string }) => useTorrentsList(1, { pollingEnabled: false, search }),
      { wrapper: makeWrapper(), initialProps: { search: undefined } as { search?: string } }
    )

    const previousOnMessage = capturedOnMessage
    expect(typeof previousOnMessage).toBe("function")

    act(() => {
      previousOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "old" })], total: 1, hasMore: false }),
      })
    })
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["old"])

    rerender({ search: "new scope" })
    await flush()
    expect(result.current.torrents).toEqual([])

    act(() => {
      previousOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "stale" })], total: 1, hasMore: false }),
      })
    })
    await flush()
    expect(result.current.torrents).toEqual([])
    expect(result.current.totalCount).toBe(0)

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "fresh" })], total: 1, hasMore: false }),
      })
    })
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["fresh"])
    expect(result.current.totalCount).toBe(1)
  })

  it("keeps the committed stream callback active when a scope render is abandoned", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const pending = new Promise<never>(() => undefined)
    let committedList: ReturnType<typeof useTorrentsList> | undefined

    function Probe({ search, suspend }: { search?: string; suspend?: boolean }) {
      const list = useTorrentsList(1, { pollingEnabled: false, search })

      useEffect(() => {
        committedList = list
      }, [list])

      if (suspend) {
        throw pending
      }

      return null
    }

    const view = render(
      <Suspense fallback={null}>
        <Probe search={undefined} />
      </Suspense>,
      { wrapper: makeWrapper() }
    )

    const committedOnMessage = capturedOnMessage
    expect(typeof committedOnMessage).toBe("function")

    act(() => {
      committedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "old" })], total: 1, hasMore: false }),
      })
    })
    await flush()
    expect(committedList?.torrents.map(t => t.hash)).toEqual(["old"])

    act(() => {
      startTransition(() => {
        view.rerender(
          <Suspense fallback={null}>
            <Probe search="abandoned" suspend />
          </Suspense>
        )
      })
    })
    await flush()

    act(() => {
      committedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "still-active" })], total: 1, hasMore: false }),
      })
    })
    await flush()

    expect(committedList?.torrents.map(t => t.hash)).toEqual(["still-active"])
    expect(committedList?.totalCount).toBe(1)
  })

  it("does not publish counts from an abandoned stream render", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const committedCounts = makeCounts({ status: { all: 1 }, total: 1 })
    const abandonedCounts = makeCounts({ status: { all: 2 }, total: 2 })
    const pending = new Promise<never>(() => undefined)
    let suspendAfterHook = false
    let committedList: ReturnType<typeof useTorrentsList> | undefined

    function Probe() {
      const list = useTorrentsList(1)

      useEffect(() => {
        committedList = list
      }, [list])

      if (suspendAfterHook) {
        throw pending
      }

      return null
    }

    render(
      <Suspense fallback={null}>
        <Probe />
      </Suspense>,
      { wrapper: makeWrapper() }
    )

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false, counts: committedCounts }),
      })
    })
    await flush()
    expect(committedList?.counts).toBe(committedCounts)

    suspendAfterHook = true
    act(() => {
      startTransition(() => {
        capturedOnMessage?.({
          type: "update",
          data: makeResponse({ torrents: [makeTorrent({ hash: "s2" })], total: 2, hasMore: false, counts: abandonedCounts }),
        })
      })
    })
    await flush()
    expect(committedList?.counts).toBe(committedCounts)

    suspendAfterHook = false
    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false }),
      })
    })
    await flush()

    expect(committedList?.counts).toBe(committedCounts)
  })

  it("merges a streamed cross-instance snapshot for the all-instances view and survives REST pagination (#1983)", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }

    const page0Rows = [
      { ...makeTorrent({ hash: "x", name: "x-on-1" }), instanceId: 1, instanceName: "one" },
      { ...makeTorrent({ hash: "x", name: "x-on-2" }), instanceId: 2, instanceName: "two" },
    ] as CrossInstanceTorrent[]
    const aggregateCounts = makeCounts({ status: { all: 2 }, total: 2 })

    const laterPageRow = [
      { ...makeTorrent({ hash: "y", name: "y-on-1" }), instanceId: 1, instanceName: "one" },
    ] as CrossInstanceTorrent[]

    mockedApi.getCrossInstanceTorrents.mockImplementation((params) => {
      if (params.page === 0) {
        return Promise.resolve(
          makeResponse({ isCrossInstance: true, cross_instance_torrents: page0Rows, total: 10, hasMore: true })
        )
      }
      return Promise.resolve(
        makeResponse({ isCrossInstance: true, cross_instance_torrents: laterPageRow, total: 10, hasMore: true })
      )
    })

    const { result } = renderHook(
      () => useTorrentsList(0, { pollingEnabled: false }),
      { wrapper: makeWrapper() }
    )

    expect(lastStreamParams).not.toBeNull()
    expect(typeof capturedOnMessage).toBe("function")

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({
          isCrossInstance: true,
          cross_instance_torrents: page0Rows,
          total: 10,
          hasMore: true,
          counts: aggregateCounts,
        }),
      })
    })
    await flush()

    expect(result.current.torrents.map(t => (t as CrossInstanceTorrent).instanceId)).toEqual([1, 2])
    expect(result.current.torrents).toHaveLength(2)
    expect(result.current.totalCount).toBe(10)
    expect(result.current.counts).toBe(aggregateCounts)
    expect(result.current.isStreaming).toBe(true)
    expect(result.current.isCrossInstanceEndpoint).toBe(true)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()

    expect(result.current.torrents).toHaveLength(3)
    expect(result.current.torrents.map(t => t.hash)).toEqual(["x", "x", "y"])
    expect(mockedApi.getCrossInstanceTorrents).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1 }),
      expect.any(AbortSignal)
    )

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({
          isCrossInstance: true,
          cross_instance_torrents: page0Rows,
          total: 10,
          hasMore: true,
        }),
      })
    })
    await flush()

    expect(result.current.torrents).toHaveLength(3)
    expect(result.current.torrents.map(t => t.hash)).toEqual(["x", "x", "y"])
    expect(result.current.counts).toBe(aggregateCounts)
  })

  it("polls page 0 on the configured interval while the stream is disconnected", async () => {
    streamState = { ...DISCONNECTED, error: "client:disconnected" }
    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 1, hasMore: false })
    )

    renderHook(() => useTorrentsList(1, { pollingEnabled: true }), {
      wrapper: makeWrapper(),
    })

    await flush()
    const initialCalls = mockedApi.getTorrents.mock.calls.length
    expect(initialCalls).toBeGreaterThanOrEqual(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS + 50)
    })
    await flush()

    const polledCalls = mockedApi.getTorrents.mock.calls.length
    expect(polledCalls).toBeGreaterThan(initialCalls)
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ page: 0 }),
      expect.any(AbortSignal)
    )
  })

  it.each([
    { instanceId: 1, page: 1 },
    { instanceId: 0, page: 0 },
    { instanceId: 0, page: 1 },
  ])("polls fresh data every fallback interval for instance $instanceId on page $page", async ({ instanceId, page }) => {
    let completed = false
    const response = (page: number, crossInstance: boolean) => {
      const torrent = makeTorrent({
        hash: page === 0 ? "a" : "b",
        state: completed ? "uploading" : "downloading",
      })
      return makeResponse({
        ...(crossInstance
          ? { isCrossInstance: true, crossInstanceTorrents: [{ ...torrent, instanceId: 1, instanceName: "one" }] }
          : { torrents: [torrent] }),
        total: 2,
        hasMore: page === 0,
      })
    }
    mockedApi.getTorrents.mockImplementation((_id, params) => Promise.resolve(response(params.page ?? 0, false)))
    mockedApi.getCrossInstanceTorrents.mockImplementation(params => Promise.resolve(response(params.page ?? 0, true)))
    const { result, unmount } = renderHook(() => useTorrentsList(instanceId), { wrapper: makeWrapper() })
    await flush()
    if (page > 0) {
      await act(async () => { await vi.advanceTimersByTimeAsync(600) })
      act(() => result.current.loadMore())
      await flush()
    }
    expect(result.current.torrents.every(torrent => torrent.state === "downloading")).toBe(true)
    mockedApi.getTorrents.mockClear()
    mockedApi.getCrossInstanceTorrents.mockClear()

    if (instanceId === 0) {
      await act(async () => { await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS + 1) })
      await flush()
      expect(mockedApi.getCrossInstanceTorrents).not.toHaveBeenCalled()
    }
    completed = true
    await act(async () => { await vi.advanceTimersByTimeAsync((instanceId === 0 ? LOADED_WINDOW_POLL_INTERVAL_MS : TORRENT_STREAM_POLL_INTERVAL_MS) + 1) })
    await flush()

    const calls = instanceId === 0
      ? mockedApi.getCrossInstanceTorrents.mock.calls.map(([params]) => params)
      : mockedApi.getTorrents.mock.calls.map(([, params]) => params)
    expect(calls.map(params => params.page).sort()).toEqual(page > 0 ? [0, 1] : [0])
    if (instanceId !== 0) {
      expect(mockedApi.getTorrents.mock.calls.every(([, params]) => !params.preferCached)).toBe(true)
    }
    expect(result.current.torrents.map(torrent => torrent.state)).toEqual(page > 0 ? ["uploading", "uploading"] : ["uploading"])
    unmount()
  })

  it.each([1, 0])("refreshes instance %i on focus only after the loaded window becomes stale", async instanceId => {
    focusManager.setFocused(true)
    const response = (page: number) => makeResponse({
      ...(instanceId === 0 ? { isCrossInstance: true, crossInstanceTorrents: [{ ...makeTorrent({ hash: page === 0 ? "a" : "b" }), instanceId: 1, instanceName: "one" }] }
        : { torrents: [makeTorrent({ hash: page === 0 ? "a" : "b" })] }),
      total: 2, hasMore: page === 0,
    })
    mockedApi.getTorrents.mockImplementation((_id, params) => Promise.resolve(response(params.page ?? 0)))
    mockedApi.getCrossInstanceTorrents.mockImplementation(params => Promise.resolve(response(params.page ?? 0)))
    const calls = () => instanceId === 0
      ? mockedApi.getCrossInstanceTorrents.mock.calls.map(([params]) => params)
      : mockedApi.getTorrents.mock.calls.map(([, params]) => params)
    const { result, unmount } = renderHook(() => useTorrentsList(instanceId), { wrapper: makeWrapper() })
    await flush()
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    act(() => capturedOnMessage?.({ type: "init", data: response(0) }))
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    act(() => result.current.loadMore())
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(LOADED_WINDOW_POLL_INTERVAL_MS + 1) })
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])
    mockedApi.getTorrents.mockClear()
    mockedApi.getCrossInstanceTorrents.mockClear()

    act(() => focusManager.setFocused(false))
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    act(() => focusManager.setFocused(true))
    await flush()
    expect(calls()).toEqual([])

    act(() => focusManager.setFocused(false))
    await act(async () => { await vi.advanceTimersByTimeAsync(LOADED_WINDOW_POLL_INTERVAL_MS) })
    act(() => focusManager.setFocused(true))
    await flush()
    expect(calls().map(params => params.page).sort()).toEqual([0, 1])
    unmount()
  })

  it("keeps loaded-window polling across stream stalls", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const firstPage = makeResponse({
      torrents: [makeTorrent({ hash: "a", state: "downloading" })],
      total: 2,
      hasMore: true,
    })
    let progress = 0.1
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => Promise.resolve(
      params.page === 0 ? firstPage : makeResponse({
        torrents: [makeTorrent({ hash: "b", state: "uploading", progress })],
        total: 2,
        hasMore: false,
      })
    ))
    const { result, rerender, unmount } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    act(() => capturedOnMessage?.({ type: "init", data: firstPage }))
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b"])
    expect(result.current.torrents.find(t => t.hash === "b")?.progress).toBe(0.1)

    mockedApi.getTorrents.mockClear()
    await act(async () => { await vi.advanceTimersByTimeAsync(LOADED_WINDOW_POLL_INTERVAL_MS) })
    expect(mockedApi.getTorrents.mock.calls.map(([, params]) => params.page)).toEqual([0, 1])

    mockedApi.getTorrents.mockClear()
    progress = 0.5
    streamState = { ...streamState, dataStalled: true }
    rerender()
    await act(async () => { await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS) })
    expect(mockedApi.getTorrents).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(STALLED_POLL_MS - TORRENT_STREAM_POLL_INTERVAL_MS) })
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    await flush()
    expect(mockedApi.getTorrents.mock.calls.map(([, params]) => params.page).sort()).toEqual([0, 1])
    expect(mockedApi.getTorrents.mock.calls.every(([, params]) => !params.preferCached)).toBe(true)
    expect(result.current.torrents.find(t => t.hash === "b")?.progress).toBe(0.5)

    progress = 0.8
    await act(async () => { await vi.advanceTimersByTimeAsync(STALLED_POLL_MS) })
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    await flush()
    expect(result.current.torrents.find(t => t.hash === "b")?.progress).toBe(0.8)

    streamState = { ...streamState, dataStalled: false }
    rerender()
    mockedApi.getTorrents.mockClear()
    progress = 1
    await act(async () => { await vi.advanceTimersByTimeAsync(LOADED_WINDOW_POLL_INTERVAL_MS) })
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    await flush()
    expect(mockedApi.getTorrents.mock.calls.map(([, params]) => params.page).sort()).toEqual([0, 1])
    expect(result.current.torrents.find(t => t.hash === "b")?.progress).toBe(1)
    unmount()
  })

  it.each([
    ["single-instance", 1, TORRENT_STREAM_POLL_INTERVAL_MS],
    ["Unified", 0, 10000],
  ] as const)("polls a stalled %s view every 30 s", async (_name, instanceId, normalIntervalMs) => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const listCall = instanceId === 0 ? mockedApi.getCrossInstanceTorrents : mockedApi.getTorrents
    const { rerender } = renderHook(() => useTorrentsList(instanceId, { pollingEnabled: true }), {
      wrapper: makeWrapper(),
    })
    act(() => capturedOnMessage?.({ type: "init", data: makeResponse({ torrents: [makeTorrent({ hash: "s" })], total: 1 }) }))
    await flush()

    streamState = { ...streamState, dataStalled: true }
    rerender()
    await flush()
    listCall.mockClear()

    await act(async () => { await vi.advanceTimersByTimeAsync(normalIntervalMs * 2) })
    expect(listCall).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(STALLED_POLL_MS - normalIntervalMs * 2) })
    await flush()
    expect(listCall).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(STALLED_POLL_MS) })
    await flush()
    expect(listCall).toHaveBeenCalledTimes(2)
  })

  it("does not poll after a server stream-error", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const { rerender } = renderHook(() => useTorrentsList(1, { pollingEnabled: true }), { wrapper: makeWrapper() })
    act(() => capturedOnMessage?.({ type: "init", data: makeResponse({ torrents: [makeTorrent({ hash: "s" })], total: 1 }) }))
    await flush()

    streamState = { ...streamState, connected: false, error: "instance unreachable: connection refused" }
    rerender()
    await flush()
    mockedApi.getTorrents.mockClear()

    await act(async () => { await vi.advanceTimersByTimeAsync(STALLED_POLL_MS * 2) })
    await flush()
    expect(mockedApi.getTorrents).not.toHaveBeenCalled()
  })

  it("does not poll a scrolled list after a server stream-error", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const firstPage = makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 2, hasMore: true })
    mockedApi.getTorrents.mockImplementation((_instanceId, params) => Promise.resolve(
      params.page === 0 ? firstPage : makeResponse({ torrents: [makeTorrent({ hash: "b" })], total: 2, hasMore: false })
    ))
    const { result, rerender } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    act(() => capturedOnMessage?.({ type: "init", data: firstPage }))
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.torrents.map(t => t.hash)).toEqual(["a", "b"])

    streamState = { ...streamState, connected: false, error: "instance unreachable: connection refused" }
    rerender()
    await flush()
    mockedApi.getTorrents.mockClear()

    await act(async () => { await vi.advanceTimersByTimeAsync(STALLED_POLL_MS * 2) })
    await flush()
    expect(mockedApi.getTorrents).not.toHaveBeenCalled()
  })

  it("does not poll page 0 once the stream is connected", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }

    const { result } = renderHook(
      () => useTorrentsList(1, { pollingEnabled: true }),
      { wrapper: makeWrapper() }
    )

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({ torrents: [makeTorrent({ hash: "s1" })], total: 1, hasMore: false }),
      })
    })
    await flush()
    expect(result.current.torrents).toHaveLength(1)
    const callsAfterInit = mockedApi.getTorrents.mock.calls.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS * 2)
    })
    await flush()

    expect(mockedApi.getTorrents).toHaveBeenCalledTimes(callsAfterInit)
  })

  it("ERROR PATH: a rejected getTorrents settles loading false and keeps the list empty", async () => {
    mockedApi.getTorrents.mockRejectedValue(new Error("boom"))
    streamState = { ...DISCONNECTED, error: "client:disconnected" }

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    await flush()

    expect(mockedApi.getTorrents).toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
    expect(result.current.torrents).toEqual([])
  })

  it("ERROR PATH: stream client:disconnected keeps the REST page-0 query running", async () => {
    streamState = { ...DISCONNECTED, connected: false, error: "client:disconnected" }

    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({ torrents: [makeTorrent({ hash: "r" })], total: 1, hasMore: false })
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })

    await flush()

    expect(result.current.torrents).toHaveLength(1)
    expect(lastStreamParams).not.toBeNull()
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ page: 0 }),
      expect.any(AbortSignal)
    )
    expect(result.current.torrents[0].hash).toBe("r")
  })
})

describe("useTorrentsList Copy groups", () => {
  const CROSS_SEED_FILTERS = { expr: "Hash == \"aaaa\" || Hash == \"bbbb\"" } as TorrentFilters
  const pagesWith = (flag: boolean | undefined) =>
    mockedApi.getTorrents.mock.calls.filter(([, params]) => params.groupCopies === flag).map(([, params]) => params.page)
  const requestedPages = () => mockedApi.getTorrents.mock.calls.map(([, params]) => params.page).sort()
  const frame = (copyGroupsReady: boolean) => act(() => {
    capturedOnMessage?.({
      type: "update",
      data: makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 2, hasMore: true, copyGroupsReady }),
    })
  })

  it("asks for groups only when the option is on and the view is not Filter Cross-Seeds", async () => {
    const { rerender } = renderHook(
      (props: { groupCopies?: boolean; instanceId?: number; filters?: TorrentFilters }) =>
        useTorrentsList(props.instanceId ?? 1, { groupCopies: props.groupCopies, filters: props.filters }),
      { wrapper: makeWrapper(), initialProps: {} as { groupCopies?: boolean; instanceId?: number; filters?: TorrentFilters } }
    )
    await flush()
    expect(mockedApi.getTorrents.mock.lastCall?.[1].groupCopies).toBeFalsy()
    expect(lastStreamParams?.groupCopies).toBeFalsy()

    rerender({ groupCopies: true })
    await flush()
    expect(mockedApi.getTorrents.mock.lastCall?.[1].groupCopies).toBe(true)
    expect(lastStreamParams?.groupCopies).toBe(true)

    rerender({ groupCopies: true, instanceId: 0 })
    await flush()
    expect(mockedApi.getCrossInstanceTorrents.mock.lastCall?.[0].groupCopies).toBe(true)
    expect(lastStreamParams?.groupCopies).toBe(true)

    rerender({ groupCopies: true, filters: CROSS_SEED_FILTERS })
    await flush()
    expect(mockedApi.getCrossInstanceTorrents.mock.lastCall?.[0].filters).toEqual(CROSS_SEED_FILTERS)
    expect(mockedApi.getCrossInstanceTorrents.mock.lastCall?.[0].groupCopies).toBeFalsy()
  })

  it("starts again at page 0 with its own response when the option changes", async () => {
    mockedApi.getTorrents.mockImplementation(async (_instanceId, params) => params.page === 0
      ? makeResponse({ torrents: [makeTorrent({ hash: params.groupCopies ? "grouped" : "a" })], total: 2, hasMore: true })
      : makeResponse({ torrents: [makeTorrent({ hash: "b" })], total: 2, hasMore: false }))
    const { result, rerender } = renderHook(
      ({ groupCopies }: { groupCopies: boolean }) => useTorrentsList(1, { groupCopies, pollingEnabled: false }),
      { wrapper: makeWrapper(), initialProps: { groupCopies: false } }
    )
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])

    rerender({ groupCopies: true })
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["grouped"])
    expect(result.current.hasLoadedAll).toBe(false)
    expect(pagesWith(true)).toContain(0)
  })

  it("refetches the loaded window at once when the ready state moves, in both directions", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    mockedApi.getTorrents.mockImplementation(async (_instanceId, params) => params.page === 0
      ? makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 2, hasMore: true, copyGroupsReady: false })
      : makeResponse({ torrents: [makeTorrent({ hash: "b" })], total: 2, hasMore: false, copyGroupsReady: false }))

    const { result } = renderHook(() => useTorrentsList(1, { groupCopies: true }), { wrapper: makeWrapper() })
    frame(false)
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])
    mockedApi.getTorrents.mockClear()

    frame(false)
    await flush()
    expect(mockedApi.getTorrents).not.toHaveBeenCalled()

    frame(true)
    await flush()
    expect(requestedPages()).toEqual([0, 1])
    mockedApi.getTorrents.mockClear()

    frame(false)
    await flush()
    expect(requestedPages()).toEqual([0, 1])
  })

  it("refetches the loaded window after a later page loads when the ready state moved during its first load", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    let releasePage1!: () => void
    const page1 = new Promise<void>(resolve => { releasePage1 = resolve })
    mockedApi.getTorrents.mockImplementation(async (_instanceId, params) => {
      if (params.page === 0) {
        return makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 2, hasMore: true, copyGroupsReady: false })
      }
      await page1
      return makeResponse({ torrents: [makeTorrent({ hash: "b" })], total: 2, hasMore: false, copyGroupsReady: true })
    })

    const { result } = renderHook(() => useTorrentsList(1, { groupCopies: true }), { wrapper: makeWrapper() })
    frame(false)
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => result.current.loadMore())
    await flush()
    mockedApi.getTorrents.mockClear()

    frame(true)
    await flush()
    await act(async () => releasePage1())
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])
    expect(requestedPages()).toContain(0)
  })

  it("fetches the loaded window again when its pages disagree on the ready state", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    mockedApi.getTorrents.mockImplementation(async (_instanceId, params) => params.page === 0
      ? makeResponse({ torrents: [makeTorrent({ hash: "a" })], total: 2, hasMore: true, copyGroupsReady: false })
      : makeResponse({ torrents: [makeTorrent({ hash: "b" })], total: 2, hasMore: false, copyGroupsReady: false }))
    const { result } = renderHook(() => useTorrentsList(1, { groupCopies: true, pollingEnabled: false }), {
      wrapper: makeWrapper(queryClient),
    })
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => result.current.loadMore())
    await flush()
    expect(result.current.torrents.map(torrent => torrent.hash)).toEqual(["a", "b"])

    let windowFetches = 0
    mockedApi.getTorrents.mockClear()
    mockedApi.getTorrents.mockImplementation(async (_instanceId, params) => {
      if (params.page === 0) windowFetches++
      const ready = params.page === 1 || windowFetches > 1
      return makeResponse({ torrents: [makeTorrent({ hash: params.page === 0 ? "a" : "b" })], total: 2, hasMore: params.page === 0, copyGroupsReady: ready })
    })
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["torrents-list", 1], type: "active" })
    })
    await flush()
    expect(requestedPages()).toEqual([0, 0, 1, 1])
  })
})

describe("useTorrentsList categories and tags", () => {
  it("stays undefined until the first response, then reads missing fields as empty", async () => {
    let resolve!: (response: TorrentResponse) => void
    mockedApi.getTorrents.mockReturnValue(new Promise(r => { resolve = r }))

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()

    expect(result.current.categories).toBeUndefined()
    expect(result.current.tags).toBeUndefined()

    await act(async () => {
      resolve(makeResponse())
    })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual([])
  })

  it("keeps the values that a response has when it leaves out the other field", async () => {
    const categories = { movies: { name: "movies", savePath: "" } }
    mockedApi.getTorrents.mockImplementation(async instanceId =>
      makeResponse(instanceId === 1 ? { categories } : { tags: ["linux"] })
    )

    const { result, rerender } = renderHook(({ id }) => useTorrentsList(id), {
      wrapper: makeWrapper(),
      initialProps: { id: 1 },
    })
    await flush()

    expect(result.current.categories).toEqual(categories)
    expect(result.current.tags).toEqual([])

    rerender({ id: 2 })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual(["linux"])
  })

  it("removes old values after a switch to an instance that has none", async () => {
    let resolveSecond!: (response: TorrentResponse) => void
    mockedApi.getTorrents.mockImplementation(instanceId =>
      instanceId === 1
        ? Promise.resolve(makeResponse({ categories: { movies: { name: "movies", savePath: "" } }, tags: ["linux"] }))
        : new Promise(resolve => { resolveSecond = resolve })
    )

    const { result, rerender } = renderHook(({ id }) => useTorrentsList(id), {
      wrapper: makeWrapper(),
      initialProps: { id: 1 },
    })
    await flush()
    expect(result.current.tags).toEqual(["linux"])

    rerender({ id: 2 })
    await flush()
    expect(result.current.categories).toBeUndefined()
    expect(result.current.tags).toBeUndefined()

    await act(async () => {
      resolveSecond(makeResponse())
    })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual([])
  })

  it("keeps the values while a later page of the same view loads", async () => {
    mockedApi.getTorrents.mockImplementation((_instanceId, params) =>
      params.page === 0
        ? Promise.resolve(makeResponse({ tags: ["linux"], total: 3, hasMore: true }))
        : new Promise(() => undefined)
    )

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()
    act(() => result.current.loadMore())
    await flush()

    expect(result.current.isLoadingMore).toBe(true)
    expect(result.current.tags).toEqual(["linux"])
  })

  it("shows no old values after a switch from a list past its first page", async () => {
    let resolveSecond!: (response: TorrentResponse) => void
    mockedApi.getTorrents.mockImplementation(instanceId =>
      instanceId === 1
        ? Promise.resolve(makeResponse({
          categories: { movies: { name: "movies", savePath: "" } },
          tags: ["linux"],
          total: 3,
          hasMore: true,
        }))
        : new Promise(resolve => { resolveSecond = resolve })
    )

    const rendered: Pick<ReturnType<typeof useTorrentsList>, "tags" | "categories">[] = []
    const { result, rerender } = renderHook(({ id }) => {
      const list = useTorrentsList(id)
      rendered.push({ tags: list.tags, categories: list.categories })
      return list
    }, { wrapper: makeWrapper(), initialProps: { id: 1 } })
    await flush()
    act(() => result.current.loadMore())
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(1, expect.objectContaining({ page: 1 }), expect.any(AbortSignal))

    rendered.length = 0
    rerender({ id: 2 })
    await flush()

    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered).toEqual(rendered.map(() => ({ tags: undefined, categories: undefined })))

    await act(async () => {
      resolveSecond(makeResponse())
    })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual([])
  })

  it.each([
    ["a full frame", "update", {}],
    ["a delta frame", "delta", { delta: {} }],
  ] as const)("removes old values when %s leaves them out", async (_name, type, frame) => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const old = { categories: { movies: { name: "movies", savePath: "" } }, tags: ["linux"] }
    mockedApi.getTorrents.mockResolvedValue(makeResponse(old))

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()
    expect(result.current.tags).toEqual(old.tags)

    act(() => {
      capturedOnMessage?.({ type: "init", data: makeResponse(old) })
    })
    await flush()
    act(() => {
      capturedOnMessage?.({ type, data: makeResponse(), ...frame } as TorrentStreamPayload)
    })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual([])
  })

  it("removes old values when a frame leaves them out while a later page is loaded", async () => {
    streamState = { ...DISCONNECTED, connected: true, initialized: true }
    const old = { categories: { movies: { name: "movies", savePath: "" } }, tags: ["linux"] }
    mockedApi.getTorrents.mockImplementation(async (_instanceId, params) => makeResponse({
      ...old,
      torrents: [makeTorrent({ hash: `page-${params.page}` })],
      total: 2,
      hasMore: params.page === 0,
    }))

    const { result } = renderHook(() => useTorrentsList(1), { wrapper: makeWrapper() })
    await flush()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    act(() => {
      result.current.loadMore()
    })
    await flush()
    expect(result.current.torrents).toHaveLength(2)
    expect(result.current.tags).toEqual(old.tags)

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({ torrents: [makeTorrent({ hash: "page-0" })], total: 2, hasMore: true }),
      })
    })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual([])
  })

  it("reads missing fields as empty in the All Instances view", async () => {
    const { result } = renderHook(() => useTorrentsList(0), { wrapper: makeWrapper() })
    await flush()

    expect(result.current.categories).toEqual({})
    expect(result.current.tags).toEqual([])
  })

  it("does not send the parent a new update for a repeated response", async () => {
    const onFilteredDataUpdate = vi.fn()
    const { result, rerender } = renderHook(() => {
      const list = useTorrentsList(1)
      useTorrentTableNotifications({
        onFilteredDataUpdate,
        isLoading: list.isLoading,
        instanceId: 1,
        counts: list.counts,
        categories: list.categories,
        tags: list.tags,
        totalCount: list.totalCount,
        torrents: list.torrents,
        allowSubcategories: false,
        supportsTrackerHealth: false,
        actionTarget: EMPTY_ACTION_TARGET,
        totalSize: 0, excludedSize: 0,
        listFacts: LIST_FACTS,
      })
      return list
    }, { wrapper: makeWrapper() })
    await flush()

    expect(result.current.categories).toEqual({})
    const calls = onFilteredDataUpdate.mock.calls.length
    expect(calls).toBeGreaterThan(0)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TORRENT_STREAM_POLL_INTERVAL_MS)
    })
    await flush()
    rerender()
    await flush()

    expect(mockedApi.getTorrents.mock.calls.length).toBeGreaterThan(1)
    expect(onFilteredDataUpdate).toHaveBeenCalledTimes(calls)
  })
})

describe("useTorrentsList background stream gating", () => {
  it("pauses the list stream once the tab has been hidden past the delay", () => {
    const { rerender } = renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper() })

    expect(lastStreamOptions?.enabled).toBe(true)

    setHidden(true)
    act(() => {
      vi.advanceTimersByTime(STREAM_HIDDEN_PAUSE_MS)
    })
    rerender()

    expect(lastStreamOptions?.enabled).toBe(false)
  })

  it("resumes the list stream immediately when the tab becomes visible again", () => {
    const { rerender } = renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper() })

    setHidden(true)
    act(() => {
      vi.advanceTimersByTime(STREAM_HIDDEN_PAUSE_MS)
    })
    rerender()
    expect(lastStreamOptions?.enabled).toBe(false)

    setHidden(false)
    rerender()

    expect(lastStreamOptions?.enabled).toBe(true)
  })

  it("puts the categories and tags of a stream frame in the metadata cache and leaves the preferences alone", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    const preferences = makePreferences({ listen_port: 6881, use_subcategories: true })
    queryClient.setQueryData(["instance-preferences", 1], preferences)

    renderHook(() => useTorrentsList(1, { pollingEnabled: false }), { wrapper: makeWrapper(queryClient) })

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({
          torrents: [],
          total: 0,
          hasMore: false,
          categories: { movies: { name: "movies", savePath: "" } },
          tags: ["linux"],
        }),
      })
    })

    expect(queryClient.getQueryData(["instance-metadata", 1])).toEqual({
      categories: { movies: { name: "movies", savePath: "" } },
      tags: ["linux"],
    })
    expect(queryClient.getQueryData(["instance-preferences", 1])).toBe(preferences)
  })

  it("leaves cross-instance metadata untouched", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    queryClient.setQueryData(["instance-metadata", 0], {
      categories: { old: { name: "old", savePath: "" } },
      tags: ["old"],
    })

    renderHook(() => useTorrentsList(0, { pollingEnabled: false }), { wrapper: makeWrapper(queryClient) })

    act(() => {
      capturedOnMessage?.({
        type: "update",
        data: makeResponse({
          isCrossInstance: true,
          cross_instance_torrents: [],
          total: 0,
          hasMore: false,
          categories: { new: { name: "new", savePath: "" } },
          tags: ["new"],
        }),
      })
    })

    expect(queryClient.getQueryData(["instance-metadata", 0])).toEqual({
      categories: { old: { name: "old", savePath: "" } },
      tags: ["old"],
    })
  })

  it("keeps one object identity for an unchanged row across REST, stream frames, and cache echoes", async () => {
    const seenIdentities: Torrent[] = []

    mockedApi.getTorrents.mockResolvedValue(
      makeResponse({
        torrents: [makeTorrent({ hash: "a", name: "alpha" }), makeTorrent({ hash: "b", name: "beta" })],
        total: 2,
        hasMore: false,
      })
    )

    const { result } = renderHook(() => {
      const list = useTorrentsList(1, { pollingEnabled: false })
      const rowA = list.torrents.find(t => t.hash === "a")
      if (rowA) {
        seenIdentities.push(rowA)
      }
      return list
    }, { wrapper: makeWrapper() })

    await flush()
    expect(result.current.torrents).toHaveLength(2)

    act(() => {
      capturedOnMessage?.({
        type: "init",
        data: makeResponse({
          torrents: [makeTorrent({ hash: "a", name: "alpha" }), makeTorrent({ hash: "b", name: "beta" })],
          total: 2,
          hasMore: false,
        }),
      })
    })
    await flush()

    for (const dlspeed of [100, 200]) {
      act(() => {
        capturedOnMessage?.({
          type: "delta",
          data: makeResponse({
            torrents: [makeTorrent({ hash: "b", name: "beta", dlspeed })],
            total: 2,
            hasMore: false,
          }),
        })
      })
      await flush()
    }

    const distinctIdentities = new Set(seenIdentities)
    expect(seenIdentities.length).toBeGreaterThan(0)
    expect(distinctIdentities.size).toBe(1)

    expect(result.current.torrents.find(t => t.hash === "b")?.dlspeed).toBe(200)
  })
})

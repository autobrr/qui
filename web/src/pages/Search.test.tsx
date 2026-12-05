/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { ExperimentalFeature, IndexerActivityStatus, TorznabIndexer, TorznabRecentSearch, TorznabSearchRequest, TorznabSearchResponse } from "@/types"

import { Search } from "./Search"

const api = vi.hoisted(() => ({
  listTorznabIndexers: vi.fn(),
  getRecentTorznabSearches: vi.fn(),
  searchTorznab: vi.fn(),
  openTorznabSearchStream: vi.fn(),
  getIndexerActivityStatus: vi.fn(),
  getSearchHistory: vi.fn(),
  getApplicationInfo: vi.fn(),
}))
vi.mock("@/lib/api", () => ({ api }))

vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))

const instances = vi.hoisted(() => ({ instances: [{ id: 1, name: "Stub 1", connected: true }] }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => instances }))

vi.mock("@/hooks/useSearchPreferences", async () => {
  const { useState } = await import("react")
  return { useSearchType: () => useState("movies") }
})

vi.mock("@/lib/client-settings", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/client-settings")>(),
  useClientSettingsSettled: () => true,
}))

vi.mock("@/hooks/useMediaQuery", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useMediaQuery")>(),
  useIsPhone: () => false,
  useIsMobile: () => false,
  useMediaQuery: () => false,
}))

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a href="/settings?tab=indexers">{children}</a> }))

vi.mock("@/components/torrents/AddTorrentDialog", () => ({ AddTorrentDialog: () => null }))


const idle: IndexerActivityStatus = { cooldownIndexers: [] }

beforeEach(() => {
  api.openTorznabSearchStream.mockRejectedValue(new Error("no stream"))
  api.getIndexerActivityStatus.mockResolvedValue(idle)
  api.getSearchHistory.mockResolvedValue({ entries: [], total: 0, source: "" })
  api.getApplicationInfo.mockResolvedValue({ experimentalFeatures: [] })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

function indexer(id: number, enabled = true): TorznabIndexer {
  return {
    id, name: `Indexer ${id}`, base_url: "http://127.0.0.1:1", indexer_id: String(id), backend: "jackett", enabled, priority: 0, timeout_seconds: 30,
    capabilities: [], categories: [], last_test_status: "", created_at: "", updated_at: "",
  }
}

const recent: TorznabRecentSearch = {
  cacheKey: "recent-1", scope: "general", query: "Sample Film 2023", categories: [2000], indexerIds: [1], totalResults: 3,
  cachedAt: "2026-11-20T09:00:00Z", expiresAt: "2026-11-22T09:00:00Z", hitCount: 1,
}

const cache = { hit: true, source: "cache", scope: "general", cachedAt: "2026-11-21T09:00:00Z", expiresAt: "2026-11-22T09:00:00Z" } as TorznabSearchResponse["cache"]

const found: TorznabSearchResponse = {
  total: 1,
  cache,
  results: [{
    indexer: "Indexer 1", indexerId: 1, title: "Sample.Film.2023.1080p.WEB-RIG", downloadUrl: "http://127.0.0.1/dl/1.torrent", size: 1024, seeders: 5, leechers: 1,
    categoryId: 2000, categoryName: "Movies", publishDate: "2026-11-16T09:00:00Z", downloadVolumeFactor: 1, uploadVolumeFactor: 1, guid: "1",
  }],
}

const never = () => new Promise<never>(() => {})

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

function withExperimentalFeatures(features: ExperimentalFeature[]) {
  const client = newClient()
  client.setQueryData(["application-info"], { experimentalFeatures: features })
  return client
}

function renderSearch(client = newClient()) {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <Search />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

async function searchFor(query: string) {
  const input = screen.getByRole("combobox", { name: "Search Query" })
  fireEvent.change(input, { target: { value: query } })
  await waitFor(() => expect(screen.getByRole("button", { name: "Search" }).hasAttribute("disabled")).toBe(false))
  fireEvent.submit(screen.getByRole("search"))
}

const sent = (call: number): TorznabSearchRequest => api.searchTorznab.mock.calls[call][0]

describe("Search", () => {
  it("offers a recent search only once the indexer list loads, so the pick searches its own indexers", async () => {
    let loadIndexers: (list: TorznabIndexer[]) => void = () => {}
    api.listTorznabIndexers.mockImplementation(() => new Promise(resolve => { loadIndexers = resolve }))
    api.getRecentTorznabSearches.mockResolvedValue([{ ...recent, indexerIds: [2] }])
    api.searchTorznab.mockImplementation(never)
    renderSearch()

    await waitFor(() => expect(api.getRecentTorznabSearches).toHaveBeenCalled())
    await act(async () => {})
    fireEvent.focus(screen.getByRole("combobox", { name: "Search Query" }))
    expect(screen.queryByRole("option", { name: /Sample Film 2023/ })).toBeNull()

    await act(async () => loadIndexers([indexer(1), indexer(2)]))
    fireEvent.click(await screen.findByRole("option", { name: /Sample Film 2023/ }))

    await waitFor(() => expect(api.searchTorznab).toHaveBeenCalledTimes(1))
    expect(sent(0).indexer_ids).toEqual([2])
  })

  it("says when the indexer list fails to load, and loads it again on Try again", async () => {
    api.listTorznabIndexers.mockRejectedValueOnce(new Error("server down")).mockResolvedValue([indexer(1)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    renderSearch()

    expect(await screen.findByText("Failed to load indexers")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByRole("combobox", { name: "Search Query" })).toBeTruthy()
    expect(screen.queryByText("Failed to load indexers")).toBeNull()
  })

  it("shows the results without waiting for the recent searches to load again", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1)])
    api.getRecentTorznabSearches.mockResolvedValueOnce([]).mockImplementation(never)
    api.searchTorznab.mockResolvedValue({ results: [], total: 0 })
    renderSearch()

    await searchFor("Sample Film 2023")

    expect(await screen.findByText("No results found for \"Sample Film 2023\"")).toBeTruthy()
  })

  it("offers Refresh when a cached search found nothing", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValue({ results: [], total: 0, cache })
    renderSearch()

    await searchFor("Sample Film 2023")
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }))
    fireEvent.click(await screen.findByRole("button", { name: "Refresh now" }))

    await waitFor(() => expect(api.searchTorznab).toHaveBeenCalledTimes(2))
    expect(sent(1).cache_mode).toBe("bypass")
  })

  it("does not bypass the cache again on Try again after a failed refresh", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValueOnce(found).mockRejectedValueOnce(new Error("indexers timed out")).mockResolvedValue(found)
    renderSearch()

    await searchFor("Sample Film 2023")
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }))
    fireEvent.click(await screen.findByRole("button", { name: "Refresh now" }))
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))

    await waitFor(() => expect(api.searchTorznab).toHaveBeenCalledTimes(3))
    expect(sent(1).cache_mode).toBe("bypass")
    expect(sent(2).cache_mode).toBeUndefined()
  })

  it("says that a search that found nothing is incomplete, and asks the indexer that did not answer again", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValue({ results: [], total: 0, partial: true, jobId: 7, missingIndexerIds: [2] })
    renderSearch()

    await searchFor("Sample Film 2023")
    expect(await screen.findByText("Incomplete")).toBeTruthy()
    fireEvent.click(await screen.findByRole("button", { name: /Ask it again/ }))

    await waitFor(() => expect(api.searchTorznab).toHaveBeenCalledTimes(2))
    expect(sent(1).indexer_ids).toEqual([2])
  })

  it("keeps the search incomplete while the indexer asked again still streams its answer", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValue({ ...found, partial: true, jobId: 7, missingIndexerIds: [2] })
    const line = { type: "results", indexerIds: [2], results: [{
      indexer: "Indexer 2", indexer_id: 2, title: "Sample.Film.2023.2160p.WEB-RIG", download_url: "http://127.0.0.1/dl/2.torrent", size: 2048, seeders: 3, leechers: 0,
      category_id: 2000, category_name: "Movies", publish_date: "2026-11-16T09:00:00Z", download_volume_factor: 1, upload_volume_factor: 1, guid: "2",
    }] }
    const body = new ReadableStream<Uint8Array>({ start: controller => controller.enqueue(new TextEncoder().encode(JSON.stringify(line) + "\n")) })
    api.openTorznabSearchStream.mockRejectedValueOnce(new Error("no stream")).mockResolvedValueOnce(new Response(body, { headers: { "Content-Type": "application/x-ndjson" } }))
    renderSearch(withExperimentalFeatures(["searchStream"]))

    await searchFor("Sample Film 2023")
    fireEvent.click(await screen.findByRole("button", { name: /Ask it again/ }))

    expect(await screen.findByText("Sample.Film.2023.2160p.WEB-RIG")).toBeTruthy()
    expect(screen.getByText(found.results[0].title)).toBeTruthy()
    expect(screen.getByText("Incomplete")).toBeTruthy()
  })

  it("asks every indexer of a search with a limit again, so the server pages the whole result", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValue({ ...found, partial: true, jobId: 7 })
    api.getSearchHistory.mockResolvedValue({ entries: [{ jobId: 7, indexerId: 2, indexerName: "Indexer 2", status: "error", errorMessage: "timeout" }], total: 1, source: "" })
    renderSearch()

    fireEvent.click(await screen.findByRole("button", { name: "Advanced" }))
    fireEvent.change(screen.getByLabelText("Limit"), { target: { value: "1" } })
    await searchFor("Sample Film 2023")
    fireEvent.click(await screen.findByRole("button", { name: /Ask it again/ }))

    await waitFor(() => expect(api.searchTorznab).toHaveBeenCalledTimes(2))
    expect(sent(1)).toMatchObject({ indexer_ids: [1, 2], limit: 1 })
    await waitFor(() => expect(screen.getAllByText("Sample.Film.2023.1080p.WEB-RIG")).toHaveLength(1))
  })

  it("offers Search all indexers when an enabled indexer was not in the search", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValue({ results: [], total: 0 })
    const client = renderSearch()

    await searchFor("Sample Film 2023")
    await screen.findByText("No results found for \"Sample Film 2023\"")
    expect(screen.queryByRole("button", { name: "Search all indexers" })).toBeNull()

    client.setQueryData(["torznab", "indexers"], [indexer(1, false), indexer(2)])

    expect(await screen.findByRole("button", { name: "Search all indexers" })).toBeTruthy()
  })

  it("drops the Rate limited mark of an indexer once its cooldown ends, with no new activity data", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    onTestFinished(() => void vi.useRealTimers())
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    const client = newClient()
    client.setQueryData(["torznab", "indexers"], [indexer(1), indexer(2)])
    client.setQueryData<IndexerActivityStatus>(["indexer-activity"], {
      cooldownIndexers: [{ indexerId: 2, indexerName: "Indexer 2", cooldownEnd: new Date(Date.now() + 30_000).toISOString(), kind: "rate_limit", scopes: ["query"] }],
    })
    renderSearch(client)

    fireEvent.click(screen.getByRole("button", { name: /^Indexers/ }))
    expect(await screen.findByText("Rate limited")).toBeTruthy()

    act(() => void vi.advanceTimersByTime(40_000))
    expect(screen.queryByText("Rate limited")).toBeNull()
  })

  it("keeps the old results dimmed with their filter while a refresh runs, and counts the indexers that answered", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValueOnce(found).mockImplementation(never)
    renderSearch()

    await searchFor("Sample Film 2023")
    const filter = await screen.findByRole("textbox", { name: "Filter results..." })
    fireEvent.change(filter, { target: { value: "1080p" } })
    api.getIndexerActivityStatus.mockResolvedValue({
      cooldownIndexers: [],
      scheduler: {
        inFlightTasks: [{ jobId: 5, taskId: 1, indexerId: 2, indexerName: "Indexer 2", priority: "interactive", createdAt: "2026-11-21T09:00:00Z", isRss: false }],
        queuedTasks: [], activeJobs: [{ jobId: 5, totalTasks: 2, completedTasks: 1 }], queueLength: 0, workerCount: 2, workersInUse: 1,
      },
    })
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
    fireEvent.click(await screen.findByRole("button", { name: "Refresh now" }))

    expect(await screen.findByText("1 of 2 indexers answered")).toBeTruthy()
    expect(screen.getByText("Indexer 2")).toBeTruthy()
    expect(screen.getByText(found.results[0].title).closest("[aria-busy=true]")).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Filter results..." }).value).toBe("1080p")
    expect(sent(1).cache_mode).toBe("bypass")
  })

  it("asks for the whole answer at once while the searchStream Experimental feature is off", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    api.searchTorznab.mockResolvedValue(found)
    renderSearch(withExperimentalFeatures([]))

    await searchFor("Sample Film 2023")

    expect(await screen.findByText(found.results[0].title)).toBeTruthy()
    expect(api.openTorznabSearchStream).not.toHaveBeenCalled()
  })

  it("shows the rows of the first indexer that answers while the others still search", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    const row = found.results[0]
    const line = { type: "results", indexerIds: [1], results: [{
      indexer: row.indexer, indexer_id: row.indexerId, title: row.title, download_url: row.downloadUrl, size: row.size, seeders: row.seeders, leechers: row.leechers,
      category_id: row.categoryId, category_name: row.categoryName, publish_date: row.publishDate, download_volume_factor: 1, upload_volume_factor: 1, guid: row.guid,
    }] }
    const body = new ReadableStream<Uint8Array>({ start: controller => controller.enqueue(new TextEncoder().encode(JSON.stringify(line) + "\n")) })
    api.openTorznabSearchStream.mockResolvedValue(new Response(body, { headers: { "Content-Type": "application/x-ndjson" } }))
    renderSearch(withExperimentalFeatures(["searchStream"]))

    await searchFor("Sample Film 2023")

    expect(await screen.findByText(row.title)).toBeTruthy()
    expect(screen.getByText(row.title).closest("[aria-busy=true]")).toBeNull()
    expect(screen.getByRole("status")).toBeTruthy()
    expect(api.searchTorznab).not.toHaveBeenCalled()
  })

  it("shows the last results at once on a return to the page, without a new search, and keeps their indexers for the next search", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1), indexer(2)])
    api.getRecentTorznabSearches.mockResolvedValue([{ ...recent, indexerIds: [2] }])
    api.searchTorznab.mockResolvedValue(found)
    const client = renderSearch()

    fireEvent.click(await screen.findByRole("button", { name: /Sample Film 2023/ }))
    await screen.findByText(found.results[0].title)
    cleanup()
    renderSearch(client)

    await screen.findByText(found.results[0].title)
    expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Search Query" }).value).toBe("Sample Film 2023")
    expect(api.searchTorznab).toHaveBeenCalledTimes(1)
    fireEvent.submit(screen.getByRole("search"))
    await waitFor(() => expect(api.searchTorznab).toHaveBeenCalledTimes(2))
    expect(sent(1).indexer_ids).toEqual([2])
  })

  it("says that every indexer is off instead of asking to add one", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1, false), indexer(2, false)])
    api.getRecentTorznabSearches.mockResolvedValue([])
    renderSearch()

    expect(await screen.findByText("All 2 indexers are off")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Manage indexers in Settings" })).toBeTruthy()
    expect(screen.queryByText("No indexers yet")).toBeNull()
  })

  it("shows no empty state while the recent searches load", async () => {
    api.listTorznabIndexers.mockResolvedValue([indexer(1)])
    api.getRecentTorznabSearches.mockImplementation(never)
    renderSearch()

    await screen.findByRole("combobox", { name: "Search Query" })
    await act(async () => {})
    expect(screen.queryByText("Search your indexers")).toBeNull()
  })
})

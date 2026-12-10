/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { LazyDashboardLayoutEditor } from "@/components/dashboard/lazy-dashboard-layout-editor"
import { _resetFeatureNoticesForTests, seenKey } from "@/components/feature-notice/due-notice"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { StreamState } from "@/contexts/SyncStreamContext"
import { readCachedDashboardStats, saveCachedDashboardStats } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import { _resetClientSettingsForTests, applyServerSettings, createDisplayProfile, pickDisplayProfile, readClientSetting, readRaw, seedAndMarkReady } from "@/lib/client-settings"
import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import {
  cloneDashboardLayout,
  DASHBOARD_LAYOUT_SETTING_KEY,
  DEFAULT_DASHBOARD_LAYOUT,
  hideCard,
  parseDashboardLayout
} from "@/lib/dashboard-layout"
import { stubPhone } from "@/test/stubPhone"
import { createDashboardStatsFallbackQueryKey } from "@/lib/dashboard-stream"
import { STREAM_ERROR_DISCONNECTED } from "@/lib/sync-stream-state"
import type { InstanceResponse, TorrentResponse, TorrentStats } from "@/types"

const mocks = vi.hoisted(() => ({
  state: undefined as unknown as StreamState,
  getTorrents: vi.fn(),
  getInstanceDisk: vi.fn(),
  instances: [] as InstanceResponse[],
}))

vi.mock("@/contexts/SyncStreamContext", async (importOriginal) => {
  const manager = {
    connect: () => () => {},
    subscribe: () => () => {},
    getState: () => mocks.state,
    registerActivity: () => () => {},
    subscribeActivity: () => () => {},
  }
  return {
    ...(await importOriginal<typeof import("@/contexts/SyncStreamContext")>()),
    useSyncStreamManager: () => manager,
  }
})
vi.mock("@/lib/api", () => ({ api: { getTorrents: mocks.getTorrents, getInstanceDisk: mocks.getInstanceDisk, getTransferHistoryStatus: async () => [] } }))
vi.mock("@/hooks/useTitleBarSpeeds", () => ({ useTitleBarSpeeds: () => {} }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances, isLoading: false }) }))

import { Dashboard, useAllInstanceStats } from "./Dashboard"

const healthy: StreamState = { connected: true, initialized: true, dataStalled: false, error: null, retrying: false, retryAttempt: 0 }
const instances = [{ id: 1, name: "Example", isActive: true }] as InstanceResponse[]

afterEach(() => {
  cleanup()
  _resetFeatureNoticesForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  mocks.getTorrents.mockReset()
  mocks.getInstanceDisk.mockReset()
  localStorage.clear()
})

describe("useAllInstanceStats fallback poll", () => {
  it.each([
    ["a stalled view", { dataStalled: true }, 0, 1],
    ["a server stream-error", { connected: false, error: "instance unreachable: connection refused" }, 0, 0],
    ["a client-side connection error", { connected: false, error: STREAM_ERROR_DISCONNECTED }, 6, 6],
  ] as const)("polls the stats at the stream fallback interval for %s", async (_name, state, callsAt31s, callsAt33s) => {
    vi.useFakeTimers()
    mocks.state = { ...healthy, ...state }
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { unmount } = renderHook(() => useAllInstanceStats(instances, { enabled: true }), { wrapper })
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
    mocks.getTorrents.mockClear()

    await act(async () => { await vi.advanceTimersByTimeAsync(29000) })
    expect(mocks.getTorrents).toHaveBeenCalledTimes(callsAt31s)
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(mocks.getTorrents).toHaveBeenCalledTimes(callsAt33s)
    unmount()
    client.clear()
  })

  it("keeps a server stream-error visible over an older stream snapshot", async () => {
    vi.useFakeTimers()
    mocks.state = { ...healthy, connected: false, error: "instance unreachable: connection refused" }
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(createDashboardStatsFallbackQueryKey(1), { torrents: [], total: 0 })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result, unmount } = renderHook(() => useAllInstanceStats(instances, { enabled: true }), { wrapper })
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })

    expect(result.current[0].streamError).toBe("instance unreachable: connection refused")
    unmount()
    client.clear()
  })
})

describe("useAllInstanceStats disk", () => {
  it("drops the measured disk when the instance loses its file access", async () => {
    mocks.state = healthy
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    mocks.getInstanceDisk.mockResolvedValue({ freeBytes: 400, totalBytes: 1000 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const local = [{ ...instances[0], filesystemMode: "local" }] as InstanceResponse[]
    const { result, rerender, unmount } = renderHook(
      ({ list }) => useAllInstanceStats(list, { enabled: true }),
      { wrapper, initialProps: { list: local } }
    )
    await waitFor(() => expect(result.current[0].disk).toEqual({ freeBytes: 400, totalBytes: 1000 }))

    rerender({ list: [{ ...local[0], filesystemMode: "none" }] })
    expect(result.current[0].disk).toBeNull()
    unmount()
    client.clear()
  })
})

describe("Dashboard header", () => {
  it("turns incognito mode on and off on a phone where the desktop top bar is hidden", async () => {
    stubPhone("upright")
    _resetClientSettingsForTests()
    seedAndMarkReady({})
    mocks.state = healthy
    mocks.instances = instances
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <Dashboard />
          </TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    fireEvent.click(screen.getByRole("button", { name: "Turn on incognito mode" }))
    expect(readRaw("qui-incognito-mode")).toBe("true")
    expect(screen.getByRole("button", { name: "Turn off incognito mode" }).getAttribute("aria-pressed")).toBe("true")

    fireEvent.click(screen.getByRole("button", { name: "Turn off incognito mode" }))
    expect(readRaw("qui-incognito-mode")).toBe("false")
    client.clear()
    vi.unstubAllGlobals()
  })

  it("defers the desktop incognito toggle to the app header", () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    seedAndMarkReady({})
    mocks.state = healthy
    mocks.instances = instances
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <Dashboard />
          </TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    expect(screen.queryByRole("button", { name: /incognito mode/i })).toBeNull()
    client.clear()
    vi.unstubAllGlobals()
  })

  it("waits for client settings to settle before enabling layout editing", async () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    await LazyDashboardLayoutEditor.preload()
    mocks.state = healthy
    mocks.instances = instances
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <Dashboard />
          </TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    const editButton = screen.getByRole("button", { name: "Edit layout" })
    expect(editButton.getAttribute("aria-disabled")).toBe("true")
    fireEvent.click(editButton)
    expect(editButton.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByRole("region", { name: "Dashboard layout controls" })).toBeNull()

    const serverLayout = hideCard(cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT), "storage")
    const serverSettings = { [DASHBOARD_LAYOUT_SETTING_KEY]: JSON.stringify(serverLayout) }
    act(() => {
      applyServerSettings(serverSettings)
      seedAndMarkReady(serverSettings)
    })

    expect(editButton.getAttribute("aria-disabled")).toBeNull()
    fireEvent.click(editButton)
    expect(screen.getByRole("region", { name: "Dashboard layout controls" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Hide Storage" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col2).not.toContain("storage")
    client.clear()
    vi.unstubAllGlobals()
  })

  it("closes Edit Mode when the active Display profile changes in another tab", async () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    const seen = { [seenKey("dashboard-layout")]: "true" }
    applyServerSettings(seen)
    seedAndMarkReady(seen)
    const laptopId = createDisplayProfile("Laptop")
    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)
    await LazyDashboardLayoutEditor.preload()
    mocks.state = healthy
    mocks.instances = instances
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <Dashboard />
          </TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    const editButton = screen.getByRole("button", { name: "Edit layout" })
    fireEvent.click(editButton)
    expect(screen.getByRole("region", { name: "Dashboard layout controls" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Hide Library" }))

    act(() => {
      localStorage.setItem("qui-display-profile-active", laptopId)
      window.dispatchEvent(new StorageEvent("storage", { key: "qui-display-profile-active", newValue: laptopId }))
    })

    expect(screen.queryByRole("region", { name: "Dashboard layout controls" })).toBeNull()
    expect(screen.getByRole("button", { name: "Edit layout" }).getAttribute("aria-expanded")).toBe("false")

    const laptopLayout = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(laptopLayout.zones.col2).toContain("library")

    act(() => {
      localStorage.setItem("qui-display-profile-active", DEFAULT_DISPLAY_PROFILE_ID)
      window.dispatchEvent(new StorageEvent("storage", { key: "qui-display-profile-active", newValue: DEFAULT_DISPLAY_PROFILE_ID }))
    })
    expect(screen.queryByRole("region", { name: "Dashboard layout controls" })).toBeNull()

    client.clear()
    vi.unstubAllGlobals()
  })
})

describe("Dashboard boot-cache hydration", () => {
  it("shows the saved numbers with no status icon while the stream connects", async () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    seedAndMarkReady({})
    const cachedStats: TorrentStats = {
      total: 5,
      downloading: 0,
      seeding: 5,
      paused: 0,
      error: 0,
      totalDownloadSpeed: 0,
      totalUploadSpeed: 0,
      totalSize: 1024,
      totalSeedingSize: 1024,
      uniqueSize: 1024,
      uniqueSeedingSize: 1024,
    }
    setSignedInHint(true)
    saveCachedDashboardStats({ 1: { stats: cachedStats } })
    expect(readCachedDashboardStats()?.[1]?.stats?.total).toBe(5)

    let resolveFallback!: (value: TorrentResponse) => void
    mocks.getTorrents.mockImplementation(
      () => new Promise<TorrentResponse>(resolve => { resolveFallback = resolve })
    )
    mocks.state = { connected: false, initialized: false, dataStalled: false, error: null, retrying: false, retryAttempt: 0 }
    mocks.instances = [{ ...instances[0], connected: true }]

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <Dashboard />
          </TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )

    expect(screen.getByText("Example")).toBeTruthy()
    expect(screen.queryByText("Loading")).toBeNull()

    await act(async () => {
      resolveFallback({
        torrents: [],
        total: 5,
        stats: { ...cachedStats, totalUploadSpeed: 2048 },
        cacheMetadata: { source: "cache", age: 30, isStale: true },
      })
    })

    const row = screen.getByText("Example").closest("li") as HTMLElement
    await within(row).findByText("2 KiB/s")
    expect(within(row).queryAllByRole("img")).toEqual([])

    client.clear()
    vi.unstubAllGlobals()
  })
})

describe("Dashboard layout Feature notice", () => {
  const NOTICE_TITLE = "Customize your Dashboard"

  function renderDashboard() {
    mocks.state = healthy
    mocks.instances = instances
    mocks.getTorrents.mockResolvedValue({ torrents: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    render(
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <Dashboard />
          </TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )
    return client
  }

  it("opens Edit Mode from the notice action and marks the notice seen", async () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    await LazyDashboardLayoutEditor.preload()
    const client = renderDashboard()

    expect(screen.queryByRole("region", { name: NOTICE_TITLE })).toBeNull()

    act(() => {
      applyServerSettings({})
      seedAndMarkReady({})
    })

    const bubble = screen.getByRole("region", { name: NOTICE_TITLE })
    fireEvent.click(within(bubble).getByRole("button", { name: "Edit layout" }))

    expect(screen.queryByRole("region", { name: NOTICE_TITLE })).toBeNull()
    expect(readRaw(seenKey("dashboard-layout"))).toBe("true")
    expect(screen.getByRole("region", { name: "Dashboard layout controls" })).toBeTruthy()
    client.clear()
  })

  it("hides the notice for good when the Edit layout button is used directly", async () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    await LazyDashboardLayoutEditor.preload()
    act(() => {
      applyServerSettings({})
      seedAndMarkReady({})
    })
    const client = renderDashboard()

    expect(screen.getByRole("region", { name: NOTICE_TITLE })).toBeTruthy()
    const [headerEditButton] = screen.getAllByRole("button", { name: "Edit layout" })
    fireEvent.click(headerEditButton)

    expect(screen.queryByRole("region", { name: NOTICE_TITLE })).toBeNull()
    expect(readRaw(seenKey("dashboard-layout"))).toBe("true")
    expect(screen.getByRole("region", { name: "Dashboard layout controls" })).toBeTruthy()
    client.clear()
  })

  it("suppresses the notice and marks it seen when a custom layout is already saved", () => {
    stubPhone("desktop")
    _resetClientSettingsForTests()
    const custom = hideCard(cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT), "library")
    const serverSettings = { [DASHBOARD_LAYOUT_SETTING_KEY]: JSON.stringify(custom) }
    act(() => {
      applyServerSettings(serverSettings)
      seedAndMarkReady(serverSettings)
    })
    const client = renderDashboard()

    expect(screen.queryByRole("region", { name: NOTICE_TITLE })).toBeNull()
    expect(readRaw(seenKey("dashboard-layout"))).toBe("true")
    client.clear()
  })
})

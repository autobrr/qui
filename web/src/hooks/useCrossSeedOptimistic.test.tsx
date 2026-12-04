/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  patchCrossSeedSettings: vi.fn(),
  updateDirScanSettings: vi.fn(),
  deleteDirScanDirectory: vi.fn(),
  listDirScanDirectories: vi.fn(),
  getCrossSeedStatus: vi.fn(),
  getCrossSeedSettings: vi.fn(),
  getDirScanSettings: vi.fn(),
}))

vi.mock("@/lib/api", () => ({ api: mocks }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }))

import { CROSS_SEED_SETTINGS_KEY, useCrossSeedSettings, usePatchCrossSeedSettings } from "@/hooks/useCrossSeedSettings"
import { DIR_SCAN_DIRECTORIES_KEY, DIR_SCAN_SETTINGS_KEY, useDeleteDirScanDirectory, useDirScanSettings, useUpdateDirScanSettings } from "@/hooks/useDirScan"

interface Deferred {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

function deferred(mock: ReturnType<typeof vi.fn>): Deferred {
  const handle: Deferred = { resolve: () => {}, reject: () => {} }
  mock.mockImplementation(() => new Promise((resolve, reject) => {
    handle.resolve = resolve
    handle.reject = reject
  }))
  return handle
}

function calls(mock: ReturnType<typeof vi.fn>, count: number): Deferred[] {
  return Array.from({ length: count }, () => {
    const handle: Deferred = { resolve: () => {}, reject: () => {} }
    mock.mockImplementationOnce(() => new Promise((resolve, reject) => {
      handle.resolve = resolve
      handle.reject = reject
    }))
    return handle
  })
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.getCrossSeedStatus.mockResolvedValue({ running: false })
  mocks.listDirScanDirectories.mockResolvedValue([])
})

describe("usePatchCrossSeedSettings", () => {
  it("shows the new value before the server answers", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, { enabled: false, runIntervalMinutes: 30 })
    const call = deferred(mocks.patchCrossSeedSettings)
    const { result } = renderHook(() => usePatchCrossSeedSettings(), { wrapper })

    act(() => result.current.mutate({ enabled: true }))

    await waitFor(() => expect(client.getQueryData(CROSS_SEED_SETTINGS_KEY)).toMatchObject({ enabled: true, runIntervalMinutes: 30 }))
    call.resolve({ enabled: true, runIntervalMinutes: 30 })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(client.getQueryData(CROSS_SEED_SETTINGS_KEY)).toEqual({ enabled: true, runIntervalMinutes: 30 })
  })

  it("puts the old value back when the save fails", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, { enabled: false, runIntervalMinutes: 30 })
    const call = deferred(mocks.patchCrossSeedSettings)
    const { result } = renderHook(() => usePatchCrossSeedSettings(), { wrapper })

    act(() => result.current.mutate({ enabled: true }))
    await waitFor(() => expect(client.getQueryData(CROSS_SEED_SETTINGS_KEY)).toMatchObject({ enabled: true }))
    call.reject(new Error("boom"))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(client.getQueryData(CROSS_SEED_SETTINGS_KEY)).toEqual({ enabled: false, runIntervalMinutes: 30 })
  })

  it("keeps a later save that succeeded when an earlier one fails", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, { enabled: false, runIntervalMinutes: 30 })
    mocks.getCrossSeedSettings.mockResolvedValue({ enabled: false, runIntervalMinutes: 60 })
    const [first, second] = calls(mocks.patchCrossSeedSettings, 2)
    const { result } = renderHook(() => ({ settings: useCrossSeedSettings(), rss: usePatchCrossSeedSettings(), library: usePatchCrossSeedSettings() }), { wrapper })

    act(() => result.current.rss.mutate({ enabled: true }))
    await waitFor(() => expect(mocks.patchCrossSeedSettings).toHaveBeenCalledTimes(1))
    act(() => result.current.library.mutate({ runIntervalMinutes: 60 }))
    await waitFor(() => expect(mocks.patchCrossSeedSettings).toHaveBeenCalledTimes(2))
    second.resolve({ enabled: false, runIntervalMinutes: 60 })
    await waitFor(() => expect(result.current.library.isSuccess).toBe(true))
    first.reject(new Error("boom"))
    await waitFor(() => expect(result.current.rss.isError).toBe(true))

    await waitFor(() => expect(result.current.settings.data).toEqual({ enabled: false, runIntervalMinutes: 60 }))
  })

  it("keeps the stored API keys out of the cached settings", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, { gazelleEnabled: false, redactedApiKey: "" })
    deferred(mocks.patchCrossSeedSettings)
    const { result } = renderHook(() => usePatchCrossSeedSettings(), { wrapper })

    act(() => result.current.mutate({ gazelleEnabled: true, redactedApiKey: "planted-key" }))

    await waitFor(() => expect(client.getQueryData(CROSS_SEED_SETTINGS_KEY)).toMatchObject({ gazelleEnabled: true, redactedApiKey: "" }))
  })
})

describe("useUpdateDirScanSettings", () => {
  it("shows the new value at once and puts the old one back on failure", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(DIR_SCAN_SETTINGS_KEY, { enabled: false, maxSearcheesPerRun: 10 })
    const call = deferred(mocks.updateDirScanSettings)
    const { result } = renderHook(() => useUpdateDirScanSettings(), { wrapper })

    act(() => result.current.mutate({ enabled: true }))
    await waitFor(() => expect(client.getQueryData(DIR_SCAN_SETTINGS_KEY)).toEqual({ enabled: true, maxSearcheesPerRun: 10 }))
    call.reject(new Error("boom"))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(client.getQueryData(DIR_SCAN_SETTINGS_KEY)).toEqual({ enabled: false, maxSearcheesPerRun: 10 })
  })
})

describe("useUpdateDirScanSettings with two saves", () => {
  it("keeps a later save that succeeded when an earlier one fails", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(DIR_SCAN_SETTINGS_KEY, { enabled: false, maxSearcheesPerRun: 10 })
    mocks.getDirScanSettings.mockResolvedValue({ enabled: false, maxSearcheesPerRun: 20 })
    const [first, second] = calls(mocks.updateDirScanSettings, 2)
    const { result } = renderHook(() => ({ settings: useDirScanSettings(), toggle: useUpdateDirScanSettings(), dialog: useUpdateDirScanSettings() }), { wrapper })

    act(() => result.current.toggle.mutate({ enabled: true }))
    await waitFor(() => expect(mocks.updateDirScanSettings).toHaveBeenCalledTimes(1))
    act(() => result.current.dialog.mutate({ maxSearcheesPerRun: 20 }))
    await waitFor(() => expect(mocks.updateDirScanSettings).toHaveBeenCalledTimes(2))
    second.resolve({ enabled: false, maxSearcheesPerRun: 20 })
    await waitFor(() => expect(result.current.dialog.isSuccess).toBe(true))
    first.reject(new Error("boom"))
    await waitFor(() => expect(result.current.toggle.isError).toBe(true))

    await waitFor(() => expect(result.current.settings.data).toEqual({ enabled: false, maxSearcheesPerRun: 20 }))
  })
})

describe("useDeleteDirScanDirectory", () => {
  it("drops the directory at once and brings it back on failure", async () => {
    const { client, wrapper } = setup()
    const directories = [{ id: 1, path: "/data/a" }, { id: 2, path: "/data/b" }]
    client.setQueryData(DIR_SCAN_DIRECTORIES_KEY, directories)
    mocks.listDirScanDirectories.mockResolvedValue(directories)
    const call = deferred(mocks.deleteDirScanDirectory)
    const { result } = renderHook(() => useDeleteDirScanDirectory(), { wrapper })

    act(() => result.current.mutate(1))
    await waitFor(() => expect(client.getQueryData(DIR_SCAN_DIRECTORIES_KEY)).toEqual([{ id: 2, path: "/data/b" }]))
    call.reject(new Error("boom"))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(client.getQueryData(DIR_SCAN_DIRECTORIES_KEY)).toEqual(directories)
  })
})

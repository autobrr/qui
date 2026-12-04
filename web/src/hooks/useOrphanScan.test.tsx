/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import type { OrphanScanRun, OrphanScanSettings } from "@/types"

const api = vi.hoisted(() => ({
  updateOrphanScanSettings: vi.fn(),
  cancelOrphanScanRun: vi.fn(),
}))
vi.mock("@/lib/api", () => ({ api }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))

import { useDiscardOrphanScanResults, useToggleOrphanScan } from "@/hooks/useOrphanScan"

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

const settings = { instanceId: 1, enabled: false, gracePeriodMinutes: 10 } as unknown as OrphanScanSettings
const run = { id: 7, instanceId: 1, status: "preview_ready", filesFound: 3 } as unknown as OrphanScanRun
const status = (client: QueryClient) => client.getQueryData<OrphanScanRun[]>(["orphan-scan", 1, "runs", 5])?.[0].status

describe("useToggleOrphanScan", () => {
  it("shows the new switch value before the server answers", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(["orphan-scan", 1, "settings"], settings)
    const request = deferred<OrphanScanSettings>()
    api.updateOrphanScanSettings.mockReturnValue(request.promise)
    const { result } = renderHook(() => useToggleOrphanScan(1), { wrapper })

    act(() => result.current.mutate(true))

    await waitFor(() => expect(client.getQueryData<OrphanScanSettings>(["orphan-scan", 1, "settings"])?.enabled).toBe(true))
    expect(api.updateOrphanScanSettings).toHaveBeenCalledWith(1, { enabled: true })
    request.resolve({ ...settings, enabled: true })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
  })

  it("puts the old value back when the save fails", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(["orphan-scan", 1, "settings"], settings)
    const request = deferred<OrphanScanSettings>()
    api.updateOrphanScanSettings.mockReturnValue(request.promise)
    const { result } = renderHook(() => useToggleOrphanScan(1), { wrapper })

    act(() => result.current.mutate(true))
    await waitFor(() => expect(client.getQueryData<OrphanScanSettings>(["orphan-scan", 1, "settings"])?.enabled).toBe(true))
    request.reject(new Error("boom"))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(client.getQueryData<OrphanScanSettings>(["orphan-scan", 1, "settings"])?.enabled).toBe(false)
  })
})

describe("useDiscardOrphanScanResults", () => {
  it("marks the run canceled before the server answers, and restores it when the call fails", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(["orphan-scan", 1, "runs", 5], [run])
    const request = deferred<{ status: string }>()
    api.cancelOrphanScanRun.mockReturnValue(request.promise)
    const { result } = renderHook(() => useDiscardOrphanScanResults(1), { wrapper })

    act(() => result.current.mutate(7))

    await waitFor(() => expect(status(client)).toBe("canceled"))
    request.reject(new Error("boom"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(status(client)).toBe("preview_ready")
  })
})

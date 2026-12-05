/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import type { InstanceReannounceSettings, InstanceResponse } from "@/types"

const api = vi.hoisted(() => ({
  updateInstance: vi.fn(),
  testConnection: vi.fn(),
}))
vi.mock("@/lib/api", () => ({ api }))

import { useSaveReannounceSettings, useToggleReannounce } from "./use-reannounce-settings"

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

const off = { enabled: false, initialWaitSeconds: 15 } as unknown as InstanceReannounceSettings
const instance = { id: 1, name: "box", host: "http://127.0.0.1", username: "u", tlsSkipVerify: false, connected: true, reannounceSettings: off } as unknown as InstanceResponse
const enabled = (client: QueryClient) => client.getQueryData<InstanceResponse[]>(["instances"])?.[0].reannounceSettings?.enabled

describe("useToggleReannounce", () => {
  it("shows the switch on before the server answers, and off again when the save fails", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(["instances"], [instance])
    const request = deferred<InstanceResponse>()
    api.updateInstance.mockReturnValue(request.promise)
    const { result } = renderHook(() => useToggleReannounce(), { wrapper })

    act(() => result.current.mutate({ id: 1, instance, settings: { ...off, enabled: true } }))

    await waitFor(() => expect(enabled(client)).toBe(true))
    request.reject(new Error("boom"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(enabled(client)).toBe(false)
  })

  it("settles without waiting for the connection test, and writes its answer when it lands", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(["instances"], [instance])
    const test = deferred<{ connected: boolean; message: string }>()
    api.updateInstance.mockResolvedValue({ ...instance, reannounceSettings: { ...off, enabled: true } })
    api.testConnection.mockReturnValue(test.promise)
    const { result } = renderHook(() => useToggleReannounce(), { wrapper })

    act(() => result.current.mutate({ id: 1, instance, settings: { ...off, enabled: true } }))

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(client.getQueryData<InstanceResponse[]>(["instances"])?.[0].connected).toBe(true)
    test.resolve({ connected: false, message: "" })
    await waitFor(() => expect(client.getQueryData<InstanceResponse[]>(["instances"])?.[0].connected).toBe(false))
  })
})

describe("useSaveReannounceSettings", () => {
  it("leaves the saved settings alone until the server answers", async () => {
    const { client, wrapper } = setup()
    client.setQueryData(["instances"], [instance])
    const request = deferred<InstanceResponse>()
    api.updateInstance.mockReturnValue(request.promise)
    api.testConnection.mockResolvedValue({ connected: true, message: "" })
    const { result } = renderHook(() => useSaveReannounceSettings(), { wrapper })

    act(() => result.current.mutate({ id: 1, instance, settings: { ...off, enabled: true } }))
    await waitFor(() => expect(result.current.isPending).toBe(true))
    expect(enabled(client)).toBe(false)

    request.resolve({ ...instance, reannounceSettings: { ...off, enabled: true } })
    await waitFor(() => expect(enabled(client)).toBe(true))
  })
})

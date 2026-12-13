/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

import { instancesKey, useInstances } from "@/hooks/useInstances"
import "@/i18n"
import { clearBootCache, saveCachedInstances } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import { DEFAULT_REANNOUNCE_SETTINGS } from "@/lib/instance-validation"
import { server } from "@/test/msw/server"
import type { InstanceResponse } from "@/types"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

afterEach(() => {
  clearBootCache()
  localStorage.clear()
  vi.clearAllMocks()
})

const stored = { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", isActive: true, connected: true, hasDecryptionError: false } as InstanceResponse
const second = { id: 2, name: "archive", host: "http://127.0.0.1:8081", isActive: true, connected: true, hasDecryptionError: false } as InstanceResponse

it("ends the save when the update answers, keeps the row connected, and reports a failed connection test after it", async () => {
  let finishTest: (result: { connected: boolean; error?: string }) => void = () => {}
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([stored])),
    http.put("*/api/instances/1", () => HttpResponse.json({ ...stored, name: "renamed", connected: false })),
    http.post("*/api/instances/1/test", async () => HttpResponse.json(await new Promise<{ connected: boolean; error?: string }>((resolve) => { finishTest = resolve })))
  )
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useInstances(), { wrapper })
  await waitFor(() => expect(result.current.instances).toHaveLength(1))

  act(() => result.current.updateInstance({ id: 1, data: { name: "renamed" } }))

  await waitFor(() => expect(result.current.isUpdating).toBe(false))
  expect(queryClient.getQueryData<InstanceResponse[]>(instancesKey)?.[0]).toMatchObject({ name: "renamed", connected: true })
  expect(toast.error).not.toHaveBeenCalled()

  finishTest({ connected: false, error: "connection refused" })

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Connection test failed", { description: "Connection refused" }))
})

it("keeps isBootSnapshot true across partial-list create and delete writes before full refresh", async () => {
  setSignedInHint(true)
  saveCachedInstances([stored, second])

  let resolveInstances!: (instances: InstanceResponse[]) => void
  const instancesPromise = new Promise<InstanceResponse[]>((resolve) => {
    resolveInstances = resolve
  })

  server.use(
    http.get("*/api/instances", async () => HttpResponse.json(await instancesPromise)),
    http.post("*/api/instances", () => HttpResponse.json({ ...second, id: 3, name: "third" })),
    http.post("*/api/instances/3/test", () => HttpResponse.json({ connected: true, message: "ok" })),
    http.delete("*/api/instances/2", () => new HttpResponse(null, { status: 204 }))
  )

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useInstances(), { wrapper })

  expect(result.current.isBootSnapshot).toBe(true)

  act(() => result.current.createInstance({
    name: "third",
    host: "http://127.0.0.1:8082",
    username: "admin",
    tlsSkipVerify: false,
    hasLocalFilesystemAccess: false,
    reannounceSettings: DEFAULT_REANNOUNCE_SETTINGS,
  }))
  await waitFor(() => expect(result.current.instances?.some((i) => i.id === 3)).toBe(true))
  expect(result.current.isBootSnapshot).toBe(true)

  act(() => result.current.deleteInstance({ id: 2, name: "archive" }))
  await waitFor(() => expect(result.current.instances?.some((i) => i.id === 2)).toBe(false))
  expect(result.current.isBootSnapshot).toBe(true)

  resolveInstances([stored, { ...second, id: 3, name: "third" }])
  await waitFor(() => expect(result.current.isBootSnapshot).toBe(false))
})

it("does not restore stale boot rows over fresh server data when a status mutation fails", async () => {
  setSignedInHint(true)
  saveCachedInstances([stored])

  let rejectStatus!: () => void
  let allowInstances = false

  server.use(
    http.get("*/api/instances", () => {
      if (!allowInstances) {
        return new Promise<Response>(() => {})
      }
      return HttpResponse.json([stored])
    }),
    http.put("*/api/instances/1/status", () => new Promise<Response>((resolve) => {
      rejectStatus = () => resolve(HttpResponse.json({ error: "failed" }, { status: 500 }))
    }))
  )

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useInstances(), { wrapper })

  expect(result.current.isBootSnapshot).toBe(true)

  act(() => result.current.setInstanceStatus({ id: 1, isActive: false }))
  await waitFor(() => expect(result.current.isUpdatingStatus).toBe(true))

  allowInstances = true
  await act(async () => {
    await result.current.refetch()
  })
  await waitFor(() => expect(result.current.isBootSnapshot).toBe(false))
  expect(queryClient.getQueryData<InstanceResponse[]>(instancesKey)?.[0]?.host).toBe("http://127.0.0.1:8080")

  allowInstances = false
  rejectStatus()
  await waitFor(() => expect(result.current.isUpdatingStatus).toBe(false))

  expect(result.current.isBootSnapshot).toBe(false)
  expect(queryClient.getQueryData<InstanceResponse[]>(instancesKey)?.[0]?.host).toBe("http://127.0.0.1:8080")
})

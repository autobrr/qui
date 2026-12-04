/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { expect, it, vi } from "vitest"

import { instancesKey, useInstances } from "@/hooks/useInstances"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { InstanceResponse } from "@/types"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const stored = { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", isActive: true, connected: true, hasDecryptionError: false } as InstanceResponse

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

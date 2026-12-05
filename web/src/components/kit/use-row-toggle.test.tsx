/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { toast } from "sonner"
import { describe, expect, it, vi } from "vitest"

import { useRowToggle } from "./use-row-toggle"

interface Target {
  id: number
  name: string
  enabled: boolean
}

const LIST_KEY = ["targets"]

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  queryClient.setQueryData<Target[]>(LIST_KEY, [{ id: 1, name: "one", enabled: true }, { id: 2, name: "two", enabled: false }])
  const requests: { row: Target; checked: boolean; resolve: () => void; reject: (error: Error) => void }[] = []
  const mutationFn = vi.fn((row: Target, checked: boolean) => new Promise<void>((resolve, reject) => {
    requests.push({ row, checked, resolve, reject })
  }))
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useRowToggle<Target>({
    listKey: LIST_KEY,
    mutationKey: ["targets", "toggle"],
    checked: (row) => row.enabled,
    patch: (row, enabled) => ({ ...row, enabled }),
    mutationFn,
    failedText: "Could not change the target",
  }), { wrapper })
  const rows = () => queryClient.getQueryData<Target[]>(LIST_KEY) ?? []
  const row = (id: number) => rows().find((candidate) => candidate.id === id) ?? rows()[0]
  return { result, rows, row, requests, mutationFn }
}

describe("useRowToggle", () => {
  it("flips the row in the cache before the server answers, marks only that row pending, and ignores a second flip of it", async () => {
    const { result, row, requests, mutationFn } = setup()

    act(() => result.current.enabled(row(1)).onCheckedChange(false))

    await waitFor(() => expect(row(1).enabled).toBe(false))
    await waitFor(() => expect(result.current.enabled(row(1)).pending).toBe(true))
    expect(result.current.enabled(row(1)).checked).toBe(false)
    expect(result.current.enabled(row(2)).pending).toBe(false)

    act(() => result.current.enabled(row(1)).onCheckedChange(true))
    expect(mutationFn).toHaveBeenCalledTimes(1)

    await act(async () => requests[0].resolve())
    await waitFor(() => expect(result.current.enabled(row(1)).pending).toBe(false))
    expect(row(1).enabled).toBe(false)
  })

  it("puts the row back and says what failed when the server refuses", async () => {
    const error = vi.spyOn(toast, "error")
    const { result, row, requests } = setup()

    act(() => result.current.enabled(row(2)).onCheckedChange(true))
    await waitFor(() => expect(row(2).enabled).toBe(true))

    await act(async () => requests[0].reject(new Error("server down")))

    await waitFor(() => expect(row(2).enabled).toBe(false))
    expect(error).toHaveBeenCalledWith("Could not change the target", { description: "server down" })
    expect(row(1).enabled).toBe(true)
  })
})

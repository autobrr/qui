/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FilterView } from "@/types"

const mocks = vi.hoisted(() => ({
  listFilterViews: vi.fn(),
  createFilterView: vi.fn(),
  updateFilterView: vi.fn(),
  deleteFilterView: vi.fn(),
}))

vi.mock("@/lib/api", () => ({ api: mocks }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

import { FILTER_VIEWS_KEY, useCreateFilterView, useDeleteFilterView, useUpdateFilterView } from "@/hooks/useFilterViews"

const MOVIES: FilterView = { id: 7, name: "Movies", filters: { status: ["downloading"] }, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }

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

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(FILTER_VIEWS_KEY, [MOVIES])
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

const names = (client: QueryClient) => client.getQueryData<FilterView[]>(FILTER_VIEWS_KEY)?.map(view => view.name)

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listFilterViews.mockImplementation(() => new Promise(() => {}))
})

describe("filter view mutations", () => {
  it("lists a new view before the server answers and drops it when the save fails", async () => {
    const { client, wrapper } = setup()
    const call = deferred(mocks.createFilterView)
    const { result } = renderHook(() => useCreateFilterView(), { wrapper })

    act(() => result.current.mutate({ name: "Shows", filters: {} }))
    await waitFor(() => expect(names(client)).toEqual(["Movies", "Shows"]))
    expect(client.getQueryData<FilterView[]>(FILTER_VIEWS_KEY)?.[1].id).toBeLessThan(0)

    call.reject(new Error("boom"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(names(client)).toEqual(["Movies"])
  })

  it("shows a rename at once and puts the old name back when it fails", async () => {
    const { client, wrapper } = setup()
    const call = deferred(mocks.updateFilterView)
    const { result } = renderHook(() => useUpdateFilterView(), { wrapper })

    act(() => result.current.mutate({ id: 7, data: { name: "Films", filters: MOVIES.filters } }))
    await waitFor(() => expect(names(client)).toEqual(["Films"]))

    call.reject(new Error("boom"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(names(client)).toEqual(["Movies"])
  })

  it("removes a view at once and brings it back when the delete fails", async () => {
    const { client, wrapper } = setup()
    const call = deferred(mocks.deleteFilterView)
    const { result } = renderHook(() => useDeleteFilterView(), { wrapper })

    act(() => result.current.mutate(7))
    await waitFor(() => expect(names(client)).toEqual([]))

    call.reject(new Error("boom"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(names(client)).toEqual(["Movies"])
  })
})

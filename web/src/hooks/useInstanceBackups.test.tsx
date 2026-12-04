/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    triggerBackup: vi.fn(),
    importBackupManifest: vi.fn(),
    deleteBackupRun: vi.fn(),
    deleteAllBackups: vi.fn(),
    listBackupRuns: vi.fn(),
  },
}))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))

import { api } from "@/lib/api"
import { useBackupRuns, useDeleteAllBackupRuns, useDeleteBackupRun, useImportBackupManifest, useTriggerBackup } from "@/hooks/useInstanceBackups"

const mockedApi = vi.mocked(api, true)

const run = { id: 7, instanceId: 1, status: "pending" } as never
const existingRun = { id: 3, instanceId: 1, status: "success" }
const orphanRuns = [{ id: 9, status: "completed" }]

function makeClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(["instance-backups", 1, "runs", 25, 0], { runs: [existingRun], hasMore: false })
  queryClient.setQueryData(["orphan-scan", 1, "runs", null], orphanRuns)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { queryClient, wrapper }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

type RunMutation = { mutateAsync: (payload: never) => Promise<unknown> }

async function expectPrependsRun(hook: () => RunMutation, payload: unknown) {
  mockedApi.triggerBackup.mockResolvedValue(run)
  mockedApi.importBackupManifest.mockResolvedValue(run)
  const { queryClient, wrapper } = makeClient()
  const { result } = renderHook(hook, { wrapper })

  await expect(result.current.mutateAsync(payload as never)).resolves.toEqual(run)

  expect(queryClient.getQueryData(["instance-backups", 1, "runs", 25, 0])).toEqual({ runs: [run, existingRun], hasMore: false })
  expect(queryClient.getQueryData(["orphan-scan", 1, "runs", null])).toBe(orphanRuns)
}

describe("backup run mutations", () => {
  it("useTriggerBackup prepends the run without touching other features' runs queries", async () => {
    await expectPrependsRun(() => useTriggerBackup(1), {})
  })

  it("useImportBackupManifest prepends the run without touching other features' runs queries", async () => {
    await expectPrependsRun(() => useImportBackupManifest(1), new File([], "m.json"))
  })
})

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const listedRuns = (queryClient: QueryClient) =>
  queryClient.getQueryData<{ runs: { id: number; status: string }[] }>(["instance-backups", 1, "runs", 25, 0])?.runs ?? []

describe("backup run feedback", () => {
  it("useTriggerBackup lists a queued run before the server answers, and drops it when the request fails", async () => {
    const request = deferred<never>()
    mockedApi.triggerBackup.mockReturnValue(request.promise)
    const { queryClient, wrapper } = makeClient()
    const { result } = renderHook(() => useTriggerBackup(1), { wrapper })

    act(() => result.current.mutate({ kind: "manual", requestedBy: "ui" }))

    await waitFor(() => expect(listedRuns(queryClient)).toHaveLength(2))
    expect(listedRuns(queryClient)[0]).toMatchObject({ status: "pending" })
    expect(listedRuns(queryClient)[0].id).toBeLessThan(0)

    request.reject(new Error("boom"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(listedRuns(queryClient)).toEqual([existingRun])
  })

  it("useDeleteBackupRun keeps the row while the delete runs, and removes it when the server confirms", async () => {
    const request = deferred<{ deleted: boolean }>()
    mockedApi.deleteBackupRun.mockReturnValue(request.promise)
    const { queryClient, wrapper } = makeClient()
    const { result } = renderHook(() => useDeleteBackupRun(1), { wrapper })

    act(() => result.current.mutate(3))
    await waitFor(() => expect(result.current.isPending).toBe(true))
    expect(listedRuns(queryClient)).toEqual([existingRun])

    request.resolve({ deleted: true })
    await waitFor(() => expect(listedRuns(queryClient)).toEqual([]))
  })
})

describe("useBackupRuns", () => {
  it("keeps the rows of the last page while the next page loads, and no row of another instance", async () => {
    mockedApi.listBackupRuns.mockImplementation((instanceId, page) =>
      instanceId === 1 && !page?.offset ? Promise.resolve({ runs: [existingRun], hasMore: true } as never) : new Promise(() => {})
    )
    const { wrapper } = makeClient()
    const { result, rerender } = renderHook(
      ({ instanceId, offset }) => useBackupRuns(instanceId, { limit: 10, offset }),
      { wrapper, initialProps: { instanceId: 1, offset: 0 } }
    )
    await waitFor(() => expect(result.current.data?.runs).toEqual([existingRun]))

    rerender({ instanceId: 1, offset: 10 })
    expect(result.current.isPlaceholderData).toBe(true)
    expect(result.current.data?.runs).toEqual([existingRun])

    rerender({ instanceId: 2, offset: 0 })
    expect(result.current.data).toBeUndefined()
    expect(result.current.isLoading).toBe(true)
  })
})

describe("backup run total", () => {
  it("follows each run that the page adds or removes", async () => {
    mockedApi.triggerBackup.mockResolvedValue(run)
    mockedApi.deleteBackupRun.mockResolvedValue({ deleted: true } as never)
    mockedApi.deleteAllBackups.mockResolvedValue(undefined as never)
    mockedApi.listBackupRuns.mockReturnValue(new Promise(() => {}))
    const { queryClient, wrapper } = makeClient()
    queryClient.setQueryData(["instance-backups", 1, "runs", 25, 0], { runs: [existingRun], hasMore: true, total: 30 })
    const total = () => queryClient.getQueryData<{ total?: number }>(["instance-backups", 1, "runs", 25, 0])?.total
    const { result } = renderHook(() => ({ trigger: useTriggerBackup(1), remove: useDeleteBackupRun(1), removeAll: useDeleteAllBackupRuns(1) }), { wrapper })

    await act(() => result.current.trigger.mutateAsync({ kind: "manual", requestedBy: "ui" }))
    expect(total()).toBe(31)
    await act(() => result.current.remove.mutateAsync(3))
    expect(total()).toBe(30)
    await act(() => result.current.removeAll.mutateAsync())
    expect(total()).toBe(0)
  })

  it("stays unknown when the server sends none", async () => {
    mockedApi.deleteBackupRun.mockResolvedValue({ deleted: true } as never)
    mockedApi.listBackupRuns.mockReturnValue(new Promise(() => {}))
    const { queryClient, wrapper } = makeClient()
    const { result } = renderHook(() => useDeleteBackupRun(1), { wrapper })

    await act(() => result.current.mutateAsync(3))
    expect(queryClient.getQueryData<{ total?: number }>(["instance-backups", 1, "runs", 25, 0])?.total).toBeUndefined()
  })
})

describe("useBackupRuns while a restore runs", () => {
  it("asks for the runs again without an active backup run", async () => {
    mockedApi.listBackupRuns.mockResolvedValue({ runs: [existingRun], hasMore: false } as never)
    const { wrapper } = makeClient()
    renderHook(() => useBackupRuns(1, { limit: 10, offset: 0, restoring: true }), { wrapper })

    await waitFor(() => expect(mockedApi.listBackupRuns.mock.calls.length).toBeGreaterThan(1))
  })
})

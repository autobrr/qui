/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { SystemNotice } from "@/types"

import { systemNoticesQueryKey, useDismissSystemNotice } from "./useSystemNotices"

const mocks = vi.hoisted(() => ({
  dismissSystemNotice: vi.fn(),
  getSystemNotices: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: { dismissSystemNotice: mocks.dismissSystemNotice, getSystemNotices: mocks.getSystemNotices },
}))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const disk = { kind: "disk-low" } as SystemNotice
const update = { kind: "update-failed" } as SystemNotice

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(systemNoticesQueryKey, [disk, update])
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useDismissSystemNotice(), { wrapper })
  return { client, result }
}

beforeEach(() => {
  mocks.getSystemNotices.mockResolvedValue([update])
})

describe("useDismissSystemNotice", () => {
  it("removes the notice before the server answers", async () => {
    let finish: () => void = () => {}
    mocks.dismissSystemNotice.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))
    const { client, result } = setup()

    act(() => result.current.mutate("disk-low"))

    await waitFor(() => expect(client.getQueryData(systemNoticesQueryKey)).toEqual([update]))
    expect(mocks.dismissSystemNotice).toHaveBeenCalledWith("disk-low")
    await act(async () => finish())
  })

  it("brings the notice back and says so when the dismiss fails", async () => {
    let fail: (error: Error) => void = () => {}
    mocks.dismissSystemNotice.mockReturnValue(new Promise<void>((_resolve, reject) => { fail = reject }))
    mocks.getSystemNotices.mockResolvedValue([disk, update])
    const { client, result } = setup()

    act(() => result.current.mutate("disk-low"))
    await waitFor(() => expect(client.getQueryData(systemNoticesQueryKey)).toEqual([update]))

    await act(async () => fail(new Error("offline")))

    await waitFor(() => expect(client.getQueryData(systemNoticesQueryKey)).toEqual([disk, update]))
    expect(mocks.toastError).toHaveBeenCalledWith("systemNotice.dismissFailed", { description: "offline" })
  })
})

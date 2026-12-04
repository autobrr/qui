/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { InstanceMetadata } from "@/hooks/useInstanceMetadata"
import { instanceMetadataKey, useMetadataEdit, withCategory, withoutCategories, withoutTags, withTags } from "./metadata-edits"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const METADATA: InstanceMetadata = {
  tags: ["b-tag", "d-tag"],
  categories: { movies: { name: "movies", savePath: "/data/movies" }, tv: { name: "tv", savePath: "" } },
}

function deferred() {
  let settle: { resolve: () => void; reject: (error: Error) => void } = { resolve: () => {}, reject: () => {} }
  const promise = new Promise<void>((resolve, reject) => {
    settle = { resolve: () => resolve(), reject }
  })
  return { promise, ...settle }
}

afterEach(() => {
  toast.success.mockClear()
  toast.error.mockClear()
})

describe("metadata patches", () => {
  it("adds tags in sort order without a second copy, and removes tags", () => {
    expect(withTags(["c-tag", "b-tag"])(METADATA).tags).toEqual(["b-tag", "c-tag", "d-tag"])
    expect(withoutTags(["b-tag", "x"])(METADATA).tags).toEqual(["d-tag"])
  })

  it("adds or replaces a category, and removes categories", () => {
    expect(withCategory({ name: "tv", savePath: "/data/tv" })(METADATA).categories.tv).toEqual({ name: "tv", savePath: "/data/tv" })
    expect(Object.keys(withCategory({ name: "music", savePath: "" })(METADATA).categories)).toEqual(["movies", "tv", "music"])
    expect(Object.keys(withoutCategories(["movies"])(METADATA).categories)).toEqual(["tv"])
  })
})

describe("useMetadataEdit", () => {
  function setup(send: (tags: string[]) => Promise<unknown>) {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    queryClient.setQueryData(instanceMetadataKey(4), METADATA)
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useMetadataEdit({ instanceId: 4, send, patch: withTags, succeeded: () => "added", failed: "add failed" }), { wrapper })
    const tags = () => queryClient.getQueryData<InstanceMetadata>(instanceMetadataKey(4))?.tags
    return { edit: result, tags }
  }

  it("shows the new tag before the server answers, and keeps it after a success", async () => {
    const answer = deferred()
    const { edit, tags } = setup(() => answer.promise)

    act(() => edit.current(["a-tag"]))
    await waitFor(() => expect(tags()).toEqual(["a-tag", "b-tag", "d-tag"]))

    await act(async () => answer.resolve())
    expect(tags()).toEqual(["a-tag", "b-tag", "d-tag"])
    expect(toast.success).toHaveBeenCalledWith("added")
  })

  it("restores the old tags after a failure, and Try again sends the same tags", async () => {
    const send = vi.fn<(tags: string[]) => Promise<unknown>>()
    const answer = deferred()
    send.mockReturnValueOnce(answer.promise)
    const { edit, tags } = setup(send)

    act(() => edit.current(["a-tag"]))
    await waitFor(() => expect(tags()).toContain("a-tag"))

    await act(async () => answer.reject(new Error("refused")))
    await waitFor(() => expect(tags()).toEqual(["b-tag", "d-tag"]))
    expect(toast.error).toHaveBeenCalledWith("add failed", expect.objectContaining({ description: "refused" }))

    send.mockResolvedValueOnce(undefined)
    const [, options] = toast.error.mock.calls[0]
    act(() => options.action.onClick())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0]).toEqual(["a-tag"])
    await waitFor(() => expect(tags()).toContain("a-tag"))
  })
})

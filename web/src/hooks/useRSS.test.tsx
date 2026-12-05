/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { FeedsUpdatePayload, RSSEventHandlers } from "@/lib/rss-events"
import { isRSSFeed, type RSSAutoDownloadRule, type RSSItems, type RSSRules } from "@/types"
import { rssKeys, useMarkRSSAsRead, useRefreshRSSFeed, useRemoveRSSItem, useRSSFeeds, useSetRSSRule } from "./useRSS"

const { mockApi, rssEventState } = vi.hoisted(() => ({
  mockApi: {
    getRSSItems: vi.fn(() => Promise.resolve({})),
    markRSSAsRead: vi.fn(),
    setRSSRule: vi.fn(),
    removeRSSItem: vi.fn(),
    refreshRSSItem: vi.fn(),
  },
  rssEventState: {
    handlers: undefined as RSSEventHandlers | undefined,
    connect: vi.fn(),
    disconnect: vi.fn(),
  },
}))

vi.mock("@/lib/api", () => ({ api: mockApi }))
vi.mock("@/lib/rss-events", () => ({
  RSSEventSource: class {
    constructor(_instanceId: number, handlers: RSSEventHandlers) {
      rssEventState.handlers = handlers
    }

    connect() {
      rssEventState.connect()
    }

    disconnect() {
      rssEventState.disconnect()
    }
  },
}))

function syntheticRSSItems(feedCount: number, articleCount: number): RSSItems {
  return Object.fromEntries(Array.from({ length: feedCount }, (_, feedIndex) => [
    `Feed ${feedIndex}`,
    {
      uid: `feed-${feedIndex}`,
      url: `https://example.invalid/feed/${feedIndex}`,
      hasError: false,
      isLoading: false,
      articles: Array.from({ length: articleCount }, (_, articleIndex) => ({
        id: `feed-${feedIndex}-article-${articleIndex}`,
        date: "2026-08-25T12:00:00Z",
        title: `Synthetic article ${articleIndex}`,
        description: "Synthetic RSS article content used to exercise a realistically sized payload.",
        isRead: false,
      })),
    },
  ]))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  rssEventState.handlers = undefined
})

describe("useRSSFeeds", () => {
  it("stores a large SSE update without invalidating the same query", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    renderHook(() => useRSSFeeds(1), { wrapper })
    await waitFor(() => {
      expect(mockApi.getRSSItems).toHaveBeenCalledExactlyOnceWith(1, true)
    })

    const items = syntheticRSSItems(200, 50)
    act(() => {
      rssEventState.handlers?.onFeedsUpdate?.({ instanceId: 1, items, timestamp: 0 } as FeedsUpdatePayload)
    })

    expect(Object.keys(queryClient.getQueryData<RSSItems>(rssKeys.feeds(1)) ?? {})).toHaveLength(200)
    expect(invalidateSpy).not.toHaveBeenCalled()
  })
})

function deferred() {
  let reject: (error: Error) => void = () => {}
  let resolve: () => void = () => {}
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { queryClient, wrapper }
}

const isRead = (items: RSSItems | undefined, feed: string, id: string) => {
  const node = items?.[feed]
  return node && isRSSFeed(node) ? node.articles?.find((article) => article.id === id)?.isRead : undefined
}

describe("useMarkRSSAsRead", () => {
  it("keeps a pending mark when a stream frame lands, and restores the old state when the request fails", async () => {
    const { queryClient, wrapper } = setup()
    const items = syntheticRSSItems(1, 2)
    queryClient.setQueryData(rssKeys.feeds(1), items)
    const request = deferred()
    mockApi.markRSSAsRead.mockReturnValue(request.promise)
    mockApi.getRSSItems.mockResolvedValue(items)

    const { result } = renderHook(() => ({ feeds: useRSSFeeds(1), mark: useMarkRSSAsRead(1) }), { wrapper })
    act(() => {
      result.current.mark.mutate({ itemPath: "Feed 0", articleId: "feed-0-article-1" })
    })
    await waitFor(() => expect(isRead(queryClient.getQueryData(rssKeys.feeds(1)), "Feed 0", "feed-0-article-1")).toBe(true))

    act(() => {
      rssEventState.handlers?.onFeedsUpdate?.({ instanceId: 1, items: syntheticRSSItems(1, 2), timestamp: 1 })
    })
    expect(isRead(queryClient.getQueryData(rssKeys.feeds(1)), "Feed 0", "feed-0-article-1")).toBe(true)
    expect(isRead(queryClient.getQueryData(rssKeys.feeds(1)), "Feed 0", "feed-0-article-0")).toBe(false)

    mockApi.getRSSItems.mockReturnValue(new Promise(() => {}))
    await act(async () => {
      request.reject(new Error("refused"))
      await request.promise.catch(() => {})
    })
    await waitFor(() => expect(result.current.mark.isError).toBe(true))
    expect(isRead(queryClient.getQueryData(rssKeys.feeds(1)), "Feed 0", "feed-0-article-1")).toBe(false)
  })
})

describe("RSS edits", () => {
  const rule: RSSAutoDownloadRule = {
    enabled: true, priority: 0, useRegex: false, mustContain: "show", mustNotContain: "", affectedFeeds: [], ignoreDays: 0, smartFilter: false,
  }

  it("shows a switched rule before the request ends, and switches it back when the request fails", async () => {
    const { queryClient, wrapper } = setup()
    queryClient.setQueryData<RSSRules>(rssKeys.rules(1), { Show: rule })
    const request = deferred()
    mockApi.setRSSRule.mockReturnValue(request.promise)

    const { result } = renderHook(() => useSetRSSRule(1), { wrapper })
    act(() => {
      result.current.mutate({ name: "Show", rule: { ...rule, enabled: false } })
    })
    await waitFor(() => expect(queryClient.getQueryData<RSSRules>(rssKeys.rules(1))?.Show.enabled).toBe(false))

    await act(async () => {
      request.reject(new Error("refused"))
      await request.promise.catch(() => {})
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(queryClient.getQueryData<RSSRules>(rssKeys.rules(1))?.Show.enabled).toBe(true)
  })

  it("removes a feed before the request ends, and brings it back when the request fails", async () => {
    const { queryClient, wrapper } = setup()
    queryClient.setQueryData(rssKeys.feeds(1), syntheticRSSItems(2, 1))
    const request = deferred()
    mockApi.removeRSSItem.mockReturnValue(request.promise)

    const { result } = renderHook(() => useRemoveRSSItem(1), { wrapper })
    act(() => {
      result.current.mutate({ path: "Feed 1" })
    })
    await waitFor(() => expect(Object.keys(queryClient.getQueryData<RSSItems>(rssKeys.feeds(1)) ?? {})).toEqual(["Feed 0"]))

    await act(async () => {
      request.reject(new Error("refused"))
      await request.promise.catch(() => {})
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(Object.keys(queryClient.getQueryData<RSSItems>(rssKeys.feeds(1)) ?? {})).toEqual(["Feed 0", "Feed 1"])
  })

  it("keeps the articles of a stream frame that lands while a refresh waits, when the refresh fails", async () => {
    const { queryClient, wrapper } = setup()
    queryClient.setQueryData(rssKeys.feeds(1), syntheticRSSItems(1, 1))
    const request = deferred()
    mockApi.refreshRSSItem.mockReturnValue(request.promise)
    mockApi.getRSSItems.mockResolvedValue(syntheticRSSItems(1, 2))

    const { result } = renderHook(() => ({ feeds: useRSSFeeds(1), refresh: useRefreshRSSFeed(1) }), { wrapper })
    act(() => {
      result.current.refresh.mutate({ itemPath: "Feed 0" })
    })
    await waitFor(() => expect(queryClient.getQueryData<RSSItems>(rssKeys.feeds(1))?.["Feed 0"]).toMatchObject({ isLoading: true }))
    act(() => {
      rssEventState.handlers?.onFeedsUpdate?.({ instanceId: 1, items: syntheticRSSItems(1, 2), timestamp: 1 })
    })

    await act(async () => {
      request.reject(new Error("refused"))
      await request.promise.catch(() => {})
    })
    await waitFor(() => expect(result.current.refresh.isError).toBe(true))
    await waitFor(() => expect(isRead(queryClient.getQueryData(rssKeys.feeds(1)), "Feed 0", "feed-0-article-1")).toBe(false))
    expect(queryClient.getQueryData<RSSItems>(rssKeys.feeds(1))?.["Feed 0"]).toMatchObject({ isLoading: false })
  })
})

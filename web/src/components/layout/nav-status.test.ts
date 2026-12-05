/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import i18n from "@/i18n"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { createElement, type ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useCrossSeedInstanceState", () => ({ useCrossSeedInstanceState: vi.fn() }))
vi.mock("@/hooks/useTransferQueue", () => ({ useTransferQueue: vi.fn() }))

import { instancesKey } from "@/hooks/useInstances"
import { rssFeedsQuery } from "@/hooks/useRSS"
import { api } from "@/lib/api"

import { groupStatus, navStatuses, useFailingFeeds, type NavStatus } from "./nav-status"

const t = i18n.getFixedT(null, "common")

describe("navStatuses", () => {
  it("counts the transfers that run or wait", () => {
    expect(navStatuses({ transferQueue: 3, crossSeed: {}, t }).transfers).toEqual({ kind: "count", count: 3, label: "3 items running or waiting" })
  })

  it("marks Cross-seed running, and names a search scan before an RSS run", () => {
    expect(navStatuses({ transferQueue: 0, crossSeed: { 1: { rssEnabled: true, rssRunning: true } }, t })["cross-seed"]).toEqual({ kind: "running", label: "Cross-seed RSS running" })
    expect(navStatuses({ transferQueue: 0, crossSeed: { 1: { rssRunning: true }, 2: { searchRunning: true } }, t })["cross-seed"]).toEqual({ kind: "running", label: "Scan running" })
  })

  it("marks Search when an enabled indexer failed its last test, counts only enabled ones, and leaves it unmarked while every enabled indexer works", () => {
    const indexers = [
      { enabled: true, last_test_status: "error" },
      { enabled: true, last_test_status: "error" },
      { enabled: false, last_test_status: "error" },
      { enabled: true, last_test_status: "ok" },
    ]
    expect(navStatuses({ transferQueue: 0, crossSeed: {}, indexers, t }).search).toEqual({ kind: "problem", label: "2 indexers failed their last test" })

    const working = [{ enabled: true, last_test_status: "ok" }, { enabled: false, last_test_status: "error" }, { enabled: true, last_test_status: "" }]
    expect(navStatuses({ transferQueue: 0, crossSeed: {}, indexers: working, t }).search).toBeUndefined()
  })

  it("shows nothing while nothing runs or waits, and leaves Cross-seed unmarked while RSS is only enabled", () => {
    expect(navStatuses({ transferQueue: 0, crossSeed: { 1: { rssEnabled: true } }, t })).toEqual({})
  })

  it("marks Backups and Automations with the failures that the server counts", () => {
    const statuses = navStatuses({ transferQueue: 0, crossSeed: {}, failures: { backups: { failed: 2 }, automations: { failed: 7 } }, t })
    expect(statuses.backups).toEqual({ kind: "problem", label: "2 instances with a failed backup" })
    expect(statuses.automations).toEqual({ kind: "problem", label: "7 failed actions in the last 24 hours" })
  })

  it("leaves Backups and Automations unmarked when nothing failed", () => {
    const statuses = navStatuses({ transferQueue: 0, crossSeed: {}, failures: { backups: { failed: 0 }, automations: { failed: 0 } }, t })
    expect(statuses.backups).toBeUndefined()
    expect(statuses.automations).toBeUndefined()
  })

  it("marks RSS when a feed failed to update", () => {
    expect(navStatuses({ transferQueue: 0, crossSeed: {}, failingFeeds: 1, t }).rss).toEqual({ kind: "problem", label: "1 feed failed to update" })
  })
})

describe("groupStatus", () => {
  const running: NavStatus = { kind: "running", label: "Scan running" }
  const queued: NavStatus = { kind: "count", count: 2, label: "2 items running or waiting" }
  const failed: NavStatus = { kind: "problem", label: "1 instance with a failed backup" }

  it("shows a failure behind a page that runs or counts before it", () => {
    expect(groupStatus([undefined, running, queued, failed])).toBe(failed)
  })

  it("shows the first page that runs or counts while nothing failed", () => {
    expect(groupStatus([undefined, running, queued])).toBe(running)
    expect(groupStatus([undefined, undefined])).toBeUndefined()
  })
})

const feed = (hasError: boolean) => ({ uid: "u", url: "http://feed.invalid/rss", hasError, isLoading: false })

describe("useFailingFeeds", () => {
  it("counts failing feeds in every cached feed list, folders included, without a request", () => {
    const queryClient = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children)
    const { result } = renderHook(() => useFailingFeeds(), { wrapper })
    expect(result.current).toBe(0)

    act(() => {
      queryClient.setQueryData(["rss", "feeds", 1], { Shows: { Daily: feed(true), Weekly: feed(false) } })
      queryClient.setQueryData(["rss", "feeds", 2], { Movies: feed(true) })
    })
    expect(result.current).toBe(2)

    act(() => queryClient.setQueryData(["rss", "feeds", 1], { Shows: { Daily: feed(false), Weekly: feed(false) } }))
    expect(result.current).toBe(1)
    expect(queryClient.isFetching()).toBe(0)
  })

  it("keeps the failing feeds of a list that the RSS page loaded after the page closes", async () => {
    vi.useFakeTimers()
    vi.spyOn(api, "getRSSItems").mockResolvedValue({ Movies: feed(true) })
    const queryClient = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children)
    const { result } = renderHook(() => useFailingFeeds(), { wrapper })

    await act(() => queryClient.prefetchQuery(rssFeedsQuery(1)))
    expect(result.current).toBe(1)

    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000))
    expect(result.current).toBe(1)
  })

  it("stops counting the failing feeds of an instance that is deleted", () => {
    const queryClient = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children)
    queryClient.setQueryData(instancesKey, [{ id: 1 }, { id: 2 }])
    queryClient.setQueryData(["rss", "feeds", 1], { Shows: { Daily: feed(true) } })
    queryClient.setQueryData(["rss", "feeds", 2], { Movies: feed(true) })
    const { result } = renderHook(() => useFailingFeeds(), { wrapper })
    expect(result.current).toBe(2)

    act(() => queryClient.setQueryData(instancesKey, [{ id: 2 }]))
    expect(result.current).toBe(1)
  })
})

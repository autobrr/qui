/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { ArticlesPanel } from "@/components/rss/ArticlesPanel"
import { FeedTree } from "@/components/rss/FeedTree"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { RSSPage } from "@/pages/RSSPage"
import type { RSSArticle } from "@/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  markAsRead: vi.fn(),
  instances: { current: new Array<{ id: number; name: string; connected: boolean }>() },
  feeds: { data: undefined, isLoading: false, isError: false, error: null, refetch: () => {}, sseStatus: "disabled", sseReconnectAttempt: 0, reconnect: () => {} },
  rules: { data: undefined, isLoading: false, isError: false, error: null, refetch: () => {} },
  feedsOf: vi.fn(),
  virtualizer: {
    getTotalSize: () => 156,
    getVirtualItems: () => [
      { index: 0, key: "article-0", start: 0, size: 52, end: 52, lane: 0 },
      { index: 1, key: "article-1", start: 52, size: 52, end: 104, lane: 0 },
      { index: 2, key: "article-2", start: 104, size: 52, end: 156, lane: 0 },
    ],
    measureElement: vi.fn(),
  },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } }),
}))

vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatDate: () => "date" }),
}))

vi.mock("@/hooks/useRSS", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useRSS")>(),
  useMarkRSSAsRead: () => ({ mutate: mocks.markAsRead }),
  useRSSFeeds: (instanceId: number) => {
    mocks.feedsOf(instanceId)
    return mocks.feeds
  },
  useRSSRules: () => mocks.rules,
}))

vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => ({ instances: mocks.instances.current, isLoading: false }),
}))

vi.mock("@/hooks/useInstancePreferences", () => ({
  useInstancePreferences: () => ({ preferences: undefined, updatePreferences: vi.fn(), isUpdating: false }),
}))

vi.mock("@/hooks/useInstanceMetadata", () => ({
  useInstanceMetadata: () => ({ data: undefined }),
}))

vi.mock("@/components/instances/InstanceSettingsButton", () => ({
  InstanceSettingsButton: () => null,
}))

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => mocks.virtualizer,
}))

afterEach(cleanup)

describe("ArticlesPanel", () => {
  it("mounts only virtual rows for a synthetic 1,000-article feed", () => {
    const articles: RSSArticle[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `article-${index}`,
      date: new Date(2026, 0, 1, 0, 0, 1000 - index).toISOString(),
      title: `Article ${index}`,
      description: `Synthetic description ${index}`,
      isRead: false,
    }))

    render(
      <TooltipProvider>
        <ArticlesPanel
          instanceId={1}
          feed={{ uid: "feed", url: "https://example.invalid/feed", hasError: false, isLoading: false, articles }}
          feedPath="Synthetic Feed"
          onDownload={() => {}}
        />
      </TooltipProvider>
    )

    expect(document.querySelectorAll("[data-index]")).toHaveLength(3)
    expect(screen.queryByText("Article 0")).not.toBeNull()
    expect(screen.queryByText("Article 999")).toBeNull()
  })
})

describe("FeedTree", () => {
  afterEach(() => vi.restoreAllMocks())

  it("shows the full name of a feed when it is cut off and the feed has no other title", () => {
    delete (window as Window & { ontouchstart?: unknown }).ontouchstart
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50)
    const feed = { uid: "1", url: "https://feeds.example.invalid/rss", hasError: false, isLoading: false }
    render(
      <TooltipProvider>
        <FeedTree items={{ "A very long feed name": feed }} path="" onSelect={vi.fn()} onRemove={vi.fn()} onRefresh={vi.fn()} onRename={vi.fn()} onEditURL={vi.fn()} supportsEditURL={false} />
      </TooltipProvider>
    )

    fireEvent.focus(screen.getByText("A very long feed name"))

    expect(screen.getByRole("tooltip").textContent).toContain("A very long feed name")
    vi.unstubAllGlobals()
  })
})

describe("RSSPage", () => {
  it("keeps the instance that it showed when that instance disconnects and nothing is saved", () => {
    _resetClientSettingsForTests()
    seedAndMarkReady({})
    const instance = (id: number, connected: boolean) => ({ id, name: `box-${id}`, connected })
    mocks.instances.current = [instance(1, true), instance(2, true)]
    const client = new QueryClient()
    const page = () => (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <RSSPage activeTab="feeds" onTabChange={vi.fn()} onFeedSelect={vi.fn()} onRuleSelect={vi.fn()} />
        </TooltipProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(page())
    expect(mocks.feedsOf).toHaveBeenLastCalledWith(1)

    mocks.instances.current = [instance(1, false), instance(2, true)]
    rerender(page())

    expect(mocks.feedsOf).toHaveBeenLastCalledWith(1)
  })
})

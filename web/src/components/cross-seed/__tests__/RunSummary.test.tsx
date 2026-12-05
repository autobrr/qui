/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  rssRuns: [] as unknown[],
  searchRuns: [] as unknown[],
}))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatDate: (date: Date) => date.toISOString() }),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  APIError: (await importOriginal<typeof import("@/lib/api")>()).APIError,
  api: {
    getCrossSeedStatus: () => Promise.resolve({ running: false, lastRun: null }),
    listCrossSeedRuns: () => Promise.resolve({
      runs: mocks.rssRuns, filterCounts: { all: mocks.rssRuns.length, added: 0, failed: 0 },
      summary: { lastRun: null, added7Days: 0, failed7Days: 0 }, hasOlder: false,
    }),
    getCrossSeedSearchSettings: () => Promise.resolve({
      instanceId: 1, categories: [], tags: [], excludeCategories: [], excludeTags: [], indexerIds: [], gazelleSites: [],
      intervalSeconds: 60, cooldownMinutes: 720, maxAddedAgeDays: 0, skipIndividualEpisodes: false,
      scheduleEnabled: false, scheduleIntervalHours: 24, scheduleMaxSearches: 400, scheduleMaxAgeDays: 14,
    }),
    getCrossSeedSearchStatus: () => Promise.resolve({ running: false }),
    listCrossSeedSearchRuns: () => Promise.resolve(mocks.searchRuns),
    getCrossSeedGazelleSites: () => Promise.resolve([]),
    getInstances: () => Promise.resolve([{ id: 1, name: "main", isActive: true }]),
    listTorznabIndexers: () => Promise.resolve([]),
    getCategories: () => Promise.resolve({}),
    getTags: () => Promise.resolve([]),
  },
}))

import "@/i18n"
import type { CrossSeedAutomationSettings } from "@/types"
import { LibraryTab } from "../LibraryTab"
import { RssTab } from "../RssTab"

const settings = {
  enabled: true,
  runIntervalMinutes: 120,
  targetInstanceIds: [1],
  targetIndexerIds: [],
  rssSourceCategories: [],
  rssSourceTags: [],
  rssSourceExcludeCategories: [],
  rssSourceExcludeTags: [],
  rssAutomationTags: [],
  skipAutoResumeRss: false,
  webhookTags: [],
  gazelleEnabled: false,
  orpheusApiKey: "",
  redactedApiKey: "",
  seededSearchTags: [],
  skipAutoResumeSeededSearch: false,
  seasonPackAutomationEnabled: false,
} as unknown as CrossSeedAutomationSettings

function rssRun(id: number, failed: number) {
  return {
    id, triggeredBy: "scheduler", mode: "auto", status: "success", startedAt: "2026-01-01T00:00:00Z", totalFeedItems: 1,
    candidatesFound: 1, crossSeedsAdded: 1, candidatesFailed: failed, candidatesSkipped: 0, createdAt: "2026-01-01T00:00:00Z",
    dryRun: false, resultsKept: true, counts: { added: 1, exists: 0, skipped: 0, stranded: 0, failed },
  }
}

function searchRun(id: number, failed: number) {
  return {
    id, instanceId: 1, kind: "manual", status: "success", startedAt: "2026-01-01T00:00:00Z", totalTorrents: 1, processed: 1,
    torrentsWithCrossSeeds: 1, crossSeedsAdded: 1, torrentsFailed: failed, torrentsSkipped: 0, filters: { categories: [], tags: [] },
    indexerIds: [], createdAt: "2026-01-01T00:00:00Z", results: [],
  }
}

function renderTab(tab: "rss" | "library") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        {tab === "rss" ? <RssTab settings={settings} /> : <LibraryTab settings={settings} />}
      </TooltipProvider>
    </QueryClientProvider>
  )
}

describe("Recent runs summary", () => {
  it.each([
    { tab: "rss" as const, failed: [0], shown: "1 run • +1" },
    { tab: "rss" as const, failed: [0, 1], shown: "2 runs • +2 • 1 failed" },
    { tab: "library" as const, failed: [1], shown: "1 run • +1 cross-seeds • 1 failed" },
    { tab: "library" as const, failed: [0, 0], shown: "2 runs • +2 cross-seeds" },
  ])("reads $shown on the $tab tab", async ({ tab, failed, shown }) => {
    mocks.rssRuns = failed.map((count, index) => rssRun(index + 1, count))
    mocks.searchRuns = failed.map((count, index) => searchRun(index + 1, count))
    renderTab(tab)

    expect((await screen.findByText(/^\d+ runs? •/)).textContent).toBe(shown)
  })
})

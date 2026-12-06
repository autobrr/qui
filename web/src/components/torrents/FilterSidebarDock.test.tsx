/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { SyncStreamProvider } from "@/contexts/SyncStreamContext"
import "@/i18n"
import {
  _resetClientSettingsForTests,
  createDisplayProfile,
  FILTER_SIDEBAR_COLLAPSED_KEY,
  FILTER_SIDEBAR_RAIL_KEY,
  FILTER_SIDEBAR_WIDTH_KEY,
  pickDisplayProfile,
  seedAndMarkReady,
  writeClientSetting
} from "@/lib/client-settings"
import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import { _resetFilterSidebarFlyoutForTests, requestHiddenFilterFlyoutToggle } from "@/lib/filter-sidebar"
import { server } from "@/test/msw/server"
import { makeFilters } from "@/test/mockFilters"
import { FilterSidebarDock } from "./FilterSidebarDock"
import { selectVisibleCategories, type CategoryEntry } from "./filter-sidebar/useAdaptiveFilterData"

const baseCategories = {
  media: { name: "media", savePath: "" },
  "media/movies": { name: "media/movies", savePath: "" },
  "media/tv": { name: "media/tv", savePath: "" },
}

const baseCounts: Record<string, number> = {
  "status:downloading": 2,
  "status:uploading": 12,
  "status:completed": 15,
  "status:stalled": 1,
  "status:errored": 1,
  "category:": 3,
  "category:media": 10,
  "category:media/movies": 6,
  "category:media/tv": 4,
  "tag:": 4,
  "tag:4k": 5,
  "tracker:": 1,
  "tracker:alpha.example.invalid": 7,
  "tracker:alpha-alt.example.invalid": 5,
}

function renderDock(overrides: Partial<ComponentProps<typeof FilterSidebarDock>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onFilterChange = overrides.onFilterChange ?? vi.fn()
  const renderSidebar = overrides.renderSidebar ?? vi.fn((options) => (
    <div data-testid="full-sidebar" data-forced={options?.forcedSection ?? ""}>
      <div>{options?.headerActions}</div>
      <input type="search" aria-label="Section search" />
    </div>
  ))

  const result = render(
    <QueryClientProvider client={client}>
      <SyncStreamProvider>
        <TooltipProvider>
          <div className="flex h-[800px] w-[1440px]">
            <FilterSidebarDock
              instanceId={1}
              viewMode="normal"
              filters={makeFilters()}
              onFilterChange={onFilterChange}
              torrentCounts={baseCounts}
              categories={baseCategories}
              tags={["4k"]}
              useSubcategories
              renderSidebar={renderSidebar}
              {...overrides}
            />
          </div>
        </TooltipProvider>
      </SyncStreamProvider>
    </QueryClientProvider>
  )

  return { ...result, onFilterChange, renderSidebar }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  _resetFilterSidebarFlyoutForTests()
  seedAndMarkReady({})
  server.use(
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTrackerHealth: true, supportsSubcategories: true })),
    http.get("*/api/instances/:id/preferences", () => HttpResponse.json({ use_subcategories: true })),
    http.get("*/api/tracker-customizations", () => HttpResponse.json([
      { id: 1, displayName: "Alpha Group", domains: ["alpha.example.invalid", "alpha-alt.example.invalid"] },
    ])),
    http.get("*/api/tracker-icons", () => HttpResponse.json({})),
    http.get("*/api/filter-views", () => HttpResponse.json([]))
  )
})

afterEach(() => {
  cleanup()
  _resetFilterSidebarFlyoutForTests()
})

describe("selectVisibleCategories", () => {
  it("promotes active root trees while preserving parent-child hierarchy", () => {
    const entries: CategoryEntry[] = [
      { name: "alpha", displayName: "alpha", depth: 0, count: 2, sizeLabel: null, state: "neutral", isEmptyBucket: false },
      { name: "alpha/sub", displayName: "sub", depth: 1, count: 1, sizeLabel: null, state: "neutral", isEmptyBucket: false },
      { name: "beta", displayName: "beta", depth: 0, count: 2, sizeLabel: null, state: "neutral", isEmptyBucket: false },
      { name: "gamma", displayName: "gamma", depth: 0, count: 3, sizeLabel: null, state: "neutral", isEmptyBucket: false },
      { name: "gamma/hd", displayName: "hd", depth: 1, count: 3, sizeLabel: null, state: "include", isEmptyBucket: false },
    ]

    const visible = selectVisibleCategories(entries, true, 3)
    expect(visible.map((entry) => entry.name)).toEqual(["gamma", "gamma/hd", "alpha"])
  })
})

describe("FilterSidebarDock", () => {
  it("starts in Full mode by default and switches to Compact and Rail per Display Profile", () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    const laptopId = createDisplayProfile("Laptop")
    writeClientSetting(FILTER_SIDEBAR_RAIL_KEY, true)
    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)

    renderDock()
    expect(screen.getByRole("button", { name: "Search and browse Status" })).not.toBeNull()

    act(() => {
      pickDisplayProfile(laptopId)
    })

    expect(screen.getByRole("button", { name: "Expand filters" })).not.toBeNull()
  })

  it("supports include, Ctrl+click exclude, Uncategorized, and subcategory expansion in Compact mode", async () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    const onFilterChange = vi.fn()
    renderDock({ onFilterChange })

    fireEvent.click(screen.getByRole("button", { name: "Downloading (2)" }), { ctrlKey: true })
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      status: [],
      excludeStatus: ["downloading"],
    }))

    fireEvent.click(screen.getByRole("button", { name: "Uncategorized (3)" }))
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      categories: [""],
    }))

    await screen.findByRole("button", { name: "movies (6)" })
    fireEvent.click(screen.getByRole("button", { name: "media (10)" }))
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      categories: ["media"],
      expandedCategories: ["media", "media/movies", "media/tv"],
    }))
  })

  it("shares collapsed section state via qui-accordion and locks rows when data is stale", () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    const { rerender } = renderDock()

    const tagsHeader = screen.getByRole("button", { name: "Tags" })
    expect(tagsHeader.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(tagsHeader)
    expect(tagsHeader.getAttribute("aria-expanded")).toBe("false")
    expect(JSON.parse(localStorage.getItem("qui-accordion") ?? "[]")).not.toContain("tags")

    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SyncStreamProvider>
          <TooltipProvider>
            <div className="flex h-[800px] w-[1440px]">
              <FilterSidebarDock
                instanceId={1}
                viewMode="normal"
                filters={makeFilters()}
                onFilterChange={vi.fn()}
                torrentCounts={baseCounts}
                categories={baseCategories}
                tags={["4k"]}
                isStaleData
                renderSidebar={() => <div data-testid="full-sidebar" />}
              />
            </div>
          </TooltipProvider>
        </SyncStreamProvider>
      </QueryClientProvider>
    )

    expect(screen.getByRole("button", { name: "Downloading (2)" }).closest("[inert]")).not.toBeNull()
  })

  it("promotes active statuses on the Live Rail and opens a focused section flyout without mutating qui-accordion", () => {
    writeClientSetting(FILTER_SIDEBAR_RAIL_KEY, true)
    localStorage.setItem("qui-accordion", JSON.stringify(["status"]))

    renderDock({
      filters: makeFilters({ status: ["completed"] }),
    })

    expect(screen.getByRole("button", { name: "Completed (15, included)" })).not.toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Categories" }))
    const dialog = screen.getByRole("dialog", { name: "Categories" })
    expect(dialog).not.toBeNull()
    expect(screen.getByTestId("full-sidebar").getAttribute("data-forced")).toBe("categories")
    expect(JSON.parse(localStorage.getItem("qui-accordion") ?? "[]")).toEqual(["status"])

    fireEvent.keyDown(window, { key: "Escape" })
    expect(screen.queryByRole("dialog", { name: "Categories" })).toBeNull()
  })

  it("groups customized tracker domains and toggles all domains in the group together", async () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    const onFilterChange = vi.fn()
    renderDock({ onFilterChange })

    const groupButton = await screen.findByRole("button", { name: "Alpha Group (7)" })
    fireEvent.click(groupButton)

    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      trackers: ["alpha.example.invalid", "alpha-alt.example.invalid"],
    }))
  })

  it("opens the floating flyout when hidden and pins back to docked", () => {
    writeClientSetting(FILTER_SIDEBAR_COLLAPSED_KEY, true)
    renderDock()

    act(() => {
      expect(requestHiddenFilterFlyoutToggle(null)).toBe(true)
    })

    expect(screen.getByRole("dialog", { name: "Filters" })).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Keep filters open" }))

    expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull()
    expect(localStorage.getItem(FILTER_SIDEBAR_COLLAPSED_KEY)).toBe("false")
  })

  it("supports keyboard stepping on the resize handle into rail and back", () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "168", String)
    renderDock()

    const handle = screen.getByRole("separator", { name: "Resize filter sidebar" })
    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    expect(screen.getByRole("button", { name: "Expand filters" })).not.toBeNull()

    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize filter sidebar" }), { key: "ArrowRight" })
    expect(screen.getByRole("button", { name: "Search and browse Status" })).not.toBeNull()

    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize filter sidebar" }), { key: "Enter" })
    expect(screen.getByTestId("full-sidebar")).not.toBeNull()
  })
})

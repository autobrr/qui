/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { SyncStreamProvider } from "@/contexts/SyncStreamContext"
import "@/i18n"
import {
  _resetClientSettingsForTests,
  applyServerSettings,
  createDisplayProfile,
  FILTER_SIDEBAR_COLLAPSED_KEY,
  FILTER_SIDEBAR_RAIL_KEY,
  FILTER_SIDEBAR_WIDTH_KEY,
  pickDisplayProfile,
  readRaw,
  seedAndMarkReady,
  writeClientSetting
} from "@/lib/client-settings"
import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import { _resetFilterSidebarFlyoutForTests, requestHiddenFilterFlyoutToggle } from "@/lib/filter-sidebar"
import { server } from "@/test/msw/server"
import { makeFilters } from "@/test/mockFilters"
import { FilterSidebarDock } from "./FilterSidebarDock"
import { COMPACT_VIRTUAL_THRESHOLD } from "./filter-sidebar/FilterCompactSections"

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
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "Instance 1", isActive: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({
      supportsTrackerHealth: true,
      supportsSubcategories: true,
      supportsTrackerEditing: true,
      webAPIVersion: "2.11.4",
    })),
    http.get("*/api/instances/:id/preferences", () => HttpResponse.json([{ key: "use_subcategories", value: true }])),
    http.get("*/api/tracker-customizations", () => HttpResponse.json([
      { id: 1, displayName: "Alpha Group", domains: ["alpha.example.invalid", "alpha-alt.example.invalid"] },
    ])),
    http.get("*/api/tracker-icons", () => HttpResponse.json({})),
    http.get("*/api/filter-views", () => HttpResponse.json([])),
    http.put("*/api/client-settings", () => HttpResponse.json({}))
  )
})

afterEach(() => {
  cleanup()
  _resetFilterSidebarFlyoutForTests()
})

describe("FilterSidebarDock", () => {
  it("shows all non-empty statuses in Full order and renders long Compact lists without a 10-row cap, virtualizing over 250", () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    const manyTags = Array.from({ length: 14 }, (_, index) => `tag-${String(index + 1).padStart(2, "0")}`)
    const counts: Record<string, number> = { ...baseCounts }
    for (const tag of manyTags) counts[`tag:${tag}`] = 1

    const { unmount } = renderDock({ tags: manyTags, torrentCounts: counts })

    const statusSection = screen.getByRole("button", { name: "Status" }).closest("section")
    const statusLabels = Array.from(statusSection?.querySelectorAll("button[data-filter-state]") ?? [])
      .map((button) => button.getAttribute("aria-label"))
    expect(statusLabels).toEqual([
      "Downloading (2)",
      "Seeding (12)",
      "Completed (15)",
      "Stalled (1)",
      "Error (1)",
    ])
    expect(screen.getByRole("button", { name: "Downloading (2)" }).querySelector("svg")?.getAttribute("class")).not.toContain("text-info")
    expect(screen.getByRole("button", { name: "Stalled (1)" }).querySelector("svg")?.getAttribute("class")).not.toContain("text-warning")
    expect(screen.getByRole("button", { name: "Error (1)" }).querySelector("svg")?.getAttribute("class")).toContain("text-destructive")
    expect(screen.getByRole("button", { name: "tag-14 (1)" })).not.toBeNull()

    unmount()
    const hugeTags = Array.from({ length: COMPACT_VIRTUAL_THRESHOLD + 5 }, (_, index) => `big-${String(index).padStart(3, "0")}`)
    const hugeCounts: Record<string, number> = { ...baseCounts }
    for (const tag of hugeTags) hugeCounts[`tag:${tag}`] = 1
    renderDock({ tags: hugeTags, torrentCounts: hugeCounts })

    const tagsSection = screen.getByRole("button", { name: "Tags" }).closest("section")
    expect(tagsSection?.querySelector(".max-h-96.overflow-auto")).not.toBeNull()
    expect(tagsSection?.querySelectorAll("button[data-filter-state]").length).toBeLessThan(hugeTags.length)
  })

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

  it("treats a partially selected customized tracker group as active, shows clear-all, and clears it on click", async () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    const onFilterChange = vi.fn()
    renderDock({
      filters: makeFilters({ trackers: ["alpha.example.invalid"] }),
      onFilterChange,
    })

    const includedGroup = await screen.findByRole("button", { name: "Alpha Group (7, included)" })
    expect(screen.getByRole("button", { name: "Clear 1 active filter" })).not.toBeNull()

    fireEvent.click(includedGroup)
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      trackers: [],
      excludeTrackers: [],
    }))

    cleanup()
    onFilterChange.mockClear()

    renderDock({
      filters: makeFilters({ excludeTrackers: ["alpha-alt.example.invalid"] }),
      onFilterChange,
    })

    const excludedGroup = await screen.findByRole("button", { name: "Alpha Group (7, excluded)" })
    expect(screen.getByRole("button", { name: "Clear 1 active filter" })).not.toBeNull()

    fireEvent.click(excludedGroup)
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      trackers: [],
      excludeTrackers: [],
    }))
  })

  it("ignores pointer, keyboard, and double-click resize input until client settings settle", () => {
    localStorage.clear()
    _resetClientSettingsForTests()

    renderDock()

    const handle = screen.getByRole("separator", { name: "Resize filter sidebar" })
    handle.setPointerCapture = vi.fn()

    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    fireEvent.keyDown(handle, { key: "Home" })
    fireEvent.keyDown(handle, { key: "Enter" })
    expect(readRaw(FILTER_SIDEBAR_WIDTH_KEY)).toBeNull()
    expect(readRaw(FILTER_SIDEBAR_RAIL_KEY)).toBeNull()

    fireEvent.doubleClick(handle)
    expect(readRaw(FILTER_SIDEBAR_WIDTH_KEY)).toBeNull()

    fireEvent.pointerDown(handle, { button: 0, clientX: 320, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 200, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 })

    expect(readRaw(FILTER_SIDEBAR_WIDTH_KEY)).toBeNull()
    expect(readRaw(FILTER_SIDEBAR_RAIL_KEY)).toBeNull()
    expect(readRaw(FILTER_SIDEBAR_COLLAPSED_KEY)).toBeNull()

    act(() => {
      applyServerSettings({ [FILTER_SIDEBAR_WIDTH_KEY]: "196" })
      seedAndMarkReady({ [FILTER_SIDEBAR_WIDTH_KEY]: "196" })
    })

    expect(screen.getByRole("button", { name: "Search and browse Status" })).not.toBeNull()

    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize filter sidebar" }), { key: "ArrowRight" })
    expect(readRaw(FILTER_SIDEBAR_WIDTH_KEY)).toBe("212")
  })

  it("clears persisted category expansions in Compact mode when subcategories are disabled", async () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    server.use(
      http.get("*/api/instances/:id/preferences", () => HttpResponse.json([{ key: "use_subcategories", value: false }]))
    )
    const onFilterChange = vi.fn()
    renderDock({
      useSubcategories: false,
      filters: makeFilters({
        categories: ["media"],
        expandedCategories: ["media", "media/movies", "media/tv"],
        excludeCategories: ["media/tv"],
        expandedExcludeCategories: ["media/tv"],
      }),
      onFilterChange,
    })

    await waitFor(() => {
      expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
        categories: ["media"],
        excludeCategories: ["media/tv"],
        expandedCategories: undefined,
        expandedExcludeCategories: undefined,
      }))
    })
  })

  it("reconciles missing category expansions in Live Rail mode when subcategories are enabled", async () => {
    writeClientSetting(FILTER_SIDEBAR_RAIL_KEY, true)
    const onFilterChange = vi.fn()
    renderDock({
      filters: makeFilters({
        categories: ["media"],
        expandedCategories: ["media", "media/movies"],
      }),
      onFilterChange,
    })

    await waitFor(() => {
      expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
        categories: ["media"],
        expandedCategories: ["media", "media/movies", "media/tv"],
      }))
    })
  })

  it("cancels an in-progress resize drag when the active Display Profile changes", () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "200", String)
    const laptopId = createDisplayProfile("Laptop")
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "300", String)

    renderDock()

    const handle = screen.getByRole("separator", { name: "Resize filter sidebar" })
    handle.setPointerCapture = vi.fn()

    fireEvent.pointerDown(handle, { button: 0, clientX: 300, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 380, pointerId: 1 })

    act(() => {
      applyServerSettings({ [`qui-display-profile-deleted:${laptopId}`]: "1" })
    })

    fireEvent.pointerUp(handle, { clientX: 380, pointerId: 1 })
    expect(readRaw(FILTER_SIDEBAR_WIDTH_KEY)).toBe("200")
  })

  it("opens category, tag, and tracker context menus on right-click in Compact mode and respects readOnly", async () => {
    writeClientSetting(FILTER_SIDEBAR_WIDTH_KEY, "196", String)
    renderDock()

    const categoryButton = await screen.findByRole("button", { name: "media (10)" })
    fireEvent.contextMenu(categoryButton)
    expect(await screen.findByRole("menuitem", { name: "Create Subcategory…" })).not.toBeNull()
    expect(screen.getByRole("menuitem", { name: "Edit Category…" })).not.toBeNull()
    expect(screen.getByRole("menuitem", { name: "Delete Category…" })).not.toBeNull()
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit Category…" }))
    expect(await screen.findByRole("dialog")).not.toBeNull()

    cleanup()
    renderDock()
    const tagButton = await screen.findByRole("button", { name: "4k (5)" })
    fireEvent.contextMenu(tagButton)
    expect(await screen.findByRole("menuitem", { name: "Delete Tag…" })).not.toBeNull()
    expect(screen.getByRole("menuitem", { name: "Delete unused tags…" })).not.toBeNull()

    cleanup()
    renderDock()
    const trackerButton = await screen.findByRole("button", { name: "Alpha Group (7)" })
    fireEvent.contextMenu(trackerButton)
    expect(await screen.findByRole("menuitem", { name: "Edit tracker URL…" })).not.toBeNull()

    cleanup()
    renderDock({ readOnly: true })
    const readOnlyCategory = await screen.findByRole("button", { name: "media (10)" })
    fireEvent.contextMenu(readOnlyCategory)
    const editItem = await screen.findByRole("menuitem", { name: "Edit Category…" })
    expect(editItem.getAttribute("aria-disabled")).toBe("true")
  })
})

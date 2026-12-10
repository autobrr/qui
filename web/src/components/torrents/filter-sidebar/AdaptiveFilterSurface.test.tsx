/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useRef, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { Accordion } from "@/components/ui/accordion"
import { TooltipProvider } from "@/components/ui/tooltip"
import { SyncStreamProvider } from "@/contexts/SyncStreamContext"
import "@/i18n"
import {
  _resetClientSettingsForTests,
  applyServerSettings,
  readRaw,
  seedAndMarkReady
} from "@/lib/client-settings"
import { makeFilters } from "@/test/mockFilters"
import { server } from "@/test/msw/server"
import type { TorrentFilters } from "@/types"
import { FilterViewsSection } from "../FilterViewsSection"
import { AdaptiveFilterSurface } from "./AdaptiveFilterSurface"
import { FilterSidebarFlyout } from "./FilterSidebarFlyout"

const baseCounts: Record<string, number> = {
  "status:downloading": 2,
  "status:uploading": 12,
  "tag:4k": 5,
}

function renderAdaptiveSurface({
  variant = "compact",
  settingsSettled = true,
  counts = baseCounts,
  experimentalFeatures = [],
}: {
  variant?: "compact" | "rail"
  settingsSettled?: boolean
  counts?: Record<string, number>
  experimentalFeatures?: string[]
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["application-info"], { experimentalFeatures })
  const onFilterChange = vi.fn<(filters: TorrentFilters) => void>()
  const railRef = { current: null }
  const result = render(
    <QueryClientProvider client={client}>
      <SyncStreamProvider>
        <TooltipProvider>
          <AdaptiveFilterSurface
            variant={variant}
            instanceId={1}
            filters={makeFilters()}
            onFilterChange={onFilterChange}
            torrentCounts={counts}
            categories={{}}
            tags={["4k"]}
            isStaleData={false}
            headerActions={null}
            railRef={railRef}
            settingsSettled={settingsSettled}
            openSection={null}
            onExpand={vi.fn()}
            onHide={vi.fn()}
            onClearAll={vi.fn()}
            onClearSection={vi.fn()}
            onToggleSection={vi.fn()}
          />
        </TooltipProvider>
      </SyncStreamProvider>
    </QueryClientProvider>
  )
  return { ...result, onFilterChange }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "Instance 1", isActive: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTrackerHealth: true, supportsSubcategories: true })),
    http.get("*/api/instances/:id/preferences", () => HttpResponse.json([{ key: "use_subcategories", value: true }])),
    http.get("*/api/tracker-customizations", () => HttpResponse.json([])),
    http.get("*/api/tracker-icons", () => HttpResponse.json({})),
    http.get("*/api/filter-views", () => HttpResponse.json([])),
    http.put("*/api/client-settings", () => HttpResponse.json({}))
  )
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe("AdaptiveFilterSurface interactions", () => {
  it("suppresses the synthetic click after an uninterrupted long press, but does not swallow the next tap after a cancelled long press", () => {
    vi.useFakeTimers()
    const { onFilterChange } = renderAdaptiveSurface()

    const downloadingButton = screen.getByRole("button", { name: "Downloading (2)" })
    fireEvent.pointerDown(downloadingButton, { pointerType: "touch" })
    act(() => {
      vi.advanceTimersByTime(450)
    })
    expect(onFilterChange).toHaveBeenCalledTimes(1)
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({
      status: [],
      excludeStatus: ["downloading"],
    }))

    fireEvent.pointerUp(downloadingButton, { pointerType: "touch" })
    fireEvent.click(downloadingButton)
    expect(onFilterChange).toHaveBeenCalledTimes(1)

    onFilterChange.mockClear()
    fireEvent.pointerDown(downloadingButton, { pointerType: "touch" })
    act(() => {
      vi.advanceTimersByTime(450)
    })
    expect(onFilterChange).toHaveBeenCalledTimes(1)

    fireEvent.pointerCancel(downloadingButton, { pointerType: "touch" })
    onFilterChange.mockClear()

    fireEvent.pointerDown(downloadingButton, { pointerType: "touch" })
    fireEvent.pointerUp(downloadingButton, { pointerType: "touch" })
    fireEvent.click(downloadingButton)
    expect(onFilterChange).toHaveBeenCalledTimes(1)
  })

  it.each(["compact", "rail"] as const)("cancels a pending long-press timer when the %s surface unmounts", (variant) => {
    vi.useFakeTimers()
    const { onFilterChange, unmount } = renderAdaptiveSurface({ variant })

    const downloadingButton = screen.getByRole("button", { name: "Downloading (2)" })
    fireEvent.pointerDown(downloadingButton, { pointerType: "touch" })
    act(() => {
      vi.advanceTimersByTime(100)
    })
    unmount()

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onFilterChange).not.toHaveBeenCalled()
  })

  it("blocks Compact accordion toggles until client settings settle", () => {
    localStorage.clear()
    _resetClientSettingsForTests()

    const { rerender } = renderAdaptiveSurface({ settingsSettled: false })

    const tagsHeader = screen.getByRole("button", { name: "Tags" })
    expect(tagsHeader.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(tagsHeader)
    expect(readRaw("qui-accordion")).toBeNull()
    expect(tagsHeader.getAttribute("aria-expanded")).toBe("true")

    act(() => {
      applyServerSettings({ "qui-accordion": JSON.stringify(["status"]) })
      seedAndMarkReady({ "qui-accordion": JSON.stringify(["status"]) })
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    rerender(
      <QueryClientProvider client={client}>
        <SyncStreamProvider>
          <TooltipProvider>
            <AdaptiveFilterSurface
              variant="compact"
              instanceId={1}
              filters={makeFilters()}
              onFilterChange={vi.fn()}
              torrentCounts={baseCounts}
              categories={{}}
              tags={["4k"]}
              isStaleData={false}
              headerActions={null}
              railRef={{ current: null }}
              settingsSettled
              openSection={null}
              onExpand={vi.fn()}
              onHide={vi.fn()}
              onClearAll={vi.fn()}
              onClearSection={vi.fn()}
              onToggleSection={vi.fn()}
            />
          </TooltipProvider>
        </SyncStreamProvider>
      </QueryClientProvider>
    )

    expect(screen.getByRole("button", { name: "Tags" }).getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(screen.getByRole("button", { name: "Tags" }))
    expect(screen.getByRole("button", { name: "Tags" }).getAttribute("aria-expanded")).toBe("true")
    expect(JSON.parse(readRaw("qui-accordion") ?? "[]")).toContain("tags")
  })
})

describe("FilterSidebarFlyout nested dialogs", () => {
  it("keeps the flyout and nested AlertDialog open when clicking the dialog overlay", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const activeFilters = makeFilters({ status: ["downloading"] })

    function FlyoutHarness() {
      const [flyoutOpen, setFlyoutOpen] = useState(true)
      const railRef = useRef<HTMLDivElement | null>(null)
      const returnFocusTo = useRef<HTMLElement | null>(null)

      return (
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <FilterSidebarFlyout
              flyout={flyoutOpen ? { kind: "section", section: "views", instanceId: 1 } : { kind: "closed" }}
              railRef={railRef}
              returnFocusTo={returnFocusTo}
              fromHidden={false}
              settingsSettled
              left={56}
              width={320}
              filters={activeFilters}
              renderSidebar={() => (
                <Accordion type="multiple" value={["views"]}>
                  <FilterViewsSection
                    selectedFilters={activeFilters}
                    onApply={vi.fn()}
                    hasActiveFilters
                    triggerClassName=""
                    contentClassName=""
                    itemClassName=""
                  />
                </Accordion>
              )}
              onClose={() => setFlyoutOpen(false)}
              onClearSection={vi.fn()}
              onDockRail={vi.fn()}
              onPinFull={vi.fn()}
            />
            <div data-testid="outside-area" />
          </TooltipProvider>
        </QueryClientProvider>
      )
    }

    render(<FlyoutHarness />)

    fireEvent.click(screen.getByRole("button", { name: "Save current filters…" }))
    const input = screen.getByRole("textbox", { name: "Name" })
    fireEvent.change(input, { target: { value: "My Saved View" } })

    const overlay = document.querySelector("[data-slot=\"dialog-overlay\"]")
    expect(overlay).not.toBeNull()
    if (overlay) {
      fireEvent.pointerDown(overlay, { button: 0 })
    }

    expect(screen.getByRole("dialog", { name: "Views", hidden: true })).not.toBeNull()
    expect(screen.getByRole("dialog", { name: "Save view" })).not.toBeNull()
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "My Saved View")

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.getByRole("dialog", { name: "Views" })).not.toBeNull()

    fireEvent.pointerDown(screen.getByTestId("outside-area"), { button: 0 })
    expect(screen.queryByRole("dialog", { name: "Views" })).toBeNull()
  })
})

describe("AdaptiveFilterSurface Scheduled delete status", () => {
  const scheduledCounts = { ...baseCounts, "status:scheduled_delete": 3 }

  it.each(["compact", "rail"] as const)("shows the Scheduled delete entry with its count in the %s view", (variant) => {
    renderAdaptiveSurface({ variant, counts: scheduledCounts, experimentalFeatures: ["scheduledDelete"] })

    expect(screen.getByRole("button", { name: "Scheduled delete (3)" })).not.toBeNull()
  })

  it.each(["compact", "rail"] as const)("hides the Scheduled delete entry in the %s view when no torrent is scheduled", (variant) => {
    renderAdaptiveSurface({ variant, counts: { ...baseCounts, "status:scheduled_delete": 0 }, experimentalFeatures: ["scheduledDelete"] })

    expect(screen.getByRole("button", { name: "Downloading (2)" })).not.toBeNull()
    expect(screen.queryByRole("button", { name: /Scheduled delete/ })).toBeNull()
  })

  it.each(["compact", "rail"] as const)("renders no Scheduled delete entry in the %s view while the Experimental feature is off", (variant) => {
    renderAdaptiveSurface({ variant, counts: scheduledCounts })

    expect(screen.getByRole("button", { name: "Downloading (2)" })).not.toBeNull()
    expect(screen.queryByRole("button", { name: /Scheduled delete/ })).toBeNull()
  })
})

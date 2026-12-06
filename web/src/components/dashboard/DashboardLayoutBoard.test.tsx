/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "@/i18n"
import { DashboardLayoutBoard } from "@/components/dashboard/DashboardLayoutBoard"
import { LazyDashboardLayoutEditor } from "@/components/dashboard/lazy-dashboard-layout-editor"
import { TooltipProvider } from "@/components/ui/tooltip"
import {
  _resetClientSettingsForTests,
  createDisplayProfile,
  pickDisplayProfile,
  readClientSetting,
  seedAndMarkReady
} from "@/lib/client-settings"
import {
  DASHBOARD_CARD_IDS,
  DASHBOARD_LAYOUT_SETTING_KEY,
  DEFAULT_DASHBOARD_LAYOUT,
  parseDashboardLayout,
  type DashboardCardId
} from "@/lib/dashboard-layout"
import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

function stubDesktop(desktop: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: desktop && query.includes("min-width: 1024px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function Harness({ emptyCards = [] }: { emptyCards?: DashboardCardId[] }) {
  const [editMode, setEditMode] = useState(false)
  const empty = new Set(emptyCards)
  return (
    <TooltipProvider>
      <button type="button" onClick={() => setEditMode(v => !v)}>toggle-edit</button>
      <DashboardLayoutBoard
        editMode={editMode}
        onEditModeChange={setEditMode}
        hasVisibleCard={id => !empty.has(id)}
        renderCard={(id, height) => empty.has(id) ? null : <div data-testid={`card-${id}`}>{id}:{height}</div>}
      />
    </TooltipProvider>
  )
}

beforeEach(async () => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  stubDesktop(true)
  await LazyDashboardLayoutEditor.preload()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  _resetClientSettingsForTests()
})

describe("DashboardLayoutBoard", () => {
  it("auto-hides empty conditional cards outside Edit Mode and previews them while editing", () => {
    render(<Harness emptyCards={["needs-attention"]} />)

    expect(screen.queryByTestId("card-needs-attention")).toBeNull()
    expect(screen.queryByText("Auto-hides when empty")).toBeNull()

    fireEvent.click(screen.getByText("toggle-edit"))
    expect(screen.getByText("Auto-hides when empty")).toBeTruthy()
    expect(screen.getByText("All clear right now. Shown only when there are alerts.")).toBeTruthy()
  })

  it("discards unsaved changes on Cancel or Escape", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    fireEvent.click(screen.getByRole("button", { name: "Hide Library" }))
    expect(screen.queryByTestId("card-library")).toBeNull()

    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.getByTestId("card-library")).toBeTruthy()
    expect(screen.queryByRole("region", { name: "Dashboard layout controls" })).toBeNull()
  })

  it("prevents saving when all cards are hidden and restores cards from the shelf", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    for (const label of ["Speed & chart", "Instances", "Top trackers, last 24 h", "Needs attention", "Storage", "Library"]) {
      fireEvent.click(screen.getByRole("button", { name: `Hide ${label}` }))
    }

    const doneButton = screen.getByRole("button", { name: "Done" })
    expect(doneButton.hasAttribute("disabled")).toBe(true)
    expect(screen.getByText("Add at least one card to save your layout.")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /Cards/i }))
    fireEvent.click(screen.getByRole("button", { name: "Instances" }))

    expect(doneButton.hasAttribute("disabled")).toBe(false)
    fireEvent.click(doneButton)

    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col1).toEqual(["instances"])
    expect(saved.knownCards).toEqual([...DASHBOARD_CARD_IDS])
  })

  it("stores independent Dashboard layouts per Display profile", () => {
    const laptopId = createDisplayProfile("Laptop")
    pickDisplayProfile(laptopId)

    const { unmount } = render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))
    fireEvent.click(screen.getByRole("button", { name: "Hide Storage" }))
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    unmount()

    const laptopLayout = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(laptopLayout.zones.col2).not.toContain("storage")

    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)
    const defaultLayout = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(defaultLayout.zones.col2).toContain("storage")
  })

  it("exposes split divider ARIA attributes and supports keyboard resizing", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    const divider = screen.getByRole("separator", { name: "Resize column split" })
    expect(divider.getAttribute("tabindex")).toBe("0")
    expect(divider.getAttribute("aria-valuenow")).toBe("72")
    expect(divider.getAttribute("aria-valuemin")).toBe("35")
    expect(divider.getAttribute("aria-valuemax")).toBe("78")

    fireEvent.keyDown(divider, { key: "ArrowLeft" })
    expect(divider.getAttribute("aria-valuenow")).toBe("70")

    fireEvent.keyDown(divider, { key: "Home" })
    expect(divider.getAttribute("aria-valuenow")).toBe("35")

    fireEvent.keyDown(divider, { key: "End" })
    expect(divider.getAttribute("aria-valuenow")).toBe("78")

    fireEvent.keyDown(divider, { key: "Enter" })
    expect(divider.getAttribute("aria-valuenow")).toBe("72")
  })
})

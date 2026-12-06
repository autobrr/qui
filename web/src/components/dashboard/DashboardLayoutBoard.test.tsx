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
  applyServerSettings,
  createDisplayProfile,
  pickDisplayProfile,
  readClientSetting,
  seedAndMarkReady,
  writeClientSetting
} from "@/lib/client-settings"
import {
  allPlacedCards,
  cloneDashboardLayout,
  DASHBOARD_CARD_IDS,
  DASHBOARD_LAYOUT_SETTING_KEY,
  DEFAULT_DASHBOARD_LAYOUT,
  hideCard,
  parseDashboardLayout,
  zoneDropId,
  type DashboardCardId
} from "@/lib/dashboard-layout"
import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import type { DndContextProps, DragCancelEvent, DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const dndMocks = vi.hoisted(() => ({
  onDragStart: undefined as DndContextProps["onDragStart"],
  onDragOver: undefined as DndContextProps["onDragOver"],
  onDragEnd: undefined as DndContextProps["onDragEnd"],
  onDragCancel: undefined as DndContextProps["onDragCancel"],
}))

vi.mock("@dnd-kit/core", async (importOriginal) => {
  const dndKit = await importOriginal<typeof import("@dnd-kit/core")>()
  return {
    ...dndKit,
    DndContext: (props: DndContextProps) => {
      dndMocks.onDragStart = props.onDragStart
      dndMocks.onDragOver = props.onDragOver
      dndMocks.onDragEnd = props.onDragEnd
      dndMocks.onDragCancel = props.onDragCancel
      return <dndKit.DndContext {...props} />
    },
    DragOverlay: ({ children }: { children?: ReactNode }) => <div data-testid="drag-overlay">{children}</div>,
  }
})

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
  dndMocks.onDragStart = undefined
  dndMocks.onDragOver = undefined
  dndMocks.onDragEnd = undefined
  dndMocks.onDragCancel = undefined
  localStorage.clear()
  _resetClientSettingsForTests()
})

function makeActive(id: DashboardCardId) {
  return { id, data: { current: undefined }, rect: { current: { initial: null, translated: null } } }
}

function makeOver(id: string) {
  const rect = { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }
  return { id, rect, disabled: false, data: { current: undefined } }
}

function dragStart(id: DashboardCardId) {
  const event: DragStartEvent = { active: makeActive(id), activatorEvent: new Event("pointerdown") }
  act(() => dndMocks.onDragStart?.(event))
}

function dragOver(activeId: DashboardCardId, overId: string) {
  const event: DragOverEvent = {
    active: makeActive(activeId),
    over: makeOver(overId),
    activatorEvent: new Event("pointermove"),
    collisions: null,
    delta: { x: 0, y: 0 },
  }
  act(() => dndMocks.onDragOver?.(event))
}

function dragEnd(activeId: DashboardCardId, overId: string) {
  const event: DragEndEvent = {
    active: makeActive(activeId),
    over: makeOver(overId),
    activatorEvent: new Event("pointerup"),
    collisions: null,
    delta: { x: 0, y: 0 },
  }
  act(() => dndMocks.onDragEnd?.(event))
}

function dragCancel(activeId: DashboardCardId) {
  const event: DragCancelEvent = {
    active: makeActive(activeId),
    over: null,
    activatorEvent: new Event("keydown"),
    collisions: null,
    delta: { x: 0, y: 0 },
  }
  act(() => dndMocks.onDragCancel?.(event))
}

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

  it("restores the pre-drag layout and clears the drag overlay when a cross-zone drag cancels", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    dragStart("instances")
    expect(screen.getByTestId("drag-overlay").textContent).toContain("instances")

    dragOver("instances", zoneDropId("col2"))
    dragCancel("instances")

    expect(screen.getByTestId("drag-overlay").textContent).toBe("")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col1).toContain("instances")
    expect(saved.zones.col2).not.toContain("instances")
  })

  it("persists a cross-zone move and clears the drag overlay when a drag completes", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    dragStart("instances")
    dragOver("instances", zoneDropId("col2"))
    dragEnd("instances", zoneDropId("col2"))

    expect(screen.getByTestId("drag-overlay").textContent).toBe("")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col2).toContain("instances")
    expect(saved.zones.col1).not.toContain("instances")
  })

  it("restores the split width when a split divider pointer drag cancels", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    const divider = screen.getByRole("separator", { name: "Resize column split" })
    const columns = divider.parentElement
    expect(columns).not.toBeNull()
    vi.spyOn(columns!, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 400,
      width: 1000,
      height: 400,
      toJSON: () => ({}),
    })

    fireEvent.pointerDown(divider, { clientX: 720 })
    fireEvent.pointerMove(window, { clientX: 500 })
    expect(divider.getAttribute("aria-valuenow")).toBe("50")

    fireEvent.pointerCancel(window)
    expect(divider.getAttribute("aria-valuenow")).toBe("72")

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.splitPercent).toBe(72)
  })

  it("persists the split width when a split divider pointer drag completes", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    const divider = screen.getByRole("separator", { name: "Resize column split" })
    const columns = divider.parentElement
    expect(columns).not.toBeNull()
    vi.spyOn(columns!, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 400,
      width: 1000,
      height: 400,
      toJSON: () => ({}),
    })

    fireEvent.pointerDown(divider, { clientX: 720 })
    fireEvent.pointerMove(window, { clientX: 500 })
    fireEvent.pointerUp(window)
    expect(divider.getAttribute("aria-valuenow")).toBe("50")

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.splitPercent).toBe(50)
  })

  it("waits for client settings to settle before mounting the layout editor", () => {
    _resetClientSettingsForTests()
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    expect(screen.queryByRole("region", { name: "Dashboard layout controls" })).toBeNull()

    const serverLayout = hideCard(cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT), "storage")
    const serverSettings = { [DASHBOARD_LAYOUT_SETTING_KEY]: JSON.stringify(serverLayout) }
    act(() => {
      applyServerSettings(serverSettings)
      seedAndMarkReady(serverSettings)
    })

    expect(screen.getByRole("region", { name: "Dashboard layout controls" })).toBeTruthy()
    expect(screen.queryByTestId("card-storage")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    const saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col2).not.toContain("storage")
  })

  it("resets the draft when the active Display profile changes while editing", () => {
    const laptopId = createDisplayProfile("Laptop")
    const laptopSaved = hideCard(cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT), "library")
    writeClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, laptopSaved)
    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)

    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))
    fireEvent.click(screen.getByRole("button", { name: "Hide Storage" }))
    expect(screen.queryByTestId("card-storage")).toBeNull()

    act(() => {
      localStorage.setItem("qui-display-profile-active", laptopId)
      window.dispatchEvent(new StorageEvent("storage", { key: "qui-display-profile-active", newValue: laptopId }))
    })

    expect(screen.getByTestId("card-storage")).toBeTruthy()
    expect(screen.queryByTestId("card-library")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    const laptopAfter = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(laptopAfter.zones.col2).toContain("storage")
    expect(laptopAfter.zones.col2).not.toContain("library")
  })

  it("makes card and drag previews inert in Edit Mode while keeping layout controls interactive", () => {
    function InteractiveHarness() {
      const [editMode, setEditMode] = useState(false)
      return (
        <TooltipProvider>
          <button type="button" onClick={() => setEditMode(v => !v)}>toggle-edit</button>
          <DashboardLayoutBoard
            editMode={editMode}
            onEditModeChange={setEditMode}
            hasVisibleCard={() => true}
            renderCard={(id) => (
              <div data-testid={`card-${id}`}>
                <a href={`#${id}`}>open-{id}</a>
              </div>
            )}
          />
        </TooltipProvider>
      )
    }

    render(<InteractiveHarness />)
    expect(screen.getByRole("link", { name: "open-instances" }).closest("[inert]")).toBeNull()

    fireEvent.click(screen.getByText("toggle-edit"))
    expect(screen.getByRole("link", { name: "open-instances" }).closest("[inert]")).not.toBeNull()
    expect(screen.getByRole("button", { name: "Drag Instances" }).closest("[inert]")).toBeNull()
    expect(screen.getByRole("button", { name: "Hide Instances" }).closest("[inert]")).toBeNull()

    dragStart("instances")
    const overlay = screen.getByTestId("drag-overlay")
    const overlayLink = overlay.querySelector("a")
    expect(overlayLink).not.toBeNull()
    expect(overlayLink?.closest("[inert]")).not.toBeNull()
  })

  it("keeps a cross-zone card drop at its preview slot while preserving subsequent and same-zone reorders", () => {
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    dragStart("needs-attention")
    dragOver("needs-attention", "top-trackers")
    dragEnd("needs-attention", "top-trackers")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    let saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col1).toEqual(["speed-chart", "instances", "needs-attention", "top-trackers"])
    expect(saved.zones.col2).toEqual(["storage", "library"])

    fireEvent.click(screen.getByText("toggle-edit"))
    dragStart("needs-attention")
    dragOver("needs-attention", "speed-chart")
    dragEnd("needs-attention", "speed-chart")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col1).toEqual(["needs-attention", "speed-chart", "instances", "top-trackers"])

    fireEvent.click(screen.getByText("toggle-edit"))
    dragStart("storage")
    dragOver("storage", "top-trackers")
    dragOver("storage", "instances")
    dragEnd("storage", "instances")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(saved.zones.col1).toEqual(["needs-attention", "speed-chart", "storage", "instances", "top-trackers"])
    expect(saved.zones.col2).toEqual(["library"])
  })

  it("reorders cards upward and downward across zone boundaries in single-column mobile view", () => {
    stubDesktop(false)
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    dragStart("needs-attention")
    dragOver("needs-attention", "top-trackers")
    dragEnd("needs-attention", "top-trackers")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    let saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(allPlacedCards(saved)).toEqual(["speed-chart", "instances", "needs-attention", "top-trackers", "storage", "library"])

    fireEvent.click(screen.getByText("toggle-edit"))
    dragStart("top-trackers")
    dragOver("top-trackers", "storage")
    dragEnd("top-trackers", "storage")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    saved = readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, {
      defaultValue: DEFAULT_DASHBOARD_LAYOUT,
      parse: parseDashboardLayout,
    })
    expect(allPlacedCards(saved)).toEqual(["speed-chart", "instances", "needs-attention", "storage", "top-trackers", "library"])
  })

  it("offsets the layout dock above the mobile navbar and bottom safe area", () => {
    stubDesktop(false)
    render(<Harness />)
    fireEvent.click(screen.getByText("toggle-edit"))

    const dock = screen.getByRole("region", { name: "Dashboard layout controls" })
    expect(dock.className).toContain("bottom-[calc(5rem+env(safe-area-inset-bottom))]")
    expect(dock.className).toContain("lg:bottom-[calc(1rem+env(safe-area-inset-bottom))]")
  })
})

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { DndContextProps, DragEndEvent } from "@dnd-kit/core"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { GlobalAutomation } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  instances: { instances: [{ id: 1, name: "main", isActive: true }] },
  trackerData: { data: undefined },
  globalRules: [] as GlobalAutomation[],
  reorders: [] as { orderedIds: number[]; finish: () => void }[],
  dragEnd: undefined as DndContextProps["onDragEnd"],
}))

vi.mock("@dnd-kit/core", async (importOriginal) => {
  const dndKit = await importOriginal<typeof import("@dnd-kit/core")>()
  return {
    ...dndKit,
    DndContext: (props: DndContextProps) => {
      mocks.dragEnd = props.onDragEnd
      return <dndKit.DndContext {...props} />
    },
  }
})
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@tanstack/react-router", () => ({ Link: () => null }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/components/ui/json-editor", () => ({ JsonEditor: () => null, preloadJsonEditor: () => Promise.resolve() }))
vi.mock("@/lib/api", () => ({
  api: {
    listAutomations: () => Promise.resolve([]),
    getAutomationActivity: () => Promise.resolve([]),
    getPendingDeletes: () => Promise.resolve({ rules: [] }),
    listGlobalAutomations: () => Promise.resolve(mocks.globalRules),
    createGlobalAutomation: () => new Promise(() => {}),
    reorderGlobalAutomations: (orderedIds: number[]) => new Promise<void>((resolve) => {
      mocks.reorders.push({ orderedIds, finish: resolve })
    }),
  },
}))

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  mocks.globalRules = []
  mocks.reorders = []
})

function globalRule(id: number, name: string): GlobalAutomation {
  return { id, name, trackerPattern: "*", enabled: true, dryRun: false, notify: true, sortOrder: id, conditions: { schemaVersion: "1" }, willNotRunOn: [] }
}

function renderOverview() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function drag(activeId: number, overId: number) {
  const rect = { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }
  const event: DragEndEvent = {
    active: { id: activeId, data: { current: undefined }, rect: { current: { initial: null, translated: null } } },
    over: { id: overId, rect, disabled: false, data: { current: undefined } },
    activatorEvent: new Event("keydown"),
    collisions: null,
    delta: { x: 0, y: 0 },
  }
  act(() => mocks.dragEnd?.(event))
}

describe("WorkflowsOverview reorder", () => {
  it("sends a second order only after the first one is saved, so the last drag wins", async () => {
    mocks.globalRules = [globalRule(1, "First"), globalRule(2, "Second"), globalRule(3, "Third")]
    renderOverview()
    fireEvent.click(await screen.findByRole("button", { name: /^Global/ }))
    await screen.findByText("Third")

    drag(1, 2)
    await waitFor(() => expect(mocks.reorders).toHaveLength(1))
    expect(mocks.reorders[0].orderedIds).toEqual([2, 1, 3])
    drag(3, 1)
    await act(() => Promise.resolve())
    expect(mocks.reorders).toHaveLength(1)

    act(() => mocks.reorders[0].finish())
    await waitFor(() => expect(mocks.reorders).toHaveLength(2))
    expect(mocks.reorders[1].orderedIds).toEqual([2, 3, 1])
  })

  it("holds every row in place while a copy saves, so no order names the copy before it has an ID", async () => {
    mocks.globalRules = [globalRule(1, "First"), globalRule(2, "Second")]
    renderOverview()
    fireEvent.click(await screen.findByRole("button", { name: /^Global/ }))
    fireEvent.keyDown(await screen.findByRole("button", { name: "Actions for First" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }))

    await waitFor(() => expect(screen.getAllByRole("button", { name: "Drag to reorder workflow" })).toHaveLength(3))
    for (const handle of screen.getAllByRole("button", { name: "Drag to reorder workflow" })) {
      expect(handle.hasAttribute("disabled")).toBe(true)
    }
  })
})

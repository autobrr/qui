/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { AutomationActivity } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  instances: { instances: [{ id: 1, name: "seedbox", isActive: true }] },
  trackerData: { data: undefined },
  nextActivity: null as Promise<AutomationActivity[]> | null,
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/components/ui/json-editor", () => ({ JsonEditor: () => null, preloadJsonEditor: () => Promise.resolve() }))
vi.mock("@/lib/api", () => ({
  api: {
    listAutomations: () => Promise.resolve([]),
    getAutomationActivity: () => mocks.nextActivity ?? Promise.resolve([]),
    getPendingDeletes: () => Promise.resolve({ rules: [] }),
  },
}))

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  cleanup()
  mocks.nextActivity = null
})

it("leaves Refresh in reach while the activity refreshes on its own, and holds it back during a refresh that the user starts", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const row = await screen.findByRole("button", { name: /seedbox/ })
  if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row)
  const refresh = await screen.findByRole<HTMLButtonElement>("button", { name: "Refresh" })
  await waitFor(() => expect(client.isFetching()).toBe(0))
  let answer: (activity: AutomationActivity[]) => void = () => {}
  const hold = () => {
    mocks.nextActivity = new Promise<AutomationActivity[]>((resolve) => { answer = resolve })
  }

  hold()
  void client.invalidateQueries({ queryKey: ["automation-activity"] })
  await waitFor(() => expect(client.isFetching()).toBe(1))
  expect(refresh.disabled).toBe(false)
  answer([])
  await waitFor(() => expect(client.isFetching()).toBe(0))

  hold()
  fireEvent.click(refresh)
  await waitFor(() => expect(refresh.disabled).toBe(true))
  answer([])
  await waitFor(() => expect(refresh.disabled).toBe(false))
})

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { stubPhone } from "@/test/stubPhone"
import type { Automation, AutomationActivity, GlobalAutomation, InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [
    { id: 1, name: "seedbox", isActive: true },
    { id: 2, name: "archive", isActive: true },
  ] as InstanceResponse[],
  api: {
    listAutomations: vi.fn<() => Promise<Automation[]>>(),
    listGlobalAutomations: vi.fn<() => Promise<GlobalAutomation[]>>(),
    getAutomationActivity: vi.fn<() => Promise<AutomationActivity[]>>(),
    getPendingDeletes: vi.fn(),
    deleteAutomation: vi.fn(),
    deleteAutomationActivity: vi.fn(),
  },
  trackerData: { data: undefined },
  toast: { loading: vi.fn(() => "toast-id"), success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances, isLoading: false, error: null }) }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  api: mocks.api,
}))

import { WorkflowsOverview } from "./WorkflowsOverview"

const HASH_B = "fedcba9876543210fedcba9876543210fedcba98"

const sampleRule: Automation = {
  id: 10,
  instanceId: 1,
  name: "Tag seeding",
  trackerPattern: "*",
  conditions: {
    schemaVersion: "1",
    tags: [{ enabled: true, tags: ["keep"], mode: "add" }],
  },
  enabled: true,
  dryRun: false,
  notify: false,
  sortOrder: 1,
}

const sampleActivity: AutomationActivity = {
  id: 1,
  instanceId: 1,
  hash: HASH_B,
  torrentName: "Other.Film.2024.1080p-GRP",
  action: "tags_changed",
  outcome: "success",
  createdAt: "2026-12-01T12:00:00Z",
}

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  mocks.api.listAutomations.mockResolvedValue([sampleRule])
  mocks.api.listGlobalAutomations.mockResolvedValue([])
  mocks.api.getAutomationActivity.mockResolvedValue([sampleActivity])
  mocks.api.getPendingDeletes.mockResolvedValue({ rules: [] })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("WorkflowsOverview destructive confirmations", () => {
  it("keeps Clear Activity locked while pending and open on failure", async () => {
    stubPhone("desktop")
    let fail: (error: Error) => void = () => {}
    mocks.api.deleteAutomationActivity.mockReturnValue(new Promise((_resolve, reject) => {
      fail = reject
    }))
    render(<WorkflowsOverview />, { wrapper: wrapper() })

    fireEvent.click(await screen.findByRole("button", { name: /seedbox/ }))
    const clearBtn = await screen.findByRole("button", { name: "Clear Activity History" })
    await waitFor(() => expect((clearBtn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(clearBtn)

    const dialog = await screen.findByRole("alertdialog")
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Delete entries" })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.getByRole("alertdialog")).toBeTruthy()

    fail(new Error("delete failed"))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(screen.getByRole("alertdialog")).toBeTruthy()
  })

  it("keeps Delete Workflow locked while pending and open on failure", async () => {
    stubPhone("upright")
    let fail: (error: Error) => void = () => {}
    mocks.api.deleteAutomation.mockReturnValue(new Promise((_resolve, reject) => {
      fail = reject
    }))
    render(<WorkflowsOverview />, { wrapper: wrapper() })

    fireEvent.click(await screen.findByRole("button", { name: /seedbox/ }))
    const menuBtn = await screen.findByRole("button", { name: "Actions for Tag seeding" })
    fireEvent.keyDown(menuBtn, { key: "Enter" })
    const menu = await screen.findByRole("menu")
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete…" }))

    const dialog = await screen.findByRole("alertdialog")
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Delete" })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.getByRole("alertdialog")).toBeTruthy()

    fail(new Error("delete failed"))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(screen.getByRole("alertdialog")).toBeTruthy()
  })
})

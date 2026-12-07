/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { instanceScope } from "@/lib/workflow-scope"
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
    updateAutomation: vi.fn(),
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
vi.mock("@/components/ui/json-editor", () => ({
  preloadJsonEditor: () => Promise.resolve(),
  JsonEditor: ({ value, onChange, "aria-label": ariaLabel }: { value: string; onChange: (v: string) => void; "aria-label": string }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  api: mocks.api,
}))

import { WorkflowExportDialog } from "./WorkflowExportDialog"
import { WorkflowImportDialog } from "./WorkflowImportDialog"
import { WorkflowJsonEditDialog } from "./WorkflowJsonEditDialog"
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

function panelShape() {
  if (document.querySelector("[data-vaul-drawer]")) return "drawer"
  if (document.querySelector("[data-slot=\"sheet-content\"]")) return "sheet"
  if (document.querySelector("[data-slot=\"alert-dialog-content\"]")) return "alert dialog"
  if (document.querySelector("[data-slot=\"dialog-content\"]")) return "dialog"
  return "none"
}

function focusedTextField() {
  const active = document.activeElement
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null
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

describe("WorkflowExportDialog, WorkflowImportDialog, and WorkflowJsonEditDialog shapes and drafts", () => {
  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("WorkflowExportDialog on a %s screen opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<WorkflowExportDialog instances={mocks.instances} onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("WorkflowImportDialog on a %s screen opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<WorkflowImportDialog instances={mocks.instances} onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("WorkflowImportDialog focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<WorkflowImportDialog instances={mocks.instances} onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("WorkflowImportDialog keeps pasted draft across 640 px resize", async () => {
    const resize = stubPhone("upright")
    render(<WorkflowImportDialog instances={mocks.instances} onOpenChange={() => {}} />, { wrapper: wrapper() })

    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Paste JSON" })
    fireEvent.change(editor, { target: { value: "{\"name\":\"Draft\"}" } })

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Paste JSON" }).value).toBe("{\"name\":\"Draft\"}")

    act(() => resize("upright"))
    expect(panelShape()).toBe("sheet")
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Paste JSON" }).value).toBe("{\"name\":\"Draft\"}")
  })

  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("WorkflowJsonEditDialog on a %s screen opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<WorkflowJsonEditDialog scope={instanceScope(1)} rule={sampleRule} onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("WorkflowJsonEditDialog focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<WorkflowJsonEditDialog scope={instanceScope(1)} rule={sampleRule} onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("WorkflowJsonEditDialog keeps edited draft across 640 px resize and locks Escape while saving", async () => {
    const resize = stubPhone("upright")
    mocks.api.updateAutomation.mockReturnValue(new Promise(() => {}))
    const onOpenChange = vi.fn()
    render(<WorkflowJsonEditDialog scope={instanceScope(1)} rule={sampleRule} onOpenChange={onOpenChange} />, { wrapper: wrapper() })

    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox")
    const draft = JSON.stringify({ name: "Resized draft", trackerPattern: "*", conditions: { schemaVersion: "1" } })
    fireEvent.change(editor, { target: { value: draft } })

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(draft)

    act(() => resize("upright"))
    expect(panelShape()).toBe("sheet")
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(draft)

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true))
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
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
    expect(panelShape()).toBe("alert dialog")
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
    expect(panelShape()).toBe("drawer")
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

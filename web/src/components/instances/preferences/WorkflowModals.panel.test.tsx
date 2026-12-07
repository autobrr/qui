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
import { instanceScope } from "@/lib/workflow-scope"
import { stubPhone } from "@/test/stubPhone"
import type { Automation, AutomationActivity, GlobalAutomation, InstanceResponse, PendingDeleteTorrent } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [
    { id: 1, name: "seedbox", isActive: true, capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true } },
    { id: 2, name: "archive", isActive: true, capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true } },
  ] as InstanceResponse[],
  api: {
    getAutomationActivityRun: vi.fn(),
    applyAutomationNow: vi.fn(),
    applyGlobalAutomationNow: vi.fn(),
    dryRunGlobalAutomation: vi.fn(),
    moveAutomationToGlobal: vi.fn(),
    createAutomation: vi.fn(),
    updateAutomation: vi.fn(),
    previewAutomation: vi.fn(),
    validateAutomationRegex: vi.fn(),
  },
  metadata: { categories: {}, tags: [], trackers: [] },
  capabilities: { capabilities: { supportsFreeSpaceAtPath: true, supportsTrackerHealth: true, supportsPathAutocompletion: false, hasLocalFilesystemAccess: true } },
  trackerData: { data: undefined },
  toast: { loading: vi.fn(() => "toast-id"), success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances, isLoading: false, error: null }) }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({
  useTrackerCustomizations: () => mocks.trackerData,
  buildTrackerCustomizationMaps: () => ({ domainToCustomization: new Map(), nameToCustomizations: new Map() }),
  trackerGroupKey: (d: string) => d,
}))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => ({ data: mocks.metadata }) }))
vi.mock("@/hooks/useInstanceTrackers", () => ({ useInstanceTrackers: () => ({ data: {} }) }))
vi.mock("@/hooks/useIndexerTrackerDomains", () => ({ useIndexerTrackerDomains: () => ({ data: [] }) }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => ({ data: mocks.capabilities }) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  api: mocks.api,
}))

import { AutomationActivityRunDialog } from "./AutomationActivityRunDialog"
import { GlobalDryRunDialog, MoveToGlobalDialog, RunGlobalWorkflowNowDialog } from "./GlobalRuleDialogs"
import { PendingDeletesDialog } from "./PendingDeletesDialog"
import { RunWorkflowNowDialog } from "./RunWorkflowNowDialog"
import { WorkflowDialog } from "./WorkflowDialog"
import { WorkflowPreviewDialog } from "./WorkflowPreviewDialog"

const HASH_A = "0123456789abcdef0123456789abcdef01234567"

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

const groupedDeleteRule: Automation = {
  ...sampleRule,
  id: 11,
  name: "Clean grouped",
  conditions: {
    schemaVersion: "1",
    delete: {
      enabled: true,
      mode: "delete",
      condition: { field: "GROUP_SIZE", operator: "GREATER_THAN", value: "1", groupId: "cross_seed_content_path" },
    },
  },
}

const sampleGlobalRule: GlobalAutomation = {
  id: 20,
  name: "Global tag",
  trackerPattern: "*",
  conditions: { schemaVersion: "1", tags: [{ enabled: true, tags: ["global"], mode: "add" }] },
  enabled: true,
  dryRun: false,
  notify: false,
  sortOrder: 1,
  willNotRunOn: [],
}

const sampleActivity: AutomationActivity = {
  id: 5,
  instanceId: 1,
  hash: "",
  action: "tags_changed",
  outcome: "success",
  details: { count: 1, added: { keep: 1 } },
  createdAt: "2026-12-01T12:00:00Z",
}

const samplePendingTorrent: PendingDeleteTorrent = {
  hash: HASH_A,
  name: "Sample.Show.S01.1080p-GRP",
  tracker: "tracker.example.invalid",
  message: "Unregistered torrent",
  unregisteredSince: 1700000000,
  deletesAt: 1700086400,
  awaitsTracker: false,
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
  mocks.api.getAutomationActivityRun.mockResolvedValue({
    total: 1,
    items: [{ hash: HASH_A, name: "Sample.Show.S01.1080p-GRP", trackerDomain: "tracker.example.invalid" }],
  })
  mocks.api.previewAutomation.mockResolvedValue({ totalMatches: 1, examples: [] })
  mocks.api.validateAutomationRegex.mockResolvedValue({ valid: true, errors: [] })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("WorkflowDialog panel shape, touch focus, resize draft, and nested panels", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={sampleRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={sampleRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("keeps typed rule name when crossing 640 px both ways", async () => {
    const resize = stubPhone("upright")
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={sampleRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    expect(panelShape()).toBe("sheet")
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" })
    fireEvent.change(input, { target: { value: "Edited draft name" } })

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Edited draft name")

    act(() => resize("upright"))
    expect(panelShape()).toBe("sheet")
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Edited draft name")
  })

  it("renders Add custom group inline without stacking a second sheet and keeps edits on cancel", async () => {
    stubPhone("upright")
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={groupedDeleteRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    const nameInput = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" })
    fireEvent.change(nameInput, { target: { value: "Unsaved grouped rule" } })

    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    expect(document.querySelectorAll("[data-slot=\"sheet-content\"]")).toHaveLength(1)
    expect(screen.queryByRole("alertdialog")).toBeNull()

    fireEvent.click(within(region).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("region", { name: "Add custom group" })).toBeNull()
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Unsaved grouped rule")
  })

  it("opens Preview over the phone form sheet as a quick drawer and keeps edits on cancel", async () => {
    stubPhone("upright")
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={sampleRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    const nameInput = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" })
    fireEvent.change(nameInput, { target: { value: "Unsaved preview edit" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const preview = await screen.findByRole("alertdialog")
    expect(document.querySelectorAll("[data-slot=\"sheet-content\"]")).toHaveLength(1)
    expect(document.querySelector("[data-vaul-drawer]")).not.toBeNull()

    fireEvent.click(within(preview).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Unsaved preview edit")
  })

  it("does not submit the rule when pressing Enter inside inline Add custom group", async () => {
    stubPhone("desktop")
    const onOpenChange = vi.fn()
    render(
      <WorkflowDialog open onOpenChange={onOpenChange} scope={instanceScope(1)} rule={groupedDeleteRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    const groupIdInput = within(region).getByRole("textbox", { name: "Group ID" })
    fireEvent.change(groupIdInput, { target: { value: "my_group" } })
    fireEvent.click(within(region).getAllByRole("checkbox")[0])

    const notPrevented = fireEvent.keyDown(groupIdInput, { key: "Enter" })
    expect(notPrevented).toBe(false)
    expect(mocks.api.updateAutomation).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.queryByRole("region", { name: "Add custom group" })).toBeNull()
    expect(screen.getByText("my_group")).toBeTruthy()
  })

  it("closes the dry-run question when a move-path server error arrives so the field error is visible", async () => {
    stubPhone("desktop")
    mocks.api.updateAutomation.mockRejectedValue(new Error("Invalid move path template: bad"))
    const moveRule: Automation = {
      ...sampleRule,
      id: 12,
      name: "Move rule",
      enabled: false,
      conditions: { schemaVersion: "1", move: { enabled: true, path: "{{ .Bogus }}" } },
    }
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={moveRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("switch", { name: "Enabled" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const confirmDialog = await screen.findByRole("alertdialog")
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Save and enable" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await screen.findByText(/Invalid move path template: bad/)).toBeTruthy()
  })
})

describe("WorkflowPreviewDialog panel shape and lock", () => {
  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, opens as a %s without a redundant close button", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <WorkflowPreviewDialog
        open
        onOpenChange={() => {}}
        title="Preview"
        description="Matches 1 torrent"
        preview={{ totalMatches: 1, examples: [] }}
        onConfirm={() => {}}
        confirmLabel="Save"
        isConfirming={false}
      />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
  })

  it("stays open on Escape while confirming", async () => {
    stubPhone("desktop")
    const onOpenChange = vi.fn()
    render(
      <WorkflowPreviewDialog
        open
        onOpenChange={onOpenChange}
        title="Preview"
        description="Matches 1 torrent"
        preview={{ totalMatches: 1, examples: [] }}
        onConfirm={() => {}}
        confirmLabel="Save"
        isConfirming
      />,
      { wrapper: wrapper() }
    )

    fireEvent.keyDown(await screen.findByRole("alertdialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe("AutomationActivityRunDialog and PendingDeletesDialog shapes", () => {
  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("AutomationActivityRunDialog on a %s screen opens as a %s with a close button", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <AutomationActivityRunDialog open onOpenChange={() => {}} instanceId={1} activity={sampleActivity} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy()
  })

  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("PendingDeletesDialog on a %s screen opens as a %s with a close button", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <PendingDeletesDialog open onOpenChange={() => {}} ruleName="Clean unregistered" torrents={[samplePendingTorrent]} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy()
  })
})

describe("RunWorkflowNowDialog and GlobalRuleDialogs shapes and locks", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("RunWorkflowNowDialog on a %s screen asks as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <RunWorkflowNowDialog target={{ instanceId: 1, rule: groupedDeleteRule }} onClose={() => {}} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
  })

  it("RunWorkflowNowDialog stays locked while pending and stays open if apply fails", async () => {
    stubPhone("desktop")
    let fail: (error: Error) => void = () => {}
    mocks.api.applyAutomationNow.mockReturnValue(new Promise((_resolve, reject) => {
      fail = reject
    }))
    const onClose = vi.fn()
    render(
      <RunWorkflowNowDialog target={{ instanceId: 1, rule: groupedDeleteRule }} onClose={onClose} />,
      { wrapper: wrapper() }
    )

    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Run now" })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()

    fail(new Error("busy"))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("GlobalDryRunDialog on a %s screen opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <GlobalDryRunDialog rule={sampleGlobalRule} instances={mocks.instances} initialInstanceId={1} onClose={() => {}} onShowResult={() => {}} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("RunGlobalWorkflowNowDialog on a %s screen opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <RunGlobalWorkflowNowDialog rule={sampleGlobalRule} onClose={() => {}} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("MoveToGlobalDialog on a %s screen opens as a %s and locks Escape while moving", async (screenKind, expected) => {
    stubPhone(screenKind)
    mocks.api.moveAutomationToGlobal.mockReturnValue(new Promise(() => {}))
    const onClose = vi.fn()
    render(
      <MoveToGlobalDialog rule={sampleRule} instanceId={1} instances={mocks.instances} onClose={onClose} />,
      { wrapper: wrapper() }
    )

    const dialog = await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })))
    fireEvent.click(within(dialog).getByRole("button", { name: "Move to Global" }))
    await waitFor(() => expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
  })
})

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
import { instanceScope } from "@/lib/workflow-scope"
import { dialogPreview } from "@/test/workflow-confirmation"
import { stubPhone } from "@/test/stubPhone"
import type { Automation, GlobalAutomation, InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [
    { id: 1, name: "seedbox", isActive: true, capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true } },
    { id: 2, name: "archive", isActive: true, capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true } },
  ] as InstanceResponse[],
  api: {
    applyAutomationNow: vi.fn(),
    applyGlobalAutomationNow: vi.fn(),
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

import { MoveToGlobalDialog, RunGlobalWorkflowNowDialog } from "./GlobalRuleDialogs"
import { RunWorkflowNowDialog } from "./RunWorkflowNowDialog"
import { WorkflowDialog } from "./WorkflowDialog"
import { WorkflowPreviewDialog } from "./WorkflowPreviewDialog"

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
  mocks.api.previewAutomation.mockResolvedValue({ totalMatches: 1, examples: [] })
  mocks.api.validateAutomationRegex.mockResolvedValue({ valid: true, errors: [] })
  mocks.api.updateAutomation.mockResolvedValue(groupedDeleteRule)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("WorkflowDialog nested panels, inline custom group, and error flow", () => {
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

  it("commits a valid custom group draft when clicking Save on an otherwise unchanged rule", async () => {
    stubPhone("desktop")
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={{ ...groupedDeleteRule, enabled: false }} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    fireEvent.change(within(region).getByRole("textbox", { name: "Group ID" }), { target: { value: "saved_group" } })
    fireEvent.click(within(region).getAllByRole("checkbox")[0])

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.api.updateAutomation).toHaveBeenCalledTimes(1))
    expect(mocks.api.updateAutomation.mock.calls[0][2].conditions.grouping?.groups?.[0]?.id).toBe("saved_group")
  })

  it("includes a valid custom group draft in preview and confirmed save for an enabled rule", async () => {
    stubPhone("desktop")
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={groupedDeleteRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    fireEvent.change(within(region).getByRole("textbox", { name: "Group ID" }), { target: { value: "preview_group" } })
    fireEvent.click(within(region).getAllByRole("checkbox")[0])

    mocks.api.previewAutomation.mockClear()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const preview = await screen.findByRole("alertdialog")
    const previewPayloads = mocks.api.previewAutomation.mock.calls.map(call => call[1])
    expect(previewPayloads.some(payload => payload.conditions.grouping?.groups?.[0]?.id === "preview_group")).toBe(true)

    fireEvent.click(within(preview).getByRole("button", { name: "Save Rule" }))
    await waitFor(() => expect(mocks.api.updateAutomation).toHaveBeenCalledTimes(1))
    expect(mocks.api.updateAutomation.mock.calls[0][2].conditions.grouping?.groups?.[0]?.id).toBe("preview_group")
  })

  it("blocks Save on an incomplete inline custom group draft without stacking a second sheet", async () => {
    stubPhone("upright")
    const onOpenChange = vi.fn()
    render(
      <WorkflowDialog open onOpenChange={onOpenChange} scope={instanceScope(1)} rule={{ ...groupedDeleteRule, enabled: false }} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    expect(document.querySelectorAll("[data-slot=\"sheet-content\"]")).toHaveLength(1)
    expect(screen.queryByRole("alertdialog")).toBeNull()

    const groupIdInput = within(region).getByRole<HTMLInputElement>("textbox", { name: "Group ID" })
    fireEvent.change(groupIdInput, { target: { value: "half_group" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(mocks.api.updateAutomation).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(groupIdInput.value).toBe("half_group")
    expect(document.getElementById("group-keys")?.getAttribute("aria-invalid")).toBe("true")
  })

  it("discards the inline custom group draft on Cancel so Save closes cleanly without saving it", async () => {
    stubPhone("desktop")
    const onOpenChange = vi.fn()
    render(
      <WorkflowDialog open onOpenChange={onOpenChange} scope={instanceScope(1)} rule={{ ...groupedDeleteRule, enabled: false }} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    fireEvent.change(within(region).getByRole("textbox", { name: "Group ID" }), { target: { value: "discard_me" } })
    fireEvent.click(within(region).getByRole("button", { name: "Cancel" }))

    expect(screen.queryByRole("region", { name: "Add custom group" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.api.updateAutomation).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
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

describe("Workflow alertdialog Cancel focus and RunWorkflowNowDialog pending lock", () => {
  it.each([
    [
      "WorkflowPreviewDialog",
      () => (
        <WorkflowPreviewDialog
          onOpenChange={() => {}}
          title="Preview"
          description="Matches 1 torrent"
          preview={dialogPreview({ result: { totalMatches: 1, examples: [] } })}
          onConfirm={() => {}}
          confirmLabel="Save"
          withoutPreview={{ label: "Save without preview", hint: "You can save now." }}
          isConfirming={false}
        />
      ),
    ],
    [
      "RunGlobalWorkflowNowDialog",
      () => <RunGlobalWorkflowNowDialog rule={sampleGlobalRule} onClose={() => {}} />,
    ],
    [
      "MoveToGlobalDialog",
      () => <MoveToGlobalDialog rule={sampleRule} instanceId={1} instances={mocks.instances} onClose={() => {}} />,
    ],
  ] as const)("%s focuses Cancel on desktop open", async (_name, renderDialog) => {
    stubPhone("desktop")
    render(renderDialog(), { wrapper: wrapper() })

    await screen.findByRole("alertdialog")
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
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
})

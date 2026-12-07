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
import { stubPhone } from "@/test/stubPhone"
import type { Automation, InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [
    { id: 1, name: "seedbox", isActive: true, capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true } },
  ] as InstanceResponse[],
  api: {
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

import { WorkflowDialog } from "./WorkflowDialog"

const groupedDeleteRule: Automation = {
  id: 11,
  instanceId: 1,
  name: "Clean grouped",
  trackerPattern: "*",
  conditions: {
    schemaVersion: "1",
    delete: {
      enabled: true,
      mode: "delete",
      condition: { field: "GROUP_SIZE", operator: "GREATER_THAN", value: "1", groupId: "cross_seed_content_path" },
    },
  },
  enabled: false,
  dryRun: false,
  notify: false,
  sortOrder: 1,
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
  vi.clearAllMocks()
  stubPhone("desktop")
  mocks.api.validateAutomationRegex.mockResolvedValue({ valid: true, errors: [] })
  mocks.api.previewAutomation.mockResolvedValue({ totalMatches: 0, examples: [] })
  mocks.api.updateAutomation.mockResolvedValue(groupedDeleteRule)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("WorkflowDialog inline Add custom group draft on Save", () => {
  it("commits a valid custom group draft when clicking Save on an otherwise unchanged rule", async () => {
    const onOpenChange = vi.fn()
    render(
      <WorkflowDialog open onOpenChange={onOpenChange} scope={instanceScope(1)} rule={groupedDeleteRule} />,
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
    const enabledRule: Automation = { ...groupedDeleteRule, enabled: true }
    render(
      <WorkflowDialog open onOpenChange={() => {}} scope={instanceScope(1)} rule={enabledRule} />,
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

  it("blocks Save and preserves an incomplete custom group draft with inline validation", async () => {
    const onOpenChange = vi.fn()
    render(
      <WorkflowDialog open onOpenChange={onOpenChange} scope={instanceScope(1)} rule={groupedDeleteRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    const groupIdInput = within(region).getByRole<HTMLInputElement>("textbox", { name: "Group ID" })
    fireEvent.change(groupIdInput, { target: { value: "half_group" } })

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(mocks.api.updateAutomation).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(groupIdInput.value).toBe("half_group")
    expect(document.getElementById("group-keys")?.getAttribute("aria-invalid")).toBe("true")
  })

  it("discards the draft on inline Cancel so Save closes cleanly without saving it", async () => {
    const onOpenChange = vi.fn()
    render(
      <WorkflowDialog open onOpenChange={onOpenChange} scope={instanceScope(1)} rule={groupedDeleteRule} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
    const region = await screen.findByRole("region", { name: "Add custom group" })
    fireEvent.change(within(region).getByRole("textbox", { name: "Group ID" }), { target: { value: "discard_me" } })
    fireEvent.click(within(region).getByRole("button", { name: "Cancel" }))

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.api.updateAutomation).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

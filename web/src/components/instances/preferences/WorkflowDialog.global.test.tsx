/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { GLOBAL_SCOPE, instanceScope, type WorkflowScope } from "@/lib/workflow-scope"
import type { AutomationInput, AutomationRule, GlobalCheckResult } from "@/types"

import { WorkflowDialog } from "./WorkflowDialog"

const mocks = vi.hoisted(() => ({
  instances: {
    instances: [
      { id: 1, name: "main", isActive: true, capabilities: {} },
      { id: 2, name: "spare", isActive: true, capabilities: {} },
    ],
    isLoading: false,
    error: null,
  },
  empty: { data: undefined, isLoading: false },
  metadataReads: [] as number[],
  previews: [] as number[],
  dryRuns: [] as number[],
  creates: [] as AutomationInput[],
  checks: [] as AutomationInput[],
  regexChecks: [] as number[],
  check: { willNotRunOn: [] } as GlobalCheckResult,
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/hooks/useInstanceMetadata", () => ({
  useInstanceMetadata: (instanceId: number) => {
    mocks.metadataReads.push(instanceId)
    return mocks.empty
  },
}))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => mocks.empty }))
vi.mock("@/hooks/useInstanceTrackers", () => ({ useInstanceTrackers: () => mocks.empty }))
vi.mock("@/hooks/useIndexerTrackerDomains", () => ({ useIndexerTrackerDomains: () => mocks.empty }))
vi.mock("@/hooks/useTrackerCustomizations", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useTrackerCustomizations")>(),
  useTrackerCustomizations: () => mocks.empty,
}))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.empty }))
vi.mock("@/lib/api", () => ({
  api: {
    listExternalPrograms: () => Promise.resolve([]),
    listNotificationTargets: () => Promise.resolve([]),
    previewGlobalAutomation: (instanceId: number) => {
      mocks.previews.push(instanceId)
      return Promise.resolve({ totalMatches: 0, examples: [] })
    },
    dryRunGlobalAutomation: (instanceId: number) => {
      mocks.dryRuns.push(instanceId)
      return Promise.resolve({ status: "dry-run-completed", activities: [] })
    },
    createGlobalAutomation: (payload: AutomationInput) => {
      mocks.creates.push(payload)
      return Promise.resolve({})
    },
    checkGlobalAutomation: (payload: AutomationInput) => {
      mocks.checks.push(payload)
      return Promise.resolve(mocks.check)
    },
    validateAutomationRegex: (instanceId: number) => {
      mocks.regexChecks.push(instanceId)
      return Promise.resolve({ valid: true, errors: [] })
    },
    previewAutomation: () => Promise.reject(new Error("instance preview")),
    dryRunAutomation: () => Promise.reject(new Error("instance dry run")),
    createAutomation: () => Promise.reject(new Error("instance create")),
  },
}))

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView")
  mocks.metadataReads = []
  mocks.previews = []
  mocks.dryRuns = []
  mocks.creates = []
  mocks.checks = []
  mocks.regexChecks = []
  mocks.check = { willNotRunOn: [] }
})

const unregisteredDelete: AutomationRule = {
  id: 7,
  name: "Remove unregistered",
  trackerPattern: "*",
  enabled: false,
  dryRun: false,
  notify: true,
  sortOrder: 1,
  conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field: "IS_UNREGISTERED", operator: "EQUAL", value: "true" } } },
}

const pauseRule: AutomationRule = { ...unregisteredDelete, name: "Pause all", conditions: { schemaVersion: "1", pause: { enabled: true } } }

function renderEditor(scope: WorkflowScope, rule: AutomationRule | null, startInstanceId?: number) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <TooltipProvider>
        <WorkflowDialog open onOpenChange={() => {}} scope={scope} startInstanceId={startInstanceId} rule={rule} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function pickOn(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "On:" }), { key: "Enter" })
  fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" })
}

async function addActionOptions() {
  fireEvent.keyDown(screen.getByText("Add action"), { key: "ArrowDown" })
  const options = await screen.findAllByRole("option")
  return options.map(option => option.textContent)
}

describe("WorkflowDialog for a Global rule", () => {
  it("runs Preview, Dry run and suggestions on the instance picked under On", async () => {
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)

    await waitFor(() => expect(mocks.previews).toEqual([1]))
    expect(mocks.metadataReads.filter(id => id !== 0).at(-1)).toBe(1)
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    await waitFor(() => expect(mocks.dryRuns).toEqual([1]))

    await pickOn("spare")

    await waitFor(() => expect(mocks.previews).toEqual([1, 2]))
    expect(mocks.metadataReads.filter(id => id !== 0).at(-1)).toBe(2)
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    await waitFor(() => expect(mocks.dryRuns).toEqual([1, 2]))
  })

  it("lets the confirm of Save pick the instance that it previews", async () => {
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)
    await waitFor(() => expect(mocks.previews).toEqual([1]))

    fireEvent.click(screen.getByRole("switch", { name: "Enabled" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    const confirm = await screen.findByRole("alertdialog", {}, { timeout: 3000 })
    expect(mocks.regexChecks).toEqual([1])
    expect(within(confirm).getByRole("combobox", { name: "On:" }).textContent).toBe("main")
    await waitFor(() => expect(mocks.previews).toEqual([1, 1]))

    fireEvent.keyDown(within(confirm).getByRole("combobox", { name: "On:" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "spare" }), { key: "Enter" })

    await waitFor(() => expect(mocks.previews).toEqual([1, 1, 2, 2]))
    expect(within(await screen.findByRole("alertdialog", {}, { timeout: 3000 })).getByRole("combobox", { name: "On:" }).textContent).toBe("spare")
  })

  it("saves a new rule through the Global route", async () => {
    renderEditor(GLOBAL_SCOPE, null, 2)

    expect(screen.getByRole("heading", { name: "Add Global Workflow" })).toBeTruthy()
    expect(within(screen.getByRole("combobox", { name: "On:" })).getByText("spare")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pause everywhere" } })
    fireEvent.keyDown(screen.getByText("Select an action..."), { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Pause" }))
    fireEvent.click(screen.getByRole("switch", { name: "All trackers" }))
    const enabled = screen.getByRole("switch", { name: "Enabled" })
    if (enabled.getAttribute("aria-checked") === "true") fireEvent.click(enabled)
    fireEvent.click(screen.getByRole("button", { name: "Create" }))

    await waitFor(() => expect(mocks.creates).toHaveLength(1))
    expect(mocks.creates[0]).toMatchObject({ name: "Pause everywhere", enabled: false })
  })

  it("offers no Export to instance and no Transfer to instance", async () => {
    renderEditor(GLOBAL_SCOPE, pauseRule, 1)
    const options = await addActionOptions()

    expect(options).toContain("Resume")
    expect(options).not.toContain("Export to instance")
    expect(options).not.toContain("Transfer to instance")
  })

  it("still offers Export to instance and Transfer to instance on an instance rule", async () => {
    renderEditor(instanceScope(1), pauseRule)
    const options = await addActionOptions()

    expect(options).toContain("Export to instance")
    expect(options).toContain("Transfer to instance")
    expect(screen.queryByRole("combobox", { name: "On:" })).toBeNull()
  })

  it("names the instances where the drafted rule will not run, and why", async () => {
    mocks.check = { willNotRunOn: [{ instanceId: 2, instanceName: "spare", field: "IS_UNREGISTERED", requires: "qBittorrent 5.1+" }] }
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)

    const list = await screen.findByRole("list", { name: "Where this workflow won't run" })
    expect(within(list).getByRole("listitem").textContent).toBe("spare: \"Unregistered\" needs qBittorrent 5.1+.")
    expect(mocks.checks.at(-1)?.conditions.delete?.enabled).toBe(true)
  })

  it("shows no warning when the rule runs on every instance", async () => {
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)

    await waitFor(() => expect(mocks.checks).toHaveLength(1))
    expect(screen.queryByRole("list", { name: "Where this workflow won't run" })).toBeNull()
  })
})

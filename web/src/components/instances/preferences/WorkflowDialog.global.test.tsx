/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { testWorkflowConfirmation } from "@/test/workflow-confirmation"
import { testGlobalSelection } from "@/test/workflow-selection"
import { GLOBAL_SCOPE, instanceScope, type WorkflowScope } from "@/lib/workflow-scope"
import type { AutomationActivity, AutomationInput, AutomationPreviewInput, AutomationRule, GlobalCheckResult } from "@/types"

import { WorkflowDialog } from "./WorkflowDialog"

type PreviewPage = (instanceId: number, offset: number, payload: AutomationPreviewInput, signal?: AbortSignal) => Promise<unknown>

const mocks = vi.hoisted(() => ({
  selectionEnabled: false,
  choiceReads: 0,
  saves: [] as AutomationInput[],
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
  previewPage: ((): PreviewPage => () => Promise.resolve({ totalMatches: 0, examples: [] }))(),
  regexCheck: (): Promise<unknown> => Promise.resolve({ valid: true, errors: [] }),
  dryRunActivities: {} as Record<number, AutomationActivity[]>,
}))

vi.mock("@/hooks/useExperimentalFeature", () => ({ useExperimentalFeature: () => mocks.selectionEnabled }))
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
    listGlobalInstances: () => {
      mocks.choiceReads++
      return Promise.resolve(mocks.instances.instances.map(instance => ({ ...instance, instanceId: instance.id, key: String(instance.id) })))
    },
    updateGlobalAutomation: (id: number, payload: AutomationInput) => {
      mocks.saves.push(payload)
      return Promise.resolve({ id, ...payload })
    },
    listExternalPrograms: () => Promise.resolve([]),
    listNotificationTargets: () => Promise.resolve([]),
    previewGlobalAutomation: (instanceId: number, payload: AutomationPreviewInput, signal?: AbortSignal) => {
      mocks.previews.push(instanceId)
      return mocks.previewPage(instanceId, payload.previewOffset ?? 0, payload, signal)
    },
    dryRunGlobalAutomation: (instanceId: number) => {
      mocks.dryRuns.push(instanceId)
      return Promise.resolve({ status: "dry-run-completed", activities: mocks.dryRunActivities[instanceId] ?? [] })
    },
    getAutomationActivityRun: (instanceId: number) => instanceId === 1
      ? Promise.resolve({ total: 1, items: [{ hash: "a1", name: "Paused.Show.S01" }] })
      : Promise.reject(new Error("activity not found")),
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
      return mocks.regexCheck()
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
  for (const instance of mocks.instances.instances) instance.isActive = true
  mocks.selectionEnabled = false
  mocks.choiceReads = 0
  mocks.saves = []
  mocks.metadataReads = []
  mocks.previews = []
  mocks.dryRuns = []
  mocks.creates = []
  mocks.checks = []
  mocks.regexChecks = []
  mocks.check = { willNotRunOn: [] }
  mocks.previewPage = () => Promise.resolve({ totalMatches: 0, examples: [] })
  mocks.regexCheck = () => Promise.resolve({ valid: true, errors: [] })
  mocks.dryRunActivities = {}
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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const editor = () => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkflowDialog open onOpenChange={() => {}} scope={scope} startInstanceId={startInstanceId} rule={rule} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const view = render(editor())
  return { ...view, refresh: () => view.rerender(editor()) }
}

async function pickOn(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Instance for preview, dry run and suggestions:" }), { key: "Enter" })
  fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" })
}

function example(name: string) {
  return { name, hash: name, size: 1, ratio: 1, seedingTime: 0, tracker: "tracker.example", category: "", tags: "", state: "stalledUP", addedOn: 0, uploaded: 0, downloaded: 0, numSeeds: 0, numComplete: 0, numLeechs: 0, numIncomplete: 0, progress: 1, availability: 1, timeActive: 0, lastActivity: 0, completionOn: 0, totalSize: 1 }
}

function dryRunLine(count: number): AutomationActivity {
  return { id: 9, instanceId: 1, hash: "", torrentName: "", action: "paused", outcome: "success", createdAt: "2026-12-03T12:00:00Z", details: { count } }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function openSaveConfirm() {
  fireEvent.click(screen.getByRole("switch", { name: "Enabled" }))
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
}

async function addActionOptions() {
  fireEvent.keyDown(screen.getByText("Add action"), { key: "ArrowDown" })
  const options = await screen.findAllByRole("option")
  return options.map(option => option.textContent)
}

describe("WorkflowDialog for a Global rule", () => {
  testWorkflowConfirmation("Save Rule", async (conditions, preview) => {
    mocks.previewPage = (id, _, input, signal) => input.previewLimit === 5 ? Promise.resolve({ totalMatches: 0, examples: [] }) : preview(id, input, signal)
    renderEditor(GLOBAL_SCOPE, { ...unregisteredDelete, conditions }, 1)
    openSaveConfirm()
    return screen.findByRole("alertdialog", {}, { timeout: 3000 })
  })

  testGlobalSelection(mocks, (instanceSelection, { enabled = false, active = true } = {}) => {
    mocks.selectionEnabled = true
    mocks.instances.instances[0].isActive = active
    return renderEditor(GLOBAL_SCOPE, { ...pauseRule, enabled, instanceSelection }, 1)
  })

  it("keeps a removed instance separate from a replacement and discards a pending preview on exclusion", async () => {
    mocks.selectionEnabled = true
    const pending = deferred<unknown>()
    mocks.previewPage = id => id === 1 ? pending.promise : Promise.resolve({ totalMatches: 1, examples: [example("Spare.Show.S01")] })
    renderEditor(GLOBAL_SCOPE, { ...unregisteredDelete, instanceSelection: { mode: "except", instances: [{ key: "old", name: "main", missing: true }] } }, 1)
    await waitFor(() => expect(mocks.previews).toEqual([1]), { timeout: 3000 })
    fireEvent.click(screen.getByRole("checkbox", { name: "main (missing)" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "main" }))
    expect(await screen.findByText("Spare.Show.S01", {}, { timeout: 3000 })).toBeTruthy()
    await act(async () => pending.resolve({ totalMatches: 1, examples: [example("Old.Show.S01")] }))
    expect(screen.queryByText("Old.Show.S01")).toBeNull()
    expect(screen.getByRole("combobox", { name: "Preview on" }).textContent).toBe("spare")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves[0]?.instanceSelection).toEqual({ mode: "except", instances: [{ key: "1", name: "main" }] }))
  })

  it("shows Preview and Dry run of the instance picked under On, and reads its suggestions", async () => {
    const sparePreview = deferred<unknown>()
    mocks.previewPage = instanceId => instanceId === 1 ? Promise.resolve({ totalMatches: 1, examples: [example("Main.Show.S01")] }) : sparePreview.promise
    mocks.dryRunActivities = { 1: [dryRunLine(2)], 2: [dryRunLine(5)] }
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)

    expect(await screen.findByText("Main.Show.S01", {}, { timeout: 3000 })).toBeTruthy()
    expect(mocks.metadataReads.filter(id => id !== 0).at(-1)).toBe(1)
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    expect(await screen.findByText("Summary entries: 1. Planned operations: 2.")).toBeTruthy()

    await pickOn("spare")

    expect(screen.queryByText("Main.Show.S01")).toBeNull()
    expect(mocks.metadataReads.filter(id => id !== 0).at(-1)).toBe(2)
    await act(async () => sparePreview.resolve({ totalMatches: 1, examples: [example("Spare.Show.S01")] }))
    expect(await screen.findByText("Spare.Show.S01", {}, { timeout: 3000 })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    expect(await screen.findByText("Summary entries: 1. Planned operations: 5.")).toBeTruthy()
  })

  it("switches the Save preview manually and dismisses it on automatic fallback", async () => {
    mocks.selectionEnabled = true
    const editor = renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)
    await waitFor(() => expect(mocks.previews).toEqual([1]))

    openSaveConfirm()
    const confirm = await screen.findByRole("alertdialog", {}, { timeout: 3000 })
    expect(mocks.regexChecks).toEqual([1])
    expect(within(confirm).getByRole("combobox", { name: "On:" }).textContent).toBe("main")
    await waitFor(() => expect(mocks.previews).toEqual([1, 1]))

    fireEvent.keyDown(within(confirm).getByRole("combobox", { name: "On:" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "spare" }), { key: "Enter" })

    await waitFor(() => expect(mocks.previews).toEqual([1, 1, 2, 2]))
    expect(within(confirm).getByRole("combobox", { name: "On:" }).textContent).toBe("spare")

    mocks.instances.instances = mocks.instances.instances.map(i => ({ ...i, isActive: i.id === 1 }))
    editor.refresh()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByRole("combobox", { name: "Preview on" }).textContent).toBe("main")
  })

  it("saves a new rule through the Global route", async () => {
    renderEditor(GLOBAL_SCOPE, null, 2)

    expect(screen.getByRole("heading", { name: "Add Global Workflow" })).toBeTruthy()
    expect(within(screen.getByRole("combobox", { name: "Instance for preview, dry run and suggestions:" })).getByText("spare")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pause everywhere" } })
    fireEvent.keyDown(screen.getByText("Select an action..."), { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Pause" }))
    fireEvent.click(screen.getByRole("switch", { name: "All trackers" }))
    const enabled = screen.getByRole("switch", { name: "Enabled" })
    if (enabled.getAttribute("aria-checked") === "true") fireEvent.click(enabled)
    fireEvent.click(screen.getByRole("button", { name: "Create" }))

    await waitFor(() => expect(mocks.creates).toHaveLength(1))
    expect(mocks.choiceReads).toBe(0)
    expect(screen.queryByRole("combobox", { name: "Instances" })).toBeNull()
    expect(mocks.creates[0]).toMatchObject({ name: "Pause everywhere", enabled: false })
    await waitFor(() => expect(mocks.checks.length).toBeGreaterThan(0))
    expect(screen.queryByRole("list", { name: "Where this workflow won't run" })).toBeNull()
  })

  it("offers Export to instance and Transfer to instance on an instance rule only", async () => {
    const global = renderEditor(GLOBAL_SCOPE, pauseRule, 1)
    const globalOptions = await addActionOptions()
    expect(globalOptions).toContain("Resume")
    expect(globalOptions).not.toContain("Export to instance")
    expect(globalOptions).not.toContain("Transfer to instance")
    global.unmount()

    renderEditor(instanceScope(1), pauseRule)
    const instanceOptions = await addActionOptions()
    expect(instanceOptions).toContain("Export to instance")
    expect(instanceOptions).toContain("Transfer to instance")
    expect(screen.queryByRole("combobox", { name: "Instance for preview, dry run and suggestions:" })).toBeNull()
  })

  it("names the instances where the drafted rule will not run, and why", async () => {
    mocks.check = { willNotRunOn: [
      { instanceId: 2, instanceName: "spare", field: "IS_UNREGISTERED", requires: "qBittorrent 5.1+" },
      { instanceId: 3, instanceName: "remote", field: "includeHardlinks", requires: "local filesystem access" },
      { instanceId: 4, instanceName: "archive", excluded: true, field: "", requires: "" },
    ] }
    const instanceSelection = { mode: "except" as const, instances: [{ key: "archive-key" }] }
    renderEditor(GLOBAL_SCOPE, { ...unregisteredDelete, instanceSelection }, 1)

    const list = await screen.findByRole("list", { name: "Where this workflow won't run" })
    expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "spare: \"Unregistered\" needs qBittorrent 5.1+.",
      "remote: \"Include hardlinked copies\" needs local filesystem access.",
      "archive: Excluded",
    ])
    expect(mocks.checks.at(-1)?.instanceSelection).toEqual(instanceSelection)
    expect(mocks.checks.at(-1)?.conditions.delete?.enabled).toBe(true)
  })

  it("keeps a late Load more page of the old instance out of the preview after a switch of On", async () => {
    const lateMainPage = deferred<unknown>()
    mocks.previewPage = (instanceId, offset) => {
      if (instanceId === 2) return Promise.resolve({ totalMatches: 40, examples: [example("Spare.Show.S01")] })
      if (offset > 0) return lateMainPage.promise
      return Promise.resolve({ totalMatches: 40, examples: [example("Main.Show.S01")] })
    }
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)
    await waitFor(() => expect(mocks.previews).toEqual([1]))
    openSaveConfirm()
    const confirm = await screen.findByRole("alertdialog", {}, { timeout: 3000 })
    fireEvent.click(await within(confirm).findByRole("button", { name: "Load more" }, { timeout: 3000 }))

    fireEvent.keyDown(within(confirm).getByRole("combobox", { name: "On:" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "spare" }), { key: "Enter" })
    expect(await within(confirm).findByText("Spare.Show.S01", {}, { timeout: 3000 })).toBeTruthy()
    await act(async () => lateMainPage.resolve({ totalMatches: 40, examples: [example("Main.Show.S02")] }))
    await waitFor(() => expect(within(confirm).getByRole("button", { name: "Load more" }).hasAttribute("disabled")).toBe(false))

    expect(within(confirm).queryByText("Main.Show.S02")).toBeNull()
    expect(within(confirm).getByText("Spare.Show.S01")).toBeTruthy()
  })

  it("starts no preview when On changes while Save checks the regex", async () => {
    const regex = deferred<unknown>()
    mocks.regexCheck = () => regex.promise
    renderEditor(GLOBAL_SCOPE, unregisteredDelete, 1)
    await waitFor(() => expect(mocks.previews).toEqual([1]))
    openSaveConfirm()
    await waitFor(() => expect(mocks.regexChecks).toEqual([1]))

    await pickOn("spare")
    await waitFor(() => expect(mocks.previews).toEqual([1, 2]))
    await act(async () => regex.resolve({ valid: true, errors: [] }))

    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(mocks.previews).toEqual([1, 2])
  })

  it("opens the items of a dry run from the instance it ran on, after a switch of On", async () => {
    mocks.dryRunActivities = { 1: [dryRunLine(2)] }
    renderEditor(GLOBAL_SCOPE, pauseRule, 1)
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    const viewItems = await screen.findByRole("button", { name: "View items" })

    await pickOn("spare")
    fireEvent.click(viewItems)

    expect(await within(await screen.findByRole("dialog", { name: /run/ })).findByText("Paused.Show.S01")).toBeTruthy()
  })

  it("offers hardlink signature grouping, which a Global rule cannot save, on an instance rule only", () => {
    const grouped: AutomationRule = { ...unregisteredDelete, conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field: "GROUP_SIZE", operator: "GREATER_THAN", value: "1", groupId: "cross_seed_content_path" } } } }
    const global = renderEditor(GLOBAL_SCOPE, grouped, 1)
    fireEvent.click(screen.getByRole("button", { name: "Built-in groups (4)" }))
    expect(screen.getAllByText("Cross-seed (content path)").length).toBeGreaterThan(0)
    expect(screen.queryByText("Hardlink signature")).toBeNull()
    global.unmount()

    renderEditor(instanceScope(1), grouped)
    fireEvent.click(screen.getByRole("button", { name: "Built-in groups (5)" }))
    expect(screen.getAllByText("Hardlink signature").length).toBeGreaterThan(0)
  })

  it("names the keys of a custom group by their field labels, and leaves the hardlink key out of a Global rule", async () => {
    const grouped: AutomationRule = { ...unregisteredDelete, conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field: "GROUP_SIZE", operator: "GREATER_THAN", value: "1", groupId: "cross_seed_content_path" } } } }
    const keysOf = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add custom group" }))
      const panel = await screen.findByRole("region", { name: "Add custom group" })
      return within(panel).getAllByRole("checkbox").map(box => box.closest("label")?.textContent)
    }

    const global = renderEditor(GLOBAL_SCOPE, grouped, 1)
    expect(await keysOf()).toEqual(["Content Path", "Save Path", "Effective Name", "Content Type", "Tracker", "Source (RLS)", "Resolution (RLS)", "Codec (RLS)", "HDR (RLS)", "Audio (RLS)", "Channels (RLS)", "Group (RLS)"])
    global.unmount()

    renderEditor(instanceScope(1), grouped)
    expect((await keysOf()).at(-1)).toBe("Hardlink signature")
  })
})

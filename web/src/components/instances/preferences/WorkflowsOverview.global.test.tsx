/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { testWorkflowConfirmation } from "@/test/workflow-confirmation"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { AutomationInput, AutomationPreviewInput, AutomationPreviewResult, GlobalAutomation, GlobalRunResult } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  selectionEnabled: false,
  instances: {
    instances: [
      { id: 1, name: "main", isActive: true },
      { id: 2, name: "spare", isActive: true },
    ],
  },
  trackerData: { data: undefined },
  globalRules: [] as GlobalAutomation[],
  previews: [] as number[],
  preview: null as ((instanceId: number, payload: AutomationPreviewInput, signal?: AbortSignal) => Promise<AutomationPreviewResult>) | null,
  updates: [] as { ruleId: number; payload: AutomationInput }[],
  dryRuns: [] as { instanceId: number; payload: AutomationInput }[],
  runResult: { instances: [] } as GlobalRunResult,
  runGate: Promise.resolve(),
  dryRunGate: Promise.resolve(),
}))

vi.mock("@/hooks/useExperimentalFeature", () => ({ useExperimentalFeature: () => mocks.selectionEnabled }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, search, children }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={`${to}?${new URLSearchParams(search)}`}>{children}</a>
  ),
}))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/components/ui/json-editor", () => ({ JsonEditor: () => null, preloadJsonEditor: () => Promise.resolve() }))
vi.mock("@/lib/api", () => ({
  api: {
    listAutomations: () => Promise.resolve([]),
    getAutomationActivity: () => Promise.resolve([]),
    getPendingDeletes: () => Promise.resolve({ rules: [] }),
    listGlobalAutomations: () => {
      return Promise.resolve(mocks.globalRules)
    },
    previewGlobalAutomation: (instanceId: number, payload: AutomationPreviewInput, signal?: AbortSignal) => {
      mocks.previews.push(instanceId)
      return mocks.preview?.(instanceId, payload, signal) ?? Promise.resolve({ totalMatches: 0, examples: [] })
    },
    updateGlobalAutomation: (ruleId: number, payload: AutomationInput) => {
      const unknown = Object.keys(payload).find(key => !["name", "trackerPattern", "conditions", "freeSpaceSource", "sortingConfig", "enabled", "dryRun", "notify", "sortOrder", "intervalSeconds"].includes(key))
      if (unknown) return Promise.reject(new Error(`${unknown}: unknown key`))
      mocks.updates.push({ ruleId, payload })
      mocks.globalRules = mocks.globalRules.map(rule => rule.id === ruleId ? { ...rule, ...payload } : rule)
      return Promise.resolve({ ...mocks.globalRules[0], ...payload })
    },
    dryRunGlobalAutomation: (instanceId: number, payload: AutomationInput) => {
      mocks.dryRuns.push({ instanceId, payload })
      return mocks.dryRunGate.then(() => ({ status: "dry-run-completed", activities: [] }))
    },
    getAutomationActivityRun: () => Promise.resolve({ total: 0, items: [] }),
    applyGlobalAutomationNow: () => mocks.runGate.then(() => mocks.runResult),
  },
}))

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView")
  mocks.instances.instances = mocks.instances.instances.slice(0, 2)
  mocks.selectionEnabled = false
  mocks.globalRules = []
  mocks.previews = []
  mocks.preview = null
  mocks.updates = []
  mocks.dryRuns = []
  mocks.runResult = { instances: [] }
  mocks.runGate = Promise.resolve()
  mocks.dryRunGate = Promise.resolve()
})

function globalRule(id: number, name: string, extra: Partial<GlobalAutomation> = {}): GlobalAutomation {
  return { id, name, trackerPattern: "*", enabled: true, dryRun: false, notify: true, sortOrder: id, conditions: { schemaVersion: "1" }, willNotRunOn: [], ...extra }
}

const deleteRule = globalRule(7, "Remove unregistered", {
  enabled: false,
  conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field: "IS_UNREGISTERED", operator: "EQUAL", value: "true" } } },
  willNotRunOn: [{ instanceId: 1, instanceName: "main", field: "IS_UNREGISTERED", requires: "qBittorrent 5.1+" }],
})

function renderOverview() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function previewRow(name: string) {
  return {
    name, hash: name, size: 1, ratio: 1, seedingTime: 1, tracker: "tracker.example", category: "", tags: "", state: "stalledUP", addedOn: 1,
    uploaded: 0, downloaded: 0, numSeeds: 0, numComplete: 0, numLeechs: 0, numIncomplete: 0, progress: 1, availability: 0,
    timeActive: 0, lastActivity: 0, completionOn: 0, totalSize: 1,
  }
}

async function openGlobalRow() {
  fireEvent.click(await screen.findByRole("button", { name: /^Global/ }))
}

async function openRuleMenu(name: string) {
  fireEvent.keyDown(await screen.findByRole("button", { name: `Actions for ${name}` }), { key: "Enter" })
  return screen.findByRole("menu")
}

async function pickInstance(container: HTMLElement, name: string) {
  fireEvent.keyDown(within(container).getByRole("combobox", { name: "On:" }), { key: "Enter" })
  fireEvent.keyDown(await screen.findByRole("option", { name: new RegExp(`^${name}`) }), { key: "Enter" })
}

describe("WorkflowsOverview Global row", () => {
  testWorkflowConfirmation("Enable Rule", async (conditions, preview) => {
    mocks.globalRules = [{ ...deleteRule, conditions, willNotRunOn: [] }]
    mocks.preview = preview
    renderOverview()
    await openGlobalRow()
    fireEvent.click(await screen.findByRole("switch"))
    return screen.findByRole("alertdialog", {}, { timeout: 3000 })
  })

  it("puts the Global row first with the count of Global rules that are turned on", async () => {
    mocks.globalRules = [globalRule(1, "On rule"), globalRule(2, "Off rule", { enabled: false })]
    renderOverview()

    const row = await screen.findByRole("button", { name: /^Global/ })
    await within(row).findByText("1/2 active")
    const rows = screen.getAllByRole("button", { name: /^(Global|main|spare)/ })
    expect(rows.map(button => button.textContent?.split(/\d/)[0])).toEqual(["Global", "main", "spare"])
  })

  it("opens no row before the saved open rows arrive from the server", async () => {
    _resetClientSettingsForTests()
    mocks.globalRules = [globalRule(1, "Everywhere")]
    renderOverview()
    await openGlobalRow()

    expect(screen.queryByText("Everywhere")).toBeNull()
    act(() => seedAndMarkReady({}))
    await openGlobalRow()
    expect(await screen.findByText("Everywhere")).toBeTruthy()
  })

  it("summarizes exclusions separately and omits excluded targets from enablement and Dry run", async () => {
    mocks.selectionEnabled = true
    mocks.globalRules = [{
      ...deleteRule,
      instanceSelection: { mode: "except", instances: [{ key: "a", name: "main" }] },
      willNotRunOn: [{ instanceId: 1, instanceName: "main", excluded: true, field: "", requires: "" }],
    }]
    renderOverview()
    await openGlobalRow()
    expect(await screen.findByText("All except main")).toBeTruthy()
    expect(screen.queryByText("Won't run on main")).toBeNull()
    for (const enable of [false, true]) {
      if (enable) fireEvent.click(screen.getByRole("switch"))
      else fireEvent.click(within(await openRuleMenu(deleteRule.name)).getByRole("menuitem", { name: "Run dry-run now" }))
      const dialog = await screen.findByRole("alertdialog", {}, { timeout: 3000 })
      const picker = within(dialog).getByRole("combobox", { name: "On:" })
      expect(picker.textContent).toBe("spare")
      fireEvent.keyDown(picker, { key: "Enter" })
      const option = await screen.findByRole("option", { name: "spare" })
      expect(screen.queryByRole("option", { name: "main" })).toBeNull()
      fireEvent.keyDown(option, { key: "Enter" })
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    }
    expect(mocks.previews).toEqual([2])
  })

  it("names the instances where a Global rule will not run", async () => {
    mocks.globalRules = [deleteRule]
    renderOverview()
    await openGlobalRow()

    expect(await screen.findByText("Won't run on main")).toBeTruthy()
  })

  it("offers no Copy to and no Move to Global in the menu of a Global rule", async () => {
    mocks.globalRules = [globalRule(1, "Everywhere")]
    renderOverview()
    await openGlobalRow()

    const menu = await openRuleMenu("Everywhere")
    expect(within(menu).getAllByRole("menuitem").map(item => item.textContent)).toEqual([
      "Run dry-run now",
      "Run now…",
      "Duplicate",
      "Edit as JSON…",
      "Copy as JSON",
      "Delete…",
    ])
  })

  it("asks for the instance when a Global rule turns on, and previews on the instance picked", async () => {
    mocks.globalRules = [deleteRule]
    renderOverview()
    await openGlobalRow()

    fireEvent.click(await screen.findByRole("switch"))
    const dialog = await screen.findByRole("alertdialog", { name: "Enable Delete Rule" }, { timeout: 3000 })
    expect(within(dialog).getByRole("combobox", { name: "On:" }).textContent).toBe("spare")
    expect(mocks.previews).toEqual([2])

    await pickInstance(dialog, "main")
    const switched = await screen.findByRole("alertdialog", { name: "Enable Delete Rule" }, { timeout: 3000 })
    expect(within(switched).getByRole("combobox", { name: "On:" }).textContent).toBe("main (won't run here)")
    expect(mocks.previews).toEqual([2, 1])

    fireEvent.click(within(switched).getByRole("button", { name: "Enable Rule" }))
    await waitFor(() => expect(mocks.updates).toEqual([{ ruleId: 7, payload: expect.objectContaining({ name: "Remove unregistered", enabled: true }) }]))
  })

  it("turns a Global rule off with the switch", async () => {
    mocks.globalRules = [{ ...deleteRule, enabled: true }]
    renderOverview()
    await openGlobalRow()

    const toggle = await screen.findByRole("switch")
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(toggle)

    await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false"))
    expect(screen.getByRole("button", { name: /^Global/ }).textContent).toContain("0/1 active")
  })

  it("keeps the rows of an earlier request out of the preview of the instance picked next, and after a switch back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const settle = () => act(() => vi.advanceTimersByTimeAsync(1100))
    mocks.globalRules = [deleteRule]
    let releaseMore = () => {}
    mocks.preview = (instanceId, payload) => {
      if (instanceId === 1) return Promise.resolve({ totalMatches: 1, examples: [previewRow("main-first")] })
      if (payload.previewOffset === 0) return Promise.resolve({ totalMatches: 2, examples: [previewRow("spare-first")] })
      return new Promise(resolve => {
        releaseMore = () => resolve({ totalMatches: 2, examples: [previewRow("spare-second")] })
      })
    }
    renderOverview()
    await openGlobalRow()

    fireEvent.click(await screen.findByRole("switch"))
    await settle()
    const dialog = await screen.findByRole("alertdialog", { name: "Enable Delete Rule" })
    fireEvent.click(await within(dialog).findByRole("button", { name: "Load more" }))
    await pickInstance(dialog, "main")
    await settle()
    const switched = await screen.findByRole("alertdialog", { name: "Enable Delete Rule" })
    await within(switched).findByText("main-first")
    await pickInstance(switched, "spare")
    await settle()
    const back = await screen.findByRole("alertdialog", { name: "Enable Delete Rule" })
    await within(back).findByText("spare-first")
    await act(async () => releaseMore())

    expect(within(back).queryByText("spare-second")).toBeNull()
    expect(within(back).getByText("spare-first")).toBeTruthy()
  })

  it("says why no Global workflow can be added while every instance is turned off, and links to the instance settings", async () => {
    const active = mocks.instances.instances
    onTestFinished(() => {
      mocks.instances.instances = active
    })
    mocks.instances.instances = active.map(instance => ({ ...instance, isActive: false }))
    renderOverview()

    expect(await screen.findByText("Every instance is turned off. Turn one on in Settings to run its workflows.")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open instance settings" }).getAttribute("href")).toBe("/settings?tab=instances")
    await openGlobalRow()
    expect((await screen.findByRole("button", { name: "Add Global workflow" })).hasAttribute("disabled")).toBe(true)
  })

  it("asks for the instance before a Dry run of a Global rule", async () => {
    mocks.globalRules = [deleteRule]
    renderOverview()
    await openGlobalRow()

    const menu = await openRuleMenu("Remove unregistered")
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Run dry-run now" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Dry run \"Remove unregistered\"?" })
    await pickInstance(dialog, "main")
    fireEvent.click(within(dialog).getByRole("button", { name: "Dry run" }))

    await waitFor(() => expect(mocks.dryRuns).toEqual([{ instanceId: 1, payload: expect.objectContaining({ name: "Remove unregistered", dryRun: true }) }]))
  })

  it("marks a Global rule Running during its dry run, and offers no second run until it ends", async () => {
    mocks.globalRules = [deleteRule]
    let finishDryRun = () => {}
    mocks.dryRunGate = new Promise<void>(resolve => {
      finishDryRun = resolve
    })
    renderOverview()
    await openGlobalRow()

    fireEvent.click(within(await openRuleMenu("Remove unregistered")).getByRole("menuitem", { name: "Run dry-run now" }))
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Dry run \"Remove unregistered\"?" })).getByRole("button", { name: "Dry run" }))

    expect(await screen.findByText("Running")).toBeTruthy()
    const menu = await openRuleMenu("Remove unregistered")
    expect(within(menu).getByRole("menuitem", { name: "Run dry-run now" }).getAttribute("aria-disabled")).toBe("true")
    expect(within(menu).getByRole("menuitem", { name: "Run now…" }).getAttribute("aria-disabled")).toBe("true")
    fireEvent.keyDown(menu, { key: "Escape" })

    await act(async () => finishDryRun())
    await waitFor(() => expect(screen.queryByText("Running")).toBeNull())
    expect(mocks.dryRuns).toHaveLength(1)
  })

  it("opens what Run now did on an instance from its line of the result", async () => {
    mocks.globalRules = [globalRule(1, "Everywhere")]
    mocks.runResult = { instances: [
      { instanceId: 2, instanceName: "spare", status: "ran", activities: [{ id: 5, instanceId: 2, hash: "", action: "tags_changed", outcome: "success", createdAt: "2026-12-03T12:00:00Z" }] },
    ] }
    renderOverview()
    await openGlobalRow()

    fireEvent.click(within(await openRuleMenu("Everywhere")).getByRole("menuitem", { name: "Run now…" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Run \"Everywhere\" on every instance now?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Run now" }))
    const result = await screen.findByRole("list", { name: "Result for each instance" })
    fireEvent.click(within(result).getByRole("button", { name: "Show result" }))

    expect(await screen.findByRole("dialog", { name: /run$/ })).toBeTruthy()
  })

  it("shows one line for each instance after Run now", async () => {
    mocks.globalRules = [globalRule(1, "Everywhere")]
    mocks.instances.instances = [...mocks.instances.instances, { id: 3, name: "archive", isActive: true }]
    const activity = { id: 1, hash: "", createdAt: "2026-12-03T12:00:00Z" }
    mocks.runResult = {
      instances: [
        { instanceId: 1, instanceName: "main", status: "ran", activities: [] },
        { instanceId: 2, instanceName: "spare", status: "busy" },
        { instanceId: 3, instanceName: "archive", status: "failed", reason: "client healthcheck: dial tcp 127.0.0.1:18182: connection refused" },
        { instanceId: 4, instanceName: "mirror", status: "failed", reason: "An action failed on this instance.", activities: [{ ...activity, instanceId: 4, action: "tags_changed", outcome: "failed" }] },
        { instanceId: 5, instanceName: "legacy", status: "ran", activities: [{ ...activity, instanceId: 5, action: "rule_skipped", outcome: "skipped", details: { field: "HAS_MISSING_FILES", requires: "filesystem access" } }] },
      ],
    }
    renderOverview()
    await openGlobalRow()

    const menu = await openRuleMenu("Everywhere")
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Run now…" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Run \"Everywhere\" on every instance now?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Run now" }))

    const lines = within(await screen.findByRole("list", { name: "Result for each instance" })).getAllByRole("listitem")
    expect(lines.map(line => line.textContent)).toEqual([
      "mainRan",
      "spareBusyA run is in progress. Try again in a moment.",
      "archiveFailedqui could not run the rule on this instance. The qui log has the full error.",
      "mirrorFailedAn action failed on this instance. Its Recent Activity says which.",
      "legacySkippedDoes not run on this instance: Has Missing Files needs filesystem access.",
    ])
    expect(within(lines[2]).getByRole("button", { name: "Copy Full error" })).toBeTruthy()
    expect(within(lines[3]).queryByRole("button")).toBeNull()
    expect(within(dialog).getByText("Ran on 1 of 5 instances.")).toBeTruthy()
  })

  it("keeps Run now open on Escape until the answer comes", async () => {
    mocks.globalRules = [globalRule(1, "Everywhere")]
    mocks.runResult = { instances: [{ instanceId: 1, instanceName: "main", status: "ran", activities: [] }] }
    let finishRun = () => {}
    mocks.runGate = new Promise<void>(resolve => {
      finishRun = resolve
    })
    renderOverview()
    await openGlobalRow()

    const menu = await openRuleMenu("Everywhere")
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Run now…" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Run \"Everywhere\" on every instance now?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Run now" }))
    fireEvent.keyDown(await screen.findByRole("alertdialog", { name: "\"Everywhere\" on each instance" }), { key: "Escape" })
    await act(async () => finishRun())

    expect(await screen.findByRole("list", { name: "Result for each instance" })).toBeTruthy()
  })
})

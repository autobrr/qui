/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { WorkflowScope } from "@/lib/workflow-scope"
import type { Automation, AutomationActivity, AutomationRule, GlobalAutomation, MoveToGlobalResult, PendingDeleteList } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  instances: {
    instances: [
      { id: 1, name: "main", isActive: true },
      { id: 2, name: "spare", isActive: true },
    ],
  },
  trackerData: { data: undefined },
  features: [] as string[],
  instanceRules: [] as Automation[],
  globalRules: [] as GlobalAutomation[],
  activity: [] as AutomationActivity[],
  pending: { rules: [] } as PendingDeleteList,
  moves: [] as { instanceId: number; ruleId: number }[],
  moveResult: null as MoveToGlobalResult | null,
  moveError: null as Error | null,
  ruleReads: 0,
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/components/ui/json-editor", () => ({ JsonEditor: () => null, preloadJsonEditor: () => Promise.resolve() }))
vi.mock("./WorkflowDialog", () => ({
  WorkflowDialog: ({ open, scope, startInstanceId, rule }: { open: boolean; scope: WorkflowScope; startInstanceId?: number; rule: AutomationRule | null }) =>
    open ? <div role="dialog" aria-label={`editor ${scope.kind} on ${startInstanceId ?? "-"} for ${rule?.name ?? "new"}`} /> : null,
}))
vi.mock("@/lib/api", () => ({
  api: {
    getApplicationInfo: () => Promise.resolve({ experimentalFeatures: mocks.features }),
    listAutomations: (instanceId: number) => {
      mocks.ruleReads++
      return Promise.resolve(mocks.instanceRules.filter(rule => rule.instanceId === instanceId))
    },
    getAutomationActivity: (instanceId: number) => Promise.resolve(instanceId === 1 ? mocks.activity : []),
    getPendingDeletes: (instanceId: number) => Promise.resolve(instanceId === 1 ? mocks.pending : { rules: [] }),
    listGlobalAutomations: () => Promise.resolve(mocks.globalRules),
    moveAutomationToGlobal: (instanceId: number, ruleId: number) => {
      mocks.moves.push({ instanceId, ruleId })
      return mocks.moveError ? Promise.reject(mocks.moveError) : Promise.resolve(mocks.moveResult)
    },
  },
}))

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  mocks.features = []
  mocks.instanceRules = []
  mocks.globalRules = []
  mocks.activity = []
  mocks.pending = { rules: [] }
  mocks.moves = []
  mocks.moveResult = null
  mocks.moveError = null
  mocks.ruleReads = 0
})

const base = { trackerPattern: "*", enabled: true, dryRun: false, notify: true, conditions: { schemaVersion: "1" } }
const unregistered = { schemaVersion: "1", delete: { enabled: true, mode: "delete" as const, condition: { field: "IS_UNREGISTERED" as const, operator: "EQUAL" as const, value: "true" } } }

function instanceRule(id: number, instanceId: number, name: string): Automation {
  return { ...base, id, instanceId, name, sortOrder: id }
}

function globalRule(id: number, name: string, extra: Partial<GlobalAutomation> = {}): GlobalAutomation {
  return { ...base, id, name, sortOrder: id, willNotRunOn: [], ...extra }
}

function activity(id: number, ruleName: string, ruleGlobal: boolean): AutomationActivity {
  return { id, instanceId: 1, hash: `hash${id}`, torrentName: `Torrent ${id}`, action: "paused", ruleId: id, ruleName, ruleGlobal, outcome: "success", createdAt: "2026-12-03T12:00:00Z" }
}

function renderOverview() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function openRow(name: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }))
}

async function openRuleMenu(name: string) {
  fireEvent.keyDown(await screen.findByRole("button", { name: `Actions for ${name}` }), { key: "Enter" })
  return screen.findByRole("menu")
}

describe("WorkflowsOverview with workflowSharing off", () => {
  it("renders no Move to Global, no Add on a Global row and no Global wait", async () => {
    mocks.instanceRules = [instanceRule(3, 1, "Pause all")]
    mocks.globalRules = [globalRule(7, "Remove unregistered", { conditions: unregistered })]
    mocks.pending = { rules: [{ ruleId: 7, ruleName: "Remove unregistered", torrents: [{ hash: "abc", name: "x", tracker: "t", message: "m", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false }] }] }
    renderOverview()
    await openRow(/^main/)

    const menu = await openRuleMenu("Pause all")
    expect(within(menu).queryByRole("menuitem", { name: "Move to Global" })).toBeNull()
    expect(within(menu).getByRole("menuitem", { name: "Duplicate" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Global/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "Add Global workflow" })).toBeNull()
    expect(screen.queryByText(/Global workflows waiting to delete torrents here/)).toBeNull()
    expect(screen.queryByRole("button", { name: /\(Global\)/ })).toBeNull()
  })
})

describe("WorkflowsOverview Global editing", () => {
  it("opens the Global editor from Add on the empty Global row, on the first instance", async () => {
    mocks.features = ["workflowSharing"]
    renderOverview()
    await openRow(/^Global/)

    fireEvent.click(await screen.findByRole("button", { name: "Add Global workflow" }))

    expect(await screen.findByRole("dialog", { name: "editor global on 1 for new" })).toBeTruthy()
  })

  it("opens the Global editor from the pencil, on the first instance where the rule runs", async () => {
    mocks.features = ["workflowSharing"]
    mocks.globalRules = [globalRule(7, "Remove unregistered", { willNotRunOn: [{ instanceId: 1, instanceName: "main", field: "IS_UNREGISTERED", requires: "qBittorrent 5.1+" }] })]
    renderOverview()
    await openRow(/^Global/)

    fireEvent.click(await screen.findByRole("button", { name: "Edit Remove unregistered" }))

    expect(await screen.findByRole("dialog", { name: "editor global on 2 for Remove unregistered" })).toBeTruthy()
  })

  it("moves an instance rule to Global and names the rules with the same name on other instances", async () => {
    mocks.features = ["workflowSharing"]
    mocks.instanceRules = [instanceRule(3, 1, "Pause all"), instanceRule(4, 2, "pause ALL")]
    mocks.moveResult = { rule: { ...instanceRule(3, 1, "Pause all (imported)"), enabled: false }, sameNameRules: [{ id: 4, instanceId: 2, name: "pause ALL" }] }
    renderOverview()
    await openRow(/^main/)

    const menu = await openRuleMenu("Pause all")
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Move to Global" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Move \"Pause all\" to Global?" })
    expect(within(dialog).getByText(/leaves main/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole("button", { name: "Move to Global" }))

    const done = await screen.findByRole("alertdialog", { name: "\"Pause all (imported)\" is now a Global workflow" })
    expect(mocks.moves).toEqual([{ instanceId: 1, ruleId: 3 }])
    expect(within(done).getByText(/It is turned off/)).toBeTruthy()
    const same = within(done).getByRole("list", { name: "Workflows with the same name on other instances:" })
    expect(within(same).getAllByRole("listitem").map(item => item.textContent)).toEqual(["pause ALL on spare"])
  })

  it("reads the rules again when Move to Global fails, and shows the error", async () => {
    mocks.features = ["workflowSharing"]
    mocks.instanceRules = [instanceRule(3, 1, "Pause all")]
    mocks.moveError = new Error("The rule changed while it moved. Try again.")
    renderOverview()
    await openRow(/^main/)

    const menu = await openRuleMenu("Pause all")
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Move to Global" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Move \"Pause all\" to Global?" })
    const readsBefore = mocks.ruleReads
    fireEvent.click(within(dialog).getByRole("button", { name: "Move to Global" }))

    expect(await within(dialog).findByText("The rule changed while it moved. Try again.")).toBeTruthy()
    await waitFor(() => expect(mocks.ruleReads).toBeGreaterThan(readsBefore))
  })

  it("marks the lines of a Global rule with (Global) in Recent Activity", async () => {
    mocks.features = ["workflowSharing"]
    mocks.activity = [activity(1, "Remove unregistered", true), activity(2, "Pause all", false)]
    renderOverview()
    await openRow(/^main/)

    expect(await screen.findByText("Rule: Remove unregistered (Global)")).toBeTruthy()
    expect(screen.getByText("Rule: Pause all")).toBeTruthy()
  })

  it("marks a Global rule with (Global) in a wait summary of Recent Activity", async () => {
    mocks.features = ["workflowSharing"]
    mocks.activity = [{
      id: 3, instanceId: 1, hash: "", torrentName: "", action: "unregistered_wait_started", outcome: "success", createdAt: "2026-12-03T12:00:00Z",
      details: { count: 3, rules: [{ id: 7, name: "Remove unregistered", global: true, count: 2 }, { id: 4, name: "Old cleanup", count: 1 }] },
    }]
    renderOverview()
    await openRow(/^main/)

    expect(await screen.findByText("Remove unregistered (Global) (2)")).toBeTruthy()
    expect(screen.getByText("Old cleanup (1)")).toBeTruthy()
  })

  it("lists the torrents that a Global rule waits to delete on an instance, marked (Global)", async () => {
    mocks.features = ["workflowSharing"]
    mocks.globalRules = [globalRule(7, "Remove unregistered", { conditions: unregistered })]
    const waiting = { hash: "abc", name: "Some.Show.S01", tracker: "tracker.example", message: "unregistered", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false }
    mocks.pending = { rules: [{ ruleId: 7, ruleName: "Remove unregistered", torrents: [waiting, { ...waiting, hash: "def" }] }] }
    renderOverview()
    await openRow(/^main/)

    fireEvent.click(await screen.findByRole("button", { name: "Remove unregistered (Global): 2 waiting" }))
    expect(screen.getByText("Global workflows waiting to delete torrents here:")).toBeTruthy()

    expect(await screen.findByRole("dialog", { name: "Waiting to delete: Remove unregistered (Global)" })).toBeTruthy()
  })

  it("shows no Global wait for a Global rule that is turned off or in Dry run", async () => {
    mocks.features = ["workflowSharing"]
    mocks.globalRules = [
      globalRule(7, "Off rule", { enabled: false, conditions: unregistered }),
      globalRule(8, "Dry rule", { dryRun: true, conditions: unregistered }),
      globalRule(9, "Live rule", { conditions: unregistered }),
    ]
    const waiting = [{ hash: "abc", name: "x", tracker: "t", message: "m", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false }]
    mocks.pending = { rules: [7, 8, 9].map(ruleId => ({ ruleId, ruleName: `rule ${ruleId}`, torrents: waiting })) }
    renderOverview()
    await openRow(/^main/)

    expect(await screen.findByRole("button", { name: "Live rule (Global): 1 waiting" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Off rule/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /Dry rule/ })).toBeNull()
  })
})

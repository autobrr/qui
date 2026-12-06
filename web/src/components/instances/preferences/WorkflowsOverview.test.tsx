/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { Automation, AutomationActivity, AutomationActivityRun, PendingDeleteList } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  instances: { instances: [{ id: 1, name: "seedbox", isActive: true }] as { id: number; name: string; isActive: boolean }[] },
  trackerData: { data: undefined },
  rules: [] as Automation[],
  activity: [] as AutomationActivity[],
  run: { total: 0, items: [] } as AutomationActivityRun,
  runError: null as Error | null,
  pendingDeletes: { rules: [] } as PendingDeleteList,
  incognitoMode: [false, () => {}] as [boolean, () => void],
  nextPendingDeletes: null as Promise<PendingDeleteList> | null,
  nextActivity: null as Promise<AutomationActivity[]> | null,
  updates: 0,
  rulesReads: 0,
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => mocks.incognitoMode }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/components/ui/json-editor", () => ({ JsonEditor: () => null, preloadJsonEditor: () => Promise.resolve() }))
vi.mock("@/lib/api", () => ({
  api: {
    listAutomations: () => {
      mocks.rulesReads++
      return Promise.resolve(mocks.rules)
    },
    getAutomationActivity: (instanceId: number) => mocks.nextActivity ?? Promise.resolve(mocks.activity.filter(activity => activity.instanceId === instanceId)),
    getAutomationActivityRun: () => mocks.runError ? Promise.reject(mocks.runError) : Promise.resolve(mocks.run),
    getPendingDeletes: () => mocks.nextPendingDeletes ?? Promise.resolve(mocks.pendingDeletes),
    updateAutomation: () => {
      mocks.updates++
      return Promise.resolve(mocks.rules[0])
    },
  },
}))

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  mocks.rules = []
  mocks.activity = []
  mocks.run = { total: 0, items: [] }
  mocks.runError = null
  mocks.pendingDeletes = { rules: [] }
  mocks.incognitoMode = [false, () => {}]
  mocks.nextPendingDeletes = null
  mocks.nextActivity = null
  mocks.updates = 0
  mocks.rulesReads = 0
  mocks.instances.instances = [{ id: 1, name: "seedbox", isActive: true }]
})

function transferRule(overrides: Partial<Automation>): Automation {
  return {
    id: 1, instanceId: 1, name: "Transfer rule", trackerPattern: "*", enabled: true, dryRun: false, notify: false, sortOrder: 1,
    conditions: { schemaVersion: "1", transferToInstance: { enabled: true, targetInstanceId: 2, savePath: "" } },
    ...overrides,
  }
}

function transferActivity(overrides: Partial<AutomationActivity>): AutomationActivity {
  return {
    id: 1, instanceId: 1, hash: "", action: "transferred_to_instance", outcome: "success",
    ruleId: 1, ruleName: "Transfer rule", details: { count: 1 }, createdAt: "2026-01-02T10:00:00Z",
    ...overrides,
  }
}

let client: QueryClient

async function renderOverview(...names: RegExp[]) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await screen.findByRole("button", { name: /seedbox/ })
  for (const name of [/seedbox/, ...names]) {
    const trigger = screen.getByRole("button", { name })
    if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger)
  }
  return view
}

function deleteRule(overrides: Partial<Automation>): Automation {
  return {
    id: 4, instanceId: 1, name: "Clean unregistered", trackerPattern: "*", enabled: true, dryRun: false, notify: false, sortOrder: 1,
    conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field: "IS_UNREGISTERED", operator: "EQUAL", value: "true" } } },
    ...overrides,
  }
}

describe("WorkflowsOverview", () => {
  it("leaves Refresh in reach while the activity refreshes on its own, and holds it back during a refresh that the user starts", async () => {
    await renderOverview()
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

  it("shows the count of waiting torrents only on the delete rule that has them", async () => {
    mocks.rules = [deleteRule({ id: 4 }), deleteRule({ id: 5, name: "Clean ratio", sortOrder: 2 })]
    mocks.pendingDeletes = { rules: [{ ruleId: 4, ruleName: "Clean unregistered", torrents: [
      { hash: "aaaa1111", name: "Show.S01.1080p-GRP", tracker: "tracker.example.invalid", message: "Unregistered torrent", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false },
      { hash: "bbbb2222", name: "Film.2020.1080p-GRP", tracker: "tracker.example.invalid", message: "Unregistered torrent", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false },
    ] }] }
    await renderOverview()

    const badge = await screen.findByRole("button", { name: "2 waiting" })
    expect(badge.closest(".grid")?.textContent).toContain("Clean unregistered")
    expect(screen.getAllByText(/waiting$/)).toHaveLength(1)
  })

  it("lists the waiting torrents of a rule with what happens next", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 10, 28, 12))
    const now = Date.UTC(2026, 10, 28, 12) / 1000
    mocks.rules = [deleteRule({})]
    mocks.pendingDeletes = { rules: [{ ruleId: 4, ruleName: "Clean unregistered", torrents: [
      { hash: "aaaa1111", name: "", tracker: "", message: "", unregisteredSince: now - 3 * 86400, deletesAt: now - 86400, awaitsTracker: true },
      { hash: "bbbb2222", name: "Film.2020.1080p-GRP", tracker: "tracker.example.invalid", message: "Unregistered torrent", unregisteredSince: now - 3600, deletesAt: now + 47 * 3600, awaitsTracker: false },
      { hash: "cccc3333", name: "", tracker: "", message: "", unregisteredSince: now - 3600, deletesAt: now + 47 * 3600, awaitsTracker: true },
    ] }] }
    await renderOverview()

    fireEvent.click(await screen.findByRole("button", { name: "3 waiting" }))

    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("This rule deletes each torrent when its time is up, unless a tracker works again or the torrent is stopped.")
    const rows = Array.from(dialog.querySelectorAll("tbody tr")).map(row => Array.from(row.querySelectorAll("td")).map(cell => cell.textContent))
    expect(rows).toHaveLength(3)
    expect(rows[0][1]).toBe("aaaa1111")
    expect(rows[0][4]).toBe("When the tracker answers unregistered")
    expect(rows[1][0]).toContain("tracker.example.invalid")
    expect(rows[1].slice(1, 3)).toEqual(["Film.2020.1080p-GRP", "Unregistered torrent"])
    expect(rows[1][4]).toMatch(/^After /)
    expect(rows[2][4]).toBe(rows[1][4])
  })

  it("keeps the count while it reads the waiting torrents again after a rule is saved", async () => {
    const waiting = (hash: string) => ({ hash, name: "", tracker: "", message: "", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false })
    mocks.rules = [deleteRule({})]
    mocks.pendingDeletes = { rules: [{ ruleId: 4, ruleName: "Clean unregistered", torrents: [waiting("aaaa1111")] }] }
    await renderOverview()
    await screen.findByRole("button", { name: "1 waiting" })

    let answer: (list: PendingDeleteList) => void = () => {}
    mocks.nextPendingDeletes = new Promise<PendingDeleteList>((resolve) => { answer = resolve })
    fireEvent.click(screen.getByRole("switch"))

    await waitFor(() => expect(mocks.updates).toBe(1))
    await waitFor(() => expect(mocks.rulesReads).toBe(2))
    expect(screen.getByRole("button", { name: "1 waiting" })).toBeTruthy()
    await act(async () => answer({ rules: [{ ruleId: 4, ruleName: "Clean unregistered", torrents: [waiting("aaaa1111"), waiting("bbbb2222")] }] }))
    expect(await screen.findByRole("button", { name: "2 waiting" })).toBeTruthy()
  })

  it("hides the name and the tracker of each waiting torrent in incognito mode", async () => {
    mocks.incognitoMode = [true, () => {}]
    mocks.rules = [deleteRule({})]
    mocks.pendingDeletes = { rules: [{ ruleId: 4, ruleName: "Clean unregistered", torrents: [
      { hash: "bbbb2222", name: "Film.2020.1080p-GRP", tracker: "tracker.example.invalid", message: "Unregistered torrent", unregisteredSince: 1, deletesAt: 2, awaitsTracker: false },
      { hash: "cccc3333", name: "", tracker: "", message: "", unregisteredSince: 1, deletesAt: 3, awaitsTracker: false },
    ] }] }
    await renderOverview()

    fireEvent.click(await screen.findByRole("button", { name: "2 waiting" }))

    const dialog = await screen.findByRole("dialog")
    expect(dialog.querySelectorAll("tbody tr")).toHaveLength(2)
    expect(dialog.textContent).not.toContain("Film.2020.1080p-GRP")
    expect(dialog.textContent).not.toContain("cccc3333")
    expect(dialog.textContent).not.toContain("tracker.example.invalid")
    expect(dialog.querySelectorAll("tbody td")[2].textContent).toBe("Tracker message hidden in incognito mode")
  })

  it("shows no planted torrent name, hash, tracker, tag, category, path or failure message on the activity list and in the run dialog in incognito mode", async () => {
    const planted = ["Planted.Show.S01.1080p-GRP", "0123456", "planted-tracker.example.invalid", "Planted tracker message", "planted-tag", "planted-category", "/data/planted-path"]
    mocks.incognitoMode = [true, () => {}]
    mocks.activity = [
      transferActivity({ id: 1, hash: "0123456789abcdef0123456789abcdef01234567", torrentName: "Planted.Show.S01.1080p-GRP", trackerDomain: "planted-tracker.example.invalid",
        action: "deleted_condition", details: { deleteMode: "delete", filesKept: true, unregistered: {
          host: "planted-tracker.example.invalid", status: 4, message: "Planted tracker message",
        } } }),
      transferActivity({ id: 2, action: "tags_changed", details: { added: { "planted-tag": 1 }, removed: { "planted-tag": 1 } } }),
      transferActivity({ id: 3, action: "category_changed", details: { categories: { "planted-category": 1 } } }),
      transferActivity({ id: 4, action: "moved", details: { paths: { "/data/planted-path": 1 } } }),
      transferActivity({ id: 5, outcome: "failed", reason: "The files of Planted.Show.S01.1080p-GRP do not match its .torrent" }),
    ]
    mocks.run = { total: 1, items: [{
      hash: "0123456789abcdef0123456789abcdef01234567", name: "Planted.Show.S01.1080p-GRP", trackerDomain: "planted-tracker.example.invalid",
      tagsAdded: ["planted-tag"], tagsRemoved: ["planted-tag"],
    }] }
    await renderOverview()

    const list = (await screen.findByText(/^Tracker: /)).closest(".divide-y")
    expect(list?.querySelectorAll(":scope > [role], :scope > div")).toHaveLength(5)
    for (const value of planted) expect(list?.textContent).not.toContain(value)

    fireEvent.click(screen.getByText("+1 tagged, -1 untagged"))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() => expect(dialog.querySelectorAll("tbody tr")).toHaveLength(1))
    for (const value of planted) expect(dialog.textContent).not.toContain(value)
  })

  it("shows the time and the torrent count in the header of the run dialog, with no note about memory", async () => {
    mocks.activity = [transferActivity({ action: "tags_changed", details: { added: { "keep": 2 } } })]
    mocks.run = { total: 2, items: [{ hash: "aaaa1111", name: "Show.S01.1080p-GRP" }, { hash: "bbbb2222", name: "Film.2020.1080p-GRP" }] }
    await renderOverview()

    fireEvent.click(await screen.findByText("+2 tagged"))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() => expect(dialog.querySelectorAll("tbody tr")).toHaveLength(2))
    const header = dialog.querySelector("[data-slot=dialog-description]")
    expect(header?.textContent).toMatch(/^\S.* - 2 torrents$/)
  })

  it("says that no torrent list was saved when the server has none for the entry", async () => {
    mocks.activity = [transferActivity({ action: "tags_changed", details: { added: { "keep": 31 } } })]
    mocks.runError = new Error("Run details not available")
    await renderOverview()

    fireEvent.click(await screen.findByText("+31 tagged"))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() => expect(dialog.querySelector("tbody")?.textContent).toBe("No torrent list was saved for this entry."))
  })

  it("shows whether each torrent of a live Transfer started", async () => {
    mocks.activity = [
      transferActivity({ id: 1, hash: "aaaa1111", torrentName: "Show.S01.1080p-GRP" }),
      transferActivity({ id: 2, hash: "bbbb2222", torrentName: "Film.2020.1080p-GRP", outcome: "failed", reason: "The target is offline." }),
    ]
    await renderOverview()

    await screen.findByText("Film.2020.1080p-GRP")
    const badges = screen.getAllByText("Transfer to instance").map(action => action.closest("[data-slot=\"badge\"]")?.parentElement?.textContent)
    expect(badges).toEqual(["Transfer to instanceStarted", "Transfer to instanceFailed"])
  })

  it.each([
    ["external_program", "External program"],
    ["delete_failed", "Delete"],
  ] as const)("shows Failed as the outcome of a failed %s run", async (action, actionLabel) => {
    mocks.activity = [transferActivity({ action, outcome: "failed", reason: "The target is offline." })]
    await renderOverview()

    await screen.findByText("The target is offline.")
    expect(screen.getByText(actionLabel).closest("[data-slot=\"badge\"]")?.parentElement?.textContent).toBe(`${actionLabel}Failed`)
  })

  it("shows what the tracker said on the row of a torrent that a rule deleted as unregistered", async () => {
    mocks.activity = [
      transferActivity({ hash: "aaaa1111", torrentName: "Show.S01.1080p-GRP", action: "deleted_condition",
        details: { deleteMode: "delete", filesKept: true, unregistered: {
          since: "2026-01-01T09:00:00Z", host: "tracker.example.invalid", status: 4, message: "Unregistered torrent",
        } } }),
    ]
    await renderOverview()

    await screen.findByText("Show.S01.1080p-GRP")
    expect(screen.getByText(/^Unregistered since /)).not.toBeNull()
    expect(screen.getByText("Tracker: tracker.example.invalid").parentElement?.textContent).toBe("Tracker: tracker.example.invalidError")
    expect(screen.getByText("Message: Unregistered torrent")).not.toBeNull()
  })

  it("shows the torrents that start and end the wait of a delete rule, with the rule and the cause", async () => {
    mocks.activity = [
      transferActivity({ id: 1, action: "unregistered_wait_started", ruleId: undefined, ruleName: undefined,
        details: { count: 3, rules: [{ id: 4, name: "Clean unregistered", count: 3 }] } }),
      transferActivity({ id: 2, action: "unregistered_wait_ended", ruleId: undefined, ruleName: undefined,
        details: { count: 2, causes: { stopped: 1, trackerWorks: 1 }, rules: [{ id: 4, name: "Clean unregistered", count: 2 }] } }),
    ]
    await renderOverview()

    const started = await screen.findByText("3 torrents")
    const ended = screen.getByText("2 torrents")
    const startedRow = started.closest("[role=button]")
    const endedRow = ended.closest("[role=button]")
    expect(startedRow?.textContent).toContain("Wait started")
    expect(startedRow?.textContent).toContain("Clean unregistered (3)")
    expect(startedRow?.textContent).not.toContain("Removed")
    expect(endedRow?.textContent).toContain("Wait ended")
    expect(endedRow?.textContent).toContain("Stopped: 1")
    expect(endedRow?.textContent).toContain("Tracker works again or trackers edited: 1")
  })

  it("names the torrent of a wait line of one torrent", async () => {
    mocks.activity = [
      transferActivity({ id: 1, action: "unregistered_wait_started",
        hash: "aaaa1111", torrentName: "Show.S01.1080p-GRP", ruleId: 4, ruleName: "Clean unregistered",
        details: { count: 1, rules: [{ id: 4, name: "Clean unregistered", count: 1 }] } }),
    ]
    await renderOverview()

    const name = await screen.findByText("Show.S01.1080p-GRP")
    expect(name.closest("[role=button]")).toBeNull()
    expect(screen.getByText("Wait started")).toBeTruthy()
    expect(screen.getByText("Rule: Clean unregistered")).toBeTruthy()
    expect(screen.queryByText("Clean unregistered")).toBeNull()
    expect(screen.queryByText("1 torrent")).toBeNull()
  })

  it("finds the wait lines of a rule when the search names the rule", async () => {
    mocks.activity = [
      transferActivity({ id: 1, action: "unregistered_wait_started", ruleId: undefined, ruleName: undefined,
        details: { count: 3, rules: [{ id: 4, name: "Clean unregistered", count: 3 }] } }),
      transferActivity({ id: 2, hash: "aaaa1111", torrentName: "Show.S01.1080p-GRP" }),
    ]
    await renderOverview()

    await screen.findByText("Show.S01.1080p-GRP")
    fireEvent.change(screen.getByPlaceholderText("Name, hash or rule"), { target: { value: "clean unreg" } })
    expect(screen.getByText("3 torrents")).toBeTruthy()
    expect(screen.queryByText("Show.S01.1080p-GRP")).toBeNull()
  })

  it("shows no All torrents badge for a Transfer rule with a condition", async () => {
    mocks.rules = [transferRule({
      conditions: {
        schemaVersion: "1",
        transferToInstance: { enabled: true, targetInstanceId: 2, savePath: "", condition: { field: "NAME", operator: "CONTAINS", value: "1080p" } },
      },
    })]
    await renderOverview()

    await screen.findByText("Transfer rule")
    expect(screen.queryByText("All torrents")).toBeNull()
  })

  it("shows the events of the one outcome that the user picks, and keeps the pick of each instance apart", async () => {
    mocks.instances.instances = [{ id: 1, name: "seedbox", isActive: true }, { id: 2, name: "archive", isActive: true }]
    const outcomes: [number, AutomationActivity["outcome"]][] = [[1, "success"], [1, "dry-run"], [1, "failed"], [1, "skipped"], [2, "success"], [2, "failed"]]
    const names = outcomes.map((_, index) => `Run.${index}-GRP`)
    mocks.activity = outcomes.map(([instanceId, outcome], index) =>
      transferActivity({ id: index + 1, instanceId, outcome, torrentName: names[index], hash: `${index}`.padStart(8, "a") }))
    const view = await renderOverview(/archive/)
    await screen.findByText(names[5])

    const bars = () => screen.getAllByRole("tablist", { name: "Outcome filter" })
    const pick = (bar: number, name: RegExp) => fireEvent.mouseDown(within(bars()[bar]).getByRole("tab", { name }), { button: 0 })
    const picked = (bar: number) => within(bars()[bar]).getByRole("tab", { selected: true }).textContent
    const shown = () => names.filter(name => screen.queryByText(name) !== null)

    expect(within(bars()[0]).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["All 4", "Success 2", "Errors 1", "Skipped 1"])
    expect(shown()).toEqual(names)

    pick(0, /^Success/)
    expect(shown()).toEqual([names[0], names[1], names[4], names[5]])
    pick(0, /^Skipped/)
    expect(shown()).toEqual([names[3], names[4], names[5]])
    pick(0, /^Errors/)
    expect(shown()).toEqual([names[2], names[4], names[5]])
    expect(picked(1)).toBe("All 2")

    pick(1, /^Success/)
    expect(shown()).toEqual([names[2], names[4]])
    expect(picked(0)).toBe("Errors 1")

    view.unmount()
    await renderOverview(/archive/)
    await screen.findByText(names[2])
    expect(picked(0)).toBe("Errors 1")
    expect(picked(1)).toBe("Success 1")
    expect(shown()).toEqual([names[2], names[4]])
  })
})

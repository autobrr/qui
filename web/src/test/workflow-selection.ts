/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, screen, waitFor, type RenderResult } from "@testing-library/react"
import { expect, it } from "vitest"

import type { QueryClient } from "@tanstack/react-query"
import { invalidateForActivity } from "@/lib/activity-invalidation"
import { toDuplicateInput } from "@/lib/workflow-utils"
import type { AutomationInput, AutomationRule, InstanceSelection, RuleCondition, GlobalCheckResult } from "@/types"

interface Requests {
  saves: AutomationInput[]
  dryRuns: number[]
  regexChecks: number[]
}

type Open = (selection?: InstanceSelection, options?: { enabled?: boolean; active?: boolean }) => RenderResult

export function testGlobalSelection(mocks: Requests, open: Open) {
  it("saves an empty Only selection disabled, reopens it and restores just the chosen preview target", async () => {
    const editor = open()
    const mode = await screen.findByRole("combobox", { name: "Instances" })
    expect(mode.textContent).toBe("All instances")
    fireEvent.keyDown(mode, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "Only selected" }), { key: "Enter" })
    expect(screen.getByRole("combobox", { name: "Preview on" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("switch", { name: "Enabled" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Dry-run now" }).hasAttribute("disabled")).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves).toHaveLength(1))
    expect(mocks.saves[0]).toMatchObject({ enabled: false, instanceSelection: { mode: "only", instances: [] } })
    editor.unmount()

    open(mocks.saves[0].instanceSelection)
    fireEvent.click(await screen.findByRole("checkbox", { name: "spare" }))
    expect(screen.getByRole("combobox", { name: "Preview on" }).textContent).toBe("spare")
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    await waitFor(() => expect(mocks.dryRuns).toEqual([2]))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves[1]?.instanceSelection).toEqual({ mode: "only", instances: [{ key: "2", name: "spare" }] }))
  })

  it("saves an enabled rule without a preview when its only instance is inactive", async () => {
    const instanceSelection = { mode: "only" as const, instances: [{ key: "1", name: "main" }] }
    open(instanceSelection, { enabled: true, active: false })
    await screen.findByRole("checkbox", { name: /main/ })
    expect(screen.getByRole("combobox", { name: "Preview on" }).hasAttribute("disabled")).toBe(true)
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Inactive" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves[0]).toMatchObject({ name: "Inactive", enabled: true, instanceSelection }))
    expect(mocks.regexChecks).toEqual([])
  })
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

export function example(name: string) {
  return { name, hash: name, size: 1, ratio: 1, seedingTime: 0, tracker: "tracker.example", category: "", tags: "", state: "stalledUP", addedOn: 0, uploaded: 0, downloaded: 0, numSeeds: 0, numComplete: 0, numLeechs: 0, numIncomplete: 0, progress: 1, availability: 1, timeActive: 0, lastActivity: 0, completionOn: 0, totalSize: 1 }
}

const main: RuleCondition = { field: "INSTANCE", operator: "EQUAL", instances: [{ key: "1", name: "old" }] }
const spare: RuleCondition = { field: "INSTANCE", operator: "NOT_EQUAL", instances: [{ key: "1" }] }
const category: RuleCondition = { field: "CATEGORY", operator: "EQUAL", value: "manual" }
const ratio: RuleCondition = { field: "RATIO", operator: "GREATER_THAN", value: "2" }
const and = (...conditions: RuleCondition[]): RuleCondition => ({ operator: "AND", conditions })
const or = (...conditions: RuleCondition[]): RuleCondition => ({ operator: "OR", conditions })
const not = (node: RuleCondition): RuleCondition => ({ ...node, negate: true })
const score = (condition: RuleCondition): AutomationRule["sortingConfig"] => ({
  type: "score", schemaVersion: "1", direction: "DESC", scoreRules: [{ type: "conditional", conditional: { condition, score: 10 } }],
})

interface BuilderRequests extends Requests {
  tags: (id: number) => Promise<string[]>
  check: GlobalCheckResult
}

export function testInstanceBuilder(mocks: BuilderRequests, base: AutomationRule, render: (rule: AutomationRule) => RenderResult & { client: QueryClient }) {
  function edit(condition: RuleCondition, extra?: Partial<AutomationRule>) {
    return render({ ...base, conditions: { schemaVersion: "1", pause: { enabled: true, condition } }, ...extra })
  }
  function suggest(index: number) {
    const picker = screen.getAllByLabelText("Show suggestions")[index]
    picker.focus()
    fireEvent.click(picker)
  }

  it("selects several instances by stable key and requires at least one", async () => {
    edit(category)
    const field = (await screen.findByText("Category", { selector: "button[role=combobox] span" })).closest("button")!
    field.focus()
    fireEvent.click(field)
    fireEvent.click(await screen.findByText("Instance"))
    expect(screen.getByText("Save").closest("button")?.disabled).toBe(true)
    const picker = await screen.findByText("Select at least one instance")
    await waitFor(() => expect(document.activeElement).toBe(field))
    fireEvent.click(picker)
    for (const name of ["main", "spare"]) fireEvent.click(await screen.findByRole("option", { name }))
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    fireEvent.click(screen.getByText("Save"))
    await waitFor(() => expect(mocks.saves[0]?.conditions.pause?.condition?.conditions?.[0]).toMatchObject({
      field: "INSTANCE", operator: "EQUAL", instances: [{ key: "1" }, { key: "2" }],
    }))
  })

  it.each([
    [not(and(main, category)), /shared.*main.*spare/],
    [not(or(main, category)), /shared.*spare$/],
  ] as const)("uses the effective operator of a negated group %j", async (condition, sources) => {
    edit(condition)
    await screen.findByLabelText("Remove main")
    suggest(0)
    const shared = await screen.findByRole("option", { name: sources })
    expect(shared.textContent?.includes("main")).toBe(condition.operator === "AND")
  })

  it("uses parent restrictions for categories and keeps an independent OR branch and score across save and reopen", async () => {
    const condition = or(and(main, category), and(spare, or(category, ratio)), category)
    const sortingConfig = score(and(not(or(main)), { field: "TRACKER", operator: "CONTAINS", value: "manual.test" }))
    const editor = edit(condition, { sortingConfig })
    await screen.findAllByLabelText("Remove main")
    suggest(1)
    expect(await screen.findByRole("option", { name: /films.*spare/ })).toBeTruthy()
    expect(screen.queryByRole("option", { name: /movies/ })).toBeNull()
    fireEvent.click(screen.getByRole("option", { name: /films.*spare/ }))
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Show suggestions"))
    suggest(2)
    fireEvent.click(await screen.findByRole("option", { name: /shared.*main.*spare/ }))
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Show suggestions"))
    suggest(3)
    fireEvent.click(await screen.findByRole("option", { name: /2.test.*spare/ }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves).toHaveLength(1))
    const saved = mocks.saves[0]
    expect(saved.conditions.pause?.condition).toMatchObject(or(and(main, category), and(spare, or({ ...category, value: "films" }, ratio)), { ...category, value: "shared" }))
    expect(saved.sortingConfig).toMatchObject(score(and(not(or(main)), { field: "TRACKER", operator: "CONTAINS", value: "2.test" }))!)
    const duplicate = toDuplicateInput({ ...base, ...saved }, [base.name])
    expect(duplicate.conditions).toEqual(saved.conditions)
    expect(duplicate.sortingConfig).toEqual(saved.sortingConfig)
    editor.unmount()
    render({ ...base, ...saved })
    for (const value of ["manual", "films", "shared", "2.test"]) expect(await screen.findByDisplayValue(value)).toBeTruthy()
  }, 20000)

  it("keeps typed tags when switching preview and ignores late suggestions from the old group", async () => {
    const { promise: pending, resolve: finish } = deferred<string[]>()
    mocks.tags = id => id === 2 ? pending : Promise.resolve(["main-only"])
    edit(and(spare, { field: "TAGS", operator: "CONTAINS", value: "draft" }))
    const picker = await screen.findByRole("combobox", { name: "Preview on" })
    await screen.findAllByLabelText("Remove main")
    suggest(0)
    await screen.findByText("Loading...")
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByText("Loading...")).toBeNull())
    fireEvent.keyDown(picker, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "spare" }), { key: "Enter" })
    await waitFor(() => expect(document.activeElement).toBe(picker))
    expect(screen.getByDisplayValue("draft")).toBeTruthy()
    fireEvent.click(screen.getAllByRole("button", { name: "IF" })[0])
    suggest(0)
    await screen.findByRole("option", { name: /main-only.*main/ })
    await act(async () => finish(["late"]))
    expect(screen.queryByRole("option", { name: /late/ })).toBeNull()
    expect(screen.getByDisplayValue("draft")).toBeTruthy()
  })

  it("refreshes open tag suggestions only for the instance reporting activity", async () => {
    const { client } = edit({ field: "TAGS", operator: "CONTAINS", value: "draft" })
    await screen.findByLabelText("Show suggestions")
    suggest(0)
    await screen.findByRole("option", { name: /1.*main/ })
    await screen.findByRole("option", { name: /2.*spare/ })
    mocks.tags = id => Promise.resolve(["fresh-" + id])
    act(() => invalidateForActivity(client, { kind: "automation.activity", instanceId: 2, timestamp: "2026-01-01T00:00:00Z" }))
    await screen.findByRole("option", { name: /fresh-2.*spare/ })
    expect(screen.getByRole("option", { name: /1.*main/ }).textContent).not.toContain("fresh")
  })

  it("masks suggestions and the chosen category in incognito while saving the real value", async () => {
    localStorage.setItem("qui-incognito-mode", "true")
    try {
      edit({ ...category, value: "" })
      await screen.findByLabelText("Show suggestions")
      suggest(0)
      const option = await screen.findByRole("option", { name: /main.*spare/ })
      expect(option.textContent).not.toContain("shared")
      fireEvent.click(option)
      expect(screen.queryByDisplayValue("shared")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
      await waitFor(() => expect(mocks.saves[0]?.conditions.pause?.condition?.conditions?.[0]?.value).toBe("shared"))
    } finally {
      localStorage.removeItem("qui-incognito-mode")
    }
  })

  it("shows a saved NOT and lets the user remove it with the instance feature off", async () => {
    render({ ...base, conditions: { schemaVersion: "1", pause: { enabled: true, condition: not(and(ratio)) } } })
    await screen.findByText("Condition is negated")
    fireEvent.click(screen.getByRole("checkbox", { name: "NOT" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves).toHaveLength(1))
    expect(mocks.saves[0].conditions.pause?.condition?.negate).toBeFalsy()
  })

  it("allows saving once a re-enabled action replaces its missing instance condition", async () => {
    const resume = { enabled: false, condition: { ...main, instances: [{ key: "gone", name: "Archive" }] } }
    edit(ratio, { enabled: true, conditions: { schemaVersion: "1", pause: { enabled: true, condition: ratio }, resume } })
    await screen.findByText(/Missing instance.*Archive/)
    const save = screen.getByRole("button", { name: "Save" })
    expect(save.hasAttribute("disabled")).toBe(true)
    fireEvent.keyDown(screen.getByText("Add action"), { key: "ArrowDown" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "Resume" }), { key: "Enter" })
    expect(save.hasAttribute("disabled")).toBe(false)
    fireEvent.click(save)
    await waitFor(() => expect(mocks.saves[0]?.conditions.resume).toMatchObject({ enabled: true, condition: ratio }))
  })

  it("blocks execution for a missing reference even in a score", async () => {
    edit(ratio, { sortingConfig: score({ ...main, instances: [{ key: "gone", name: "Archive" }] }) })
    await screen.findByText(/Missing instance.*Archive/)
    for (const name of ["Enabled", "Dry-run now", "Run now…"]) {
      expect(screen.getByRole(name === "Enabled" ? "switch" : "button", { name }).hasAttribute("disabled")).toBe(true)
    }
  })

  it.each([
    [main, false], [or(main, ratio), false], [and(main, ratio), true],
    [not(and(not(main), not(ratio))), false], [not(or(not(main), not(ratio))), true],
    [{ field: "SYSTEM_HOUR", operator: "EQUAL", value: "5" }, false],
  ] as const)("checks every Delete path independently of scores for %j", async (condition, valid) => {
    edit(condition, { conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition } }, sortingConfig: score(and(main, ratio)) })
    await screen.findByRole("combobox", { name: "Instances" })
    const save = screen.getByRole("button", { name: "Save" })
    expect(save.hasAttribute("disabled")).toBe(!valid)
    expect(!!screen.queryByText(/Every Delete branch/)).toBe(!valid)
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Updated" } })
    fireEvent.click(save)
    if (valid) await waitFor(() => expect(mocks.saves[0]?.conditions.delete?.condition).toMatchObject(condition))
    else expect(mocks.saves).toHaveLength(0)
  })

  it("shows a full sync removal warning in the editor even when the preview finds no torrents", async () => {
    mocks.check = { willNotRunOn: [], tagRemovalRiskOn: [{ instanceId: 2, instanceName: "spare" }] }
    edit(main, { conditions: { schemaVersion: "1", tags: [{ enabled: true, mode: "full", tags: ["Keep"], condition: main }] } })
    await screen.findByRole("combobox", { name: "Instances" })
    fireEvent.click(screen.getByRole("switch", { name: "Enabled" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    const confirm = await screen.findByRole("alertdialog")
    await waitFor(() => expect(confirm.textContent).toContain("No branch matches on spare"))
  })
}

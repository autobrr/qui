/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { Automation, AutomationInput, GlobalAutomation } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  instances: { instances: [{ id: 1, name: "seedbox", isActive: true }] as { id: number; name: string; isActive: boolean }[] },
  trackerData: { data: undefined },
  rules: [] as Automation[],
  globalRules: [] as GlobalAutomation[],
  creates: [] as { target: number | "global"; payload: AutomationInput; startedWhileBusy: boolean }[],
  busy: false,
  hold: null as Promise<void> | null,
  async create(target: number | "global", payload: AutomationInput) {
    mocks.creates.push({ target, payload, startedWhileBusy: mocks.busy })
    mocks.busy = true
    await (mocks.hold ?? new Promise(resolve => setTimeout(resolve, 0)))
    mocks.busy = false
    if (payload.name === "Refused") throw new Error("conditions: mixed conditions")
  },
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/components/ui/json-editor", () => ({
  JsonEditor: ({ value, onChange, "aria-label": label }: { value: string; onChange: (value: string) => void; "aria-label": string }) => (
    <textarea aria-label={label} value={value} onChange={event => onChange(event.target.value)} />
  ),
  preloadJsonEditor: () => Promise.resolve(),
}))
vi.mock("@/lib/api", () => ({
  api: {
    listAutomations: () => Promise.resolve(mocks.rules),
    listGlobalAutomations: () => Promise.resolve(mocks.globalRules),
    getAutomationActivity: () => Promise.resolve([]),
    getPendingDeletes: () => Promise.resolve({ rules: [] }),
    checkGlobalAutomation: () => Promise.resolve({ willNotRunOn: [] }),
    createAutomation: async (instanceId: number, payload: AutomationInput) => {
      await mocks.create(instanceId, payload)
      return { ...payload, id: mocks.creates.length, instanceId }
    },
    createGlobalAutomation: async (payload: AutomationInput) => {
      await mocks.create("global", payload)
      return { ...payload, id: mocks.creates.length }
    },
  },
}))

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  mocks.rules = []
  mocks.globalRules = []
  mocks.creates = []
  mocks.busy = false
  mocks.hold = null
  mocks.instances.instances = [{ id: 1, name: "seedbox", isActive: true }]
})

const ADD_RULE = "Add rule"
const ADD_FIRST_RULE = "Add your first rule"

function rule(name: string): Automation {
  return { id: 9, instanceId: 1, name, trackerPattern: "*", enabled: true, dryRun: false, notify: false, sortOrder: 1, conditions: { schemaVersion: "1" } }
}

async function renderOverview() {
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const seedbox = await screen.findByRole("button", { name: /seedbox/ })
  if (seedbox.getAttribute("aria-expanded") !== "true") fireEvent.click(seedbox)
  return view
}

function headerAction(container: HTMLElement) {
  return container.querySelector<HTMLElement>("[data-slot='card-action']")
}

async function headerImport(container: HTMLElement) {
  const action = await waitFor(() => {
    const found = headerAction(container)
    if (!found) throw new Error("no header action")
    return found
  })
  return within(action).getByRole("button", { name: "Import" })
}

describe("WorkflowsOverview Import", () => {
  it.each([
    ["no rules", []],
    ["rules", [rule("Existing")]],
  ])("shows only the header Import, with %s", async (_, rules) => {
    mocks.rules = rules
    const { container } = await renderOverview()

    const header = await headerImport(container)
    await screen.findByRole("button", { name: rules.length ? ADD_RULE : ADD_FIRST_RULE })
    expect(screen.getAllByRole("button", { name: "Import" })).toEqual([header])
  })

  it("sends the creates one at a time in file order and lists the result", async () => {
    mocks.rules = [rule("Taken")]
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    const file = new File([JSON.stringify([{ name: "First", conditions: { schemaVersion: "1" } }, { name: "taken", conditions: { schemaVersion: "1" }, _slug: "t" }])], "pack.json", { type: "application/json" })
    fireEvent.change(within(dialog).getByLabelText("Choose files"), { target: { files: [file] } })
    await within(dialog).findByText("pack.json")
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify({ name: "Refused", conditions: { schemaVersion: "1" }, enabled: true }) } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Import 3 workflows into seedbox" }))

    await within(dialog).findByText("2 workflows imported into seedbox")
    expect(within(dialog).getByText("1 failed")).toBeTruthy()
    expect(mocks.creates.map(create => [create.target, create.payload.name, create.payload.enabled])).toEqual([
      [1, "First", false],
      [1, "taken (imported)", false],
      [1, "Refused", false],
    ])
    expect(mocks.creates.some(create => create.startedWhileBusy)).toBe(false)
    expect(within(dialog).getByText("taken (imported)")).toBeTruthy()
    expect(within(dialog).getByText("Renamed from taken")).toBeTruthy()
    expect(within(dialog).getByText("Dropped the key _slug")).toBeTruthy()
    expect(within(dialog).getByText("conditions: mixed conditions")).toBeTruthy()
  })

  it("keeps Import off until a target is picked when there are several instances", async () => {
    mocks.instances.instances = [{ id: 1, name: "seedbox", isActive: true }, { id: 2, name: "archive", isActive: true }]
    Element.prototype.scrollIntoView = () => {}
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView")
    })
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify({ name: "One", conditions: { schemaVersion: "1" } }) } })
    const importButton = within(dialog).getByRole("button", { name: "Import" })
    expect(importButton.hasAttribute("disabled")).toBe(true)

    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Import into" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "archive" }), { key: "Enter" })
    await waitFor(() => expect(importButton.hasAttribute("disabled")).toBe(false))
    fireEvent.click(importButton)

    await within(dialog).findByText("1 workflow imported into archive")
    expect(mocks.creates.map(create => create.target)).toEqual([2])
  })

  it("names the instance that the import went to when the picker is touched while it runs", async () => {
    mocks.instances.instances = [{ id: 1, name: "seedbox", isActive: true }, { id: 2, name: "archive", isActive: true }]
    let release = () => {}
    mocks.hold = new Promise(resolve => {
      release = resolve
    })
    Element.prototype.scrollIntoView = () => {}
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView")
    })
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify({ name: "One", conditions: { schemaVersion: "1" } }) } })
    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Import into" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "seedbox" }), { key: "Enter" })
    const importButton = await within(dialog).findByRole("button", { name: "Import 1 workflow into seedbox" })
    await waitFor(() => expect(importButton.hasAttribute("disabled")).toBe(false))
    fireEvent.click(importButton)
    await waitFor(() => expect(mocks.creates).toHaveLength(1))

    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Import into" }), { key: "Enter" })
    const archive = screen.queryByRole("option", { name: "archive" })
    if (archive) fireEvent.keyDown(archive, { key: "Enter" })
    release()

    await within(dialog).findByText("1 workflow imported into seedbox")
    expect(mocks.creates.map(create => create.target)).toEqual([1])
  })

  it("keeps Import off until the chosen files are read", async () => {
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify({ name: "Pasted", conditions: { schemaVersion: "1" } }) } })
    let finishRead: (text: string) => void = () => {}
    const file = new File([""], "slow.json", { type: "application/json" })
    vi.spyOn(file, "text").mockReturnValue(new Promise(resolve => {
      finishRead = resolve
    }))
    fireEvent.change(within(dialog).getByLabelText("Choose files"), { target: { files: [file] } })

    const importButton = within(dialog).getByRole("button", { name: "Import" })
    expect(importButton.hasAttribute("disabled")).toBe(true)
    finishRead(JSON.stringify({ name: "From file", conditions: { schemaVersion: "1" } }))
    await waitFor(() => expect(importButton.hasAttribute("disabled")).toBe(false))
    fireEvent.click(importButton)

    await within(dialog).findByText("2 workflows imported into seedbox")
    expect(mocks.creates.map(create => create.payload.name)).toEqual(["From file", "Pasted"])
  })

  it("imports the files read just before Import is clicked", async () => {
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify({ name: "Pasted", conditions: { schemaVersion: "1" } }) } })
    let finishRead: (text: string) => void = () => {}
    const file = new File([""], "slow.json", { type: "application/json" })
    vi.spyOn(file, "text").mockReturnValue(new Promise(resolve => {
      finishRead = resolve
    }))
    fireEvent.change(within(dialog).getByLabelText("Choose files"), { target: { files: [file] } })

    const importButton = within(dialog).getByRole("button", { name: "Import" })
    const clickOnEnable = new MutationObserver(() => {
      if (importButton.hasAttribute("disabled")) return
      clickOnEnable.disconnect()
      importButton.click()
    })
    clickOnEnable.observe(importButton, { attributes: true, attributeFilter: ["disabled"] })
    finishRead(JSON.stringify({ name: "From file", conditions: { schemaVersion: "1" } }))

    await within(dialog).findByText("2 workflows imported into seedbox")
    expect(mocks.creates.map(create => create.payload.name)).toEqual(["From file", "Pasted"])
  })

  it("shows a file that cannot be read as one failed line and does not import the file it replaced", async () => {
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    const picker = within(dialog).getByLabelText("Choose files")
    const first = new File([JSON.stringify({ name: "Earlier pick", conditions: { schemaVersion: "1" } })], "earlier.json", { type: "application/json" })
    fireEvent.change(picker, { target: { files: [first] } })
    await within(dialog).findByText("earlier.json")

    const gone = new File([""], "gone.json", { type: "application/json" })
    vi.spyOn(gone, "text").mockRejectedValue(new Error("The file could not be read"))
    fireEvent.change(picker, { target: { files: [gone] } })
    await within(dialog).findByText("gone.json")

    const importButton = within(dialog).getByRole("button", { name: "Import" })
    await waitFor(() => expect(importButton.hasAttribute("disabled")).toBe(false))
    fireEvent.click(importButton)

    await within(dialog).findByText("0 workflows imported")
    expect(within(dialog).getByText("1 failed")).toBeTruthy()
    expect(within(dialog).getByText("Could not read the file: The file could not be read")).toBeTruthy()
    expect(mocks.creates).toEqual([])
  })

  it("sends each part of a Rule file to the instance with its name and lists a part on Skip as one line", async () => {
    mocks.instances.instances = [{ id: 1, name: "seedbox", isActive: true }, { id: 2, name: "archive", isActive: true }]
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    const ruleFile = {
      quiWorkflows: 1,
      instances: [
        { name: "SEEDBOX", workflows: [{ name: "Tidy", conditions: { schemaVersion: "1" }, enabled: true }] },
        { name: "old box", workflows: [{ name: "A", conditions: { schemaVersion: "1" } }, { name: "B", conditions: { schemaVersion: "1" } }] },
      ],
    }
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(ruleFile) } })

    expect(within(within(dialog).getByRole("combobox", { name: "Import SEEDBOX into" })).getByText("seedbox")).toBeTruthy()
    expect(within(within(dialog).getByRole("combobox", { name: "Import old box into" })).getByText("Skip")).toBeTruthy()
    expect(within(dialog).queryByRole("combobox", { name: "Import into" })).toBeNull()
    fireEvent.click(within(dialog).getByRole("button", { name: "Import 1 workflow into seedbox" }))

    await within(dialog).findByText("1 workflow imported into seedbox")
    expect(within(dialog).getByText("1 skipped")).toBeTruthy()
    expect(within(dialog).getByText("old box")).toBeTruthy()
    expect(within(dialog).getByText("Skipped part with 2 workflows")).toBeTruthy()
    expect(mocks.creates.map(create => [create.target, create.payload.name, create.payload.enabled])).toEqual([[1, "Tidy", false]])
  })

  it("sends the global part of a Rule file to Global and clashes its names only with Global", async () => {
    mocks.rules = [rule("Tidy")]
    mocks.globalRules = [{ ...rule("Clean"), willNotRunOn: [] }]
    const { container } = await renderOverview()
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    const ruleFile = {
      quiWorkflows: 1,
      global: [{ name: "Tidy", conditions: { schemaVersion: "1" }, enabled: true }, { name: "Clean", conditions: { schemaVersion: "1" } }],
      instances: [{ name: "seedbox", workflows: [{ name: "Clean", conditions: { schemaVersion: "1" } }] }],
    }
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(ruleFile) } })

    expect(within(within(dialog).getByRole("combobox", { name: "Import Global into" })).getByText("Global")).toBeTruthy()
    fireEvent.click(within(dialog).getByRole("button", { name: "Import 3 workflows" }))

    await within(dialog).findByText("3 workflows imported")
    expect(mocks.creates.map(create => [create.target, create.payload.name, create.payload.enabled])).toEqual([
      ["global", "Tidy", false],
      ["global", "Clean (imported)", false],
      [1, "Clean", false],
    ])
    expect(within(dialog).getAllByText("Global")).toHaveLength(2)
    expect(within(dialog).getByText("seedbox")).toBeTruthy()
  })

  it("reads the current names of each target before it renames, also after the lists were loaded", async () => {
    const { container } = await renderOverview()
    fireEvent.click(await screen.findByRole("button", { name: /^Global/ }))
    await screen.findByText("No Global workflows yet.")
    await screen.findByRole("button", { name: ADD_FIRST_RULE })
    mocks.rules = [rule("Tidy")]
    mocks.globalRules = [{ ...rule("Clean"), willNotRunOn: [] }]
    fireEvent.click(await headerImport(container))

    const dialog = await screen.findByRole("dialog", { name: "Import workflows" })
    const ruleFile = {
      quiWorkflows: 1,
      global: [{ name: "Clean", conditions: { schemaVersion: "1" } }],
      instances: [{ name: "seedbox", workflows: [{ name: "Tidy", conditions: { schemaVersion: "1" } }] }],
    }
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(ruleFile) } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Import 2 workflows" }))

    await within(dialog).findByText("2 workflows imported")
    expect(mocks.creates.map(create => [create.target, create.payload.name])).toEqual([["global", "Clean (imported)"], [1, "Tidy (imported)"]])
  })
})

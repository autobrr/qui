/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { AutomationInput, InstanceResponse } from "@/types"

import { WorkflowImportDialog } from "./WorkflowImportDialog"

const mocks = vi.hoisted(() => ({
  on: true,
  listGlobalInstances: vi.fn(),
  checks: [] as AutomationInput[],
  creates: [] as { scope: string | number; payload: AutomationInput }[],
}))

vi.mock("@/components/ui/json-editor", () => ({
  JsonEditor: ({ value, onChange, "aria-label": label }: { value: string; onChange: (value: string) => void; "aria-label": string }) => (
    <textarea aria-label={label} value={value} onChange={event => onChange(event.target.value)} />
  ),
  preloadJsonEditor: () => Promise.resolve(),
}))

vi.mock("@/hooks/useExperimentalFeature", () => ({ useExperimentalFeature: () => mocks.on }))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  api: {
    listGlobalInstances: mocks.listGlobalInstances,
    listAutomations: () => Promise.resolve([]),
    listGlobalAutomations: () => Promise.resolve([]),
    checkGlobalAutomation: (payload: AutomationInput) => {
      mocks.checks.push(payload)
      return Promise.resolve({ willNotRunOn: [] })
    },
    createAutomation: (instanceId: number, payload: AutomationInput) => {
      mocks.creates.push({ scope: instanceId, payload })
      return Promise.resolve({ ...payload, id: 1, instanceId })
    },
    createGlobalAutomation: (payload: AutomationInput) => {
      mocks.creates.push({ scope: "global", payload })
      return Promise.resolve({ ...payload, id: 1 })
    },
  },
}))

const seedbox = { id: 1, name: "seedbox", isActive: true, hasLocalFilesystemAccess: true } as InstanceResponse
const remote = { id: 2, name: "remote", isActive: true, hasLocalFilesystemAccess: false } as InstanceResponse
const twoInstances = [seedbox, remote]

const simpleRule = {
  name: "Pause old",
  trackerPattern: "*",
  conditions: { schemaVersion: "1", pause: { enabled: true } },
}

function renderDialog(instances: InstanceResponse[] = twoInstances) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkflowImportDialog instances={instances} onOpenChange={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function pickTarget(dialog: HTMLElement, optionName: string) {
  fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Import into" }), { key: "Enter" })
  fireEvent.keyDown(await screen.findByRole("option", { name: optionName }), { key: "Enter" })
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView")
  mocks.on = true
  mocks.listGlobalInstances.mockReset()
  mocks.checks = []
  mocks.creates = []
})

describe("import instance matches", () => {
  const selection = { mode: "only", instances: [{ key: "1", name: "remote" }] }
  const conditional = { condition: { field: "INSTANCE", operator: "NOT_EQUAL", instances: [{ key: "2", name: "Cinema" }] }, score: 3 }
  const scoring = { schemaVersion: "1", type: "score", direction: "DESC", scoreRules: [{ type: "conditional", conditional }] }
  const restricted = { ...simpleRule, instanceSelection: selection, sortingConfig: scoring }

  it("requires a choice for ambiguous names, then confirmation even for a unique suggestion, and checks only mapped keys", async () => {
    mocks.listGlobalInstances.mockResolvedValue([
      { key: "1", instanceId: 1, name: "Cinema", isActive: true },
      { key: "2", instanceId: 2, name: "remote", isActive: true },
      { key: "3", instanceId: 3, name: "CINEMA", isActive: true },
    ])
    renderDialog()
    fireEvent.change(screen.getByRole("textbox"), { target: { value: JSON.stringify({ quiWorkflows: 1, global: [restricted] }) } })
    const confirm = screen.getByRole("checkbox", { name: "Confirm instance matches" })
    const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into Global" })
    const cinema = screen.getByRole("combobox", { name: "Destination for Cinema" })
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Destination for remote" }).textContent).toBe("remote (#2)"))
    expect(cinema.textContent).toBe("Choose instance")
    expect(confirm.hasAttribute("disabled")).toBe(true)
    fireEvent.keyDown(cinema, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "Cinema (#1)" }), { key: "Enter" })
    expect(submit.disabled).toBe(true)
    fireEvent.click(confirm)
    expect(submit.disabled).toBe(false)
    fireEvent.keyDown(cinema, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "CINEMA (#3)" }), { key: "Enter" })
    expect(submit.disabled).toBe(true)
    fireEvent.click(confirm)
    const expected = {
      instanceSelection: { mode: "only", instances: [{ key: "2", name: "remote" }] },
      sortingConfig: { scoreRules: [{ conditional: { condition: { instances: [{ key: "3", name: "CINEMA" }] } } }] },
    }
    await waitFor(() => expect(mocks.checks.at(-1)).toMatchObject(expected))
    fireEvent.click(submit)
    await screen.findByText("1 workflow imported into Global")
    expect(mocks.creates).toMatchObject([{ scope: "global", payload: { ...expected, enabled: false } }])
  })

  it("resets confirmation and file targets when replacing a file with the same instance names", async () => {
    mocks.listGlobalInstances.mockResolvedValue([
      { key: "a", instanceId: 1, name: "Cinema", isActive: true },
      { key: "b", instanceId: 2, name: "remote", isActive: true },
    ])
    renderDialog()
    const files = screen.getByLabelText("Choose files")
    const replace = async (name: string) => {
      const file = new File([JSON.stringify({ quiWorkflows: 1, global: [restricted] })], name, { type: "application/json" })
      fireEvent.change(files, { target: { files: [file] } })
      await screen.findByText(name)
    }
    await replace("one.json")
    const confirm = screen.getByRole("checkbox")
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false))
    fireEvent.click(confirm)
    expect(confirm.getAttribute("aria-checked")).toBe("true")
    await replace("two.json")
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false")
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into Global" }).disabled).toBe(true)
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Import Global into" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "seedbox" }), { key: "Enter" })
    expect(screen.queryByRole("checkbox")).toBeNull()
    await replace("three.json")
    expect(screen.getByRole("combobox", { name: "Import Global into" }).textContent).toBe("Global")
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false")
    expect(mocks.listGlobalInstances).toHaveBeenCalledTimes(1)
  })

  it("refuses a score-only Instance condition on an individual target and still imports its sibling", async () => {
    renderDialog([seedbox])
    fireEvent.change(screen.getByRole("textbox"), { target: { value: JSON.stringify([{ ...simpleRule, sortingConfig: scoring }, simpleRule]) } })
    fireEvent.click(screen.getByRole("button", { name: "Import 2 workflows into seedbox" }))
    await screen.findByText("Choose Global for workflows with instance selections or conditions.")
    expect(mocks.creates).toMatchObject([{ scope: 1, payload: { name: simpleRule.name, enabled: false } }])
    expect(mocks.listGlobalInstances).not.toHaveBeenCalled()
  })

  it("skips a whole workflow without asking for its other matches or counting it as a failure", async () => {
    mocks.listGlobalInstances.mockResolvedValue([{ key: "1", instanceId: 1, name: "remote", isActive: true }])
    renderDialog()
    const missing = { mode: "only", instances: [{ key: "1", name: "remote", missing: true }] }
    const batch = { quiWorkflows: 1, global: [{ ...restricted, instanceSelection: missing, name: "Restricted" }, simpleRule] }
    fireEvent.change(screen.getByRole("textbox"), { target: { value: JSON.stringify(batch) } })
    const cinema = screen.getByRole("combobox", { name: "Destination for Cinema" })
    await waitFor(() => expect(cinema.hasAttribute("disabled")).toBe(false))
    expect(screen.getByRole("combobox", { name: "Destination for remote" }).textContent).toBe("Choose instance")
    fireEvent.keyDown(cinema, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "Skip affected workflows" }), { key: "Enter" })
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: "Import 1 workflow into Global" }))
    await screen.findByText("Skipped by instance choice")
    expect(screen.getByText("Restricted")).toBeTruthy()
    expect(mocks.creates).toMatchObject([{ scope: "global", payload: { name: simpleRule.name } }])
  })

  it("shows no mapping or check with the feature off and refuses restricted imports", async () => {
    mocks.on = false
    renderDialog()
    fireEvent.change(screen.getByRole("textbox"), { target: { value: JSON.stringify(restricted) } })
    await pickTarget(screen.getByRole("dialog"), "Global")
    expect(screen.queryByText("Match instances")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Import 1 workflow into Global" }))
    await screen.findByText("Instance selection is off.")
    expect(mocks.listGlobalInstances).not.toHaveBeenCalled()
    expect(mocks.checks).toEqual([])
    expect(mocks.creates).toEqual([])
  })
})

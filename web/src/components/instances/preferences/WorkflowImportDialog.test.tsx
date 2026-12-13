/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { APIError } from "@/lib/api"
import type { AutomationInput, GlobalCheckResult, InstanceResponse } from "@/types"

import { WorkflowImportDialog } from "./WorkflowImportDialog"

const mocks = vi.hoisted(() => ({
  on: true,
  listGlobalInstances: vi.fn(),
  checks: [] as AutomationInput[],
  checkResponse: ((): (payload: AutomationInput) => Promise<GlobalCheckResult> => () => Promise.resolve({ willNotRunOn: [] }))(),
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
      return mocks.checkResponse(payload)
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

const hardlinkRule = {
  name: "Remove unlinked",
  trackerPattern: "*",
  conditions: {
    schemaVersion: "1",
    delete: {
      enabled: true,
      mode: "deleteWithFilesPreserveCrossSeeds",
      condition: { field: "HARDLINK_SCOPE", operator: "EQUAL", value: "outside_qbittorrent", negate: true },
    },
  },
}

const simpleRule = {
  name: "Pause old",
  trackerPattern: "*",
  conditions: { schemaVersion: "1", pause: { enabled: true } },
}

function makeClient(staleTime = 0) {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })
}

function renderDialog(instances: InstanceResponse[] = twoInstances, client = makeClient()) {
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkflowImportDialog instances={instances} onOpenChange={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return {
    ...view,
    rerenderInstances: (next: InstanceResponse[]) => view.rerender(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <WorkflowImportDialog instances={next} onOpenChange={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    ),
  }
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
  mocks.checkResponse = () => Promise.resolve({ willNotRunOn: [] })
  mocks.creates = []
})

describe("WorkflowImportDialog UX", () => {
  it("hides Import into while empty or broken, reveals it for valid workflows, and names the target on the button", async () => {
    renderDialog()
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    const editor = within(dialog).getByRole("textbox", { name: "Paste JSON" })

    expect(within(dialog).queryByRole("combobox", { name: "Import into" })).toBeNull()
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import" }).disabled).toBe(true)

    fireEvent.change(editor, { target: { value: JSON.stringify({ name: "Missing conditions" }) } })
    expect(within(dialog).queryByRole("combobox", { name: "Import into" })).toBeNull()
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import" }).disabled).toBe(false)

    fireEvent.change(editor, { target: { value: JSON.stringify(hardlinkRule) } })
    expect(within(dialog).getByRole("combobox", { name: "Import into" })).toBeTruthy()
    expect(within(dialog).queryByRole("status")).toBeNull()
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import" }).disabled).toBe(true)

    await pickTarget(dialog, "Global")
    await waitFor(() => {
      expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into Global" }).disabled).toBe(false)
    })

    await pickTarget(dialog, "seedbox")
    await waitFor(() => {
      expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into seedbox" }).disabled).toBe(false)
    })
  })

  it("reveals Import into with Global when no active instances exist and skips Global capability checks", async () => {
    renderDialog([])
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(hardlinkRule) } })

    expect(within(dialog).getByRole("combobox", { name: "Import into" })).toBeTruthy()
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import" }).disabled).toBe(true)
    await pickTarget(dialog, "Global")
    await waitFor(() => {
      expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into Global" }).disabled).toBe(false)
    })
    expect(mocks.checks).toEqual([])
  })

  it("names the total workflow count on the button for multi-target Rule files without showing Import into", () => {
    renderDialog()
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    const ruleFile = {
      quiWorkflows: 1,
      global: [hardlinkRule],
      instances: [{ name: "seedbox", workflows: [simpleRule] }],
    }
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(ruleFile) } })

    expect(within(dialog).queryByRole("combobox", { name: "Import into" })).toBeNull()
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import 2 workflows" }).disabled).toBe(false)
  })

  it("previews where a Global workflow won't run while keeping Import enabled, and clears when switched to an instance", async () => {
    mocks.checkResponse = () => Promise.resolve({
      willNotRunOn: [{ instanceId: 2, instanceName: "remote", field: "HARDLINK_SCOPE", requires: "local filesystem access" }],
    })
    renderDialog()
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(hardlinkRule) } })

    await pickTarget(dialog, "Global")
    const list = await within(dialog).findByRole("list", { name: "Where this workflow won't run" }, { timeout: 3000 })
    expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "remote: \"Hardlink scope\" needs local filesystem access.",
    ])
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into Global" }).disabled).toBe(false)

    await pickTarget(dialog, "seedbox")
    await waitFor(() => expect(within(dialog).queryByRole("list", { name: "Where this workflow won't run" })).toBeNull())
  })

  it("distinguishes sortingConfig differences and checks Global workflows past index 10", async () => {
    const scoredRule = {
      ...simpleRule,
      name: "Scored missing",
      sortingConfig: {
        schemaVersion: "1",
        type: "score",
        direction: "DESC",
        scoreRules: [{ type: "conditional", conditional: { condition: { field: "HAS_MISSING_FILES", operator: "EQUAL", value: "true" }, score: 1 } }],
      },
    }
    mocks.checkResponse = (payload) => Promise.resolve({
      willNotRunOn: payload.sortingConfig
        ? [{ instanceId: 2, instanceName: "remote", field: "HAS_MISSING_FILES", requires: "filesystem access" }]
        : payload.name === "Remove unlinked"
          ? [{ instanceId: 2, instanceName: "remote", field: "HARDLINK_SCOPE", requires: "local filesystem access" }]
          : [],
    })
    renderDialog()
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    const batch = [...Array.from({ length: 10 }, (_, index) => ({ ...simpleRule, name: `Rule ${index + 1}` })), scoredRule, hardlinkRule]
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(batch) } })

    await pickTarget(dialog, "Global")
    const list = await within(dialog).findByRole("list", { name: "Where Global workflows won't run" }, { timeout: 3000 })
    expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "Scored missing — remote: \"Has Missing Files\" needs filesystem access.",
      "Remove unlinked — remote: \"Hardlink scope\" needs local filesystem access.",
    ])
    expect(mocks.checks).toHaveLength(3)
  })

  it("refetches Global skips when active instances change while the dialog is open", async () => {
    mocks.checkResponse = () => Promise.resolve({ willNotRunOn: [] })
    const { rerenderInstances } = renderDialog([seedbox])
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(hardlinkRule) } })

    await pickTarget(dialog, "Global")
    await waitFor(() => expect(mocks.checks).toHaveLength(1), { timeout: 3000 })
    expect(within(dialog).queryByRole("list", { name: "Where this workflow won't run" })).toBeNull()

    mocks.checkResponse = () => Promise.resolve({
      willNotRunOn: [{ instanceId: 2, instanceName: "remote", field: "HARDLINK_SCOPE", requires: "local filesystem access" }],
    })
    rerenderInstances([seedbox, remote])
    const list = await within(dialog).findByRole("list", { name: "Where this workflow won't run" }, { timeout: 3000 })
    expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "remote: \"Hardlink scope\" needs local filesystem access.",
    ])
  })

  it("keeps Import working on a Global skip check failure without caching transient 5xx errors as empty", async () => {
    let calls = 0
    mocks.checkResponse = () => {
      calls++
      if (calls === 1) return Promise.reject(new APIError("Automations service not available", 503))
      return Promise.resolve({
        willNotRunOn: [{ instanceId: 2, instanceName: "remote", field: "HARDLINK_SCOPE", requires: "local filesystem access" }],
      })
    }
    renderDialog(twoInstances, makeClient(5000))
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(hardlinkRule) } })

    await pickTarget(dialog, "Global")
    await waitFor(() => expect(mocks.checks).toHaveLength(1), { timeout: 3000 })
    const btn = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Import 1 workflow into Global" })
    expect(btn.disabled).toBe(false)
    expect(within(dialog).queryByRole("alert")).toBeNull()

    await pickTarget(dialog, "seedbox")
    await pickTarget(dialog, "Global")
    const list = await within(dialog).findByRole("list", { name: "Where this workflow won't run" }, { timeout: 3000 })
    expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "remote: \"Hardlink scope\" needs local filesystem access.",
    ])

    fireEvent.click(btn)
    await within(dialog).findByText("1 workflow imported into Global")
    expect(mocks.creates).toHaveLength(1)
    expect(mocks.checks).toHaveLength(2)
  })

  it("ignores unrelated malformed fields during Global skip checks so an earlier bad item cannot hide a valid sibling's warning", async () => {
    mocks.checkResponse = (payload) => {
      const raw = payload as unknown as Record<string, unknown>
      if ("notify" in raw && typeof raw.notify !== "boolean" && raw.notify !== null && raw.notify !== undefined) {
        return Promise.reject(new APIError("Invalid request payload", 400))
      }
      return Promise.resolve({
        willNotRunOn: [{ instanceId: 2, instanceName: "remote", field: "HARDLINK_SCOPE", requires: "local filesystem access" }],
      })
    }
    renderDialog()
    const dialog = screen.getByRole("dialog", { name: "Import workflows" })
    const batch = [
      { ...hardlinkRule, name: "Bad notify", notify: "true" },
      { ...hardlinkRule, name: "Good rule", notify: true },
    ]
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Paste JSON" }), { target: { value: JSON.stringify(batch) } })

    await pickTarget(dialog, "Global")
    const list = await within(dialog).findByRole("list", { name: "Where Global workflows won't run" }, { timeout: 3000 })
    expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "Bad notify — remote: \"Hardlink scope\" needs local filesystem access.",
      "Good rule — remote: \"Hardlink scope\" needs local filesystem access.",
    ])
    expect(mocks.checks).toHaveLength(1)
    expect(mocks.checks[0]).not.toHaveProperty("notify")
  })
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

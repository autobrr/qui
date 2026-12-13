/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Automation } from "@/types"

const mocks = vi.hoisted(() => ({
  on: true,
  translation: { t: (key: string) => key, i18n: { t: (key: string) => key } },
  updateAutomation: vi.fn(),
  updateGlobalAutomation: vi.fn(),
  listGlobalInstances: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess } }))
vi.mock("@/hooks/useExperimentalFeature", () => ({ useExperimentalFeature: () => mocks.on }))
vi.mock("@/lib/api", () => ({ api: mocks }))
vi.mock("@/components/ui/json-editor", () => ({
  JsonEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}))

import { WorkflowJsonEditDialog } from "@/components/instances/preferences/WorkflowJsonEditDialog"
import { GLOBAL_SCOPE, instanceScope } from "@/lib/workflow-scope"

afterEach(() => {
  cleanup()
  mocks.on = true
  vi.clearAllMocks()
})

const rule: Automation = {
  id: 7,
  instanceId: 1,
  name: "Old name",
  trackerPattern: "a.com",
  conditions: { schemaVersion: "1" },
  enabled: true,
  dryRun: false,
  notify: true,
  sortOrder: 4,
  intervalSeconds: 120,
}

function renderDialog(onOpenChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <WorkflowJsonEditDialog scope={instanceScope(rule.instanceId)} rule={rule} onOpenChange={onOpenChange} />
    </QueryClientProvider>
  )
  return { editor: screen.getByRole("textbox") as HTMLTextAreaElement, onOpenChange }
}

describe("WorkflowJsonEditDialog", () => {
  it("opens with the export-shape JSON of the rule", () => {
    const { editor } = renderDialog()
    const parsed = JSON.parse(editor.value)
    expect(parsed).toEqual({
      name: "Old name",
      trackerPattern: "a.com",
      conditions: { schemaVersion: "1" },
      intervalSeconds: 120,
    })
    expect(parsed).not.toHaveProperty("id")
    expect(parsed).not.toHaveProperty("instanceId")
    expect(parsed).not.toHaveProperty("enabled")
    expect(parsed).not.toHaveProperty("sortOrder")
  })

  it("blocks the save on invalid JSON and keeps the text", () => {
    const { editor, onOpenChange } = renderDialog()
    fireEvent.change(editor, { target: { value: "{not json" } })
    fireEvent.click(screen.getByText("preferences.workflowsOverview.editJsonDialog.save"))

    expect(mocks.updateAutomation).not.toHaveBeenCalled()
    expect(screen.getByText("preferences.workflowsOverview.importDialog.errors.invalidJson")).toBeTruthy()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(editor.value).toBe("{not json")
  })

  it("sends the JSON as written, with the rule's enabled state and sort order", async () => {
    mocks.updateAutomation.mockResolvedValue({ ...rule, name: "New name" })
    const { editor, onOpenChange } = renderDialog()
    fireEvent.change(editor, {
      target: { value: JSON.stringify({ name: "New name", trackerPattern: "b.com,!c.com", conditions: { schemaVersion: "1" }, dryRun: true }) },
    })
    fireEvent.click(screen.getByText("preferences.workflowsOverview.editJsonDialog.save"))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(mocks.updateAutomation).toHaveBeenCalledWith(1, 7, {
      name: "New name",
      enabled: true,
      sortOrder: 4,
      trackerPattern: "b.com,!c.com",
      conditions: { schemaVersion: "1" },
      dryRun: true,
    })
    expect(mocks.updateAutomation.mock.calls[0][2]).not.toHaveProperty("trackerDomains")
    expect(mocks.toastSuccess).toHaveBeenCalled()
  })

  it("keeps the dialog open with the text when the backend rejects the save", async () => {
    mocks.updateAutomation.mockRejectedValue(new Error("rule name already exists"))
    const { editor, onOpenChange } = renderDialog()
    const text = JSON.stringify({ name: "Dup", trackerPattern: "", conditions: { schemaVersion: "1" } })
    fireEvent.change(editor, { target: { value: text } })
    fireEvent.click(screen.getByText("preferences.workflowsOverview.editJsonDialog.save"))

    await waitFor(() => expect(screen.getByText("rule name already exists")).toBeTruthy())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(editor.value).toBe(text)
  })
})

it("keeps local Global references when editing and requires confirmation for a replacement pasted into a score", async () => {
  const local = { key: "1", name: "Cinema" }
  const saved = { ...rule, instanceSelection: { mode: "only" as const, instances: [local] } }
  mocks.updateGlobalAutomation.mockResolvedValue(saved)
  mocks.listGlobalInstances.mockResolvedValue([{ key: "2", name: "Library", instanceId: 2, isActive: true }])
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowJsonEditDialog scope={GLOBAL_SCOPE} rule={saved} onOpenChange={vi.fn()} />
    </QueryClientProvider>
  )
  const editor = screen.getByRole<HTMLTextAreaElement>("textbox")
  const data = JSON.parse(editor.value)
  expect(data.instanceSelection).toEqual(saved.instanceSelection)
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "preferences.workflowsOverview.editJsonDialog.save" })
  fireEvent.click(save)
  await waitFor(() => expect(mocks.updateGlobalAutomation).toHaveBeenCalledWith(7, expect.objectContaining({ enabled: true, instanceSelection: saved.instanceSelection })))
  expect(mocks.listGlobalInstances).not.toHaveBeenCalled()

  const condition = { field: "INSTANCE", operator: "EQUAL", instances: [{ key: "1", name: "Library" }] }
  const sortingConfig = { schemaVersion: "1", type: "score", direction: "DESC", scoreRules: [{ type: "conditional", conditional: { condition, score: 2 } }] }
  fireEvent.change(editor, { target: { value: JSON.stringify({ ...data, sortingConfig }) } })
  expect(save.disabled).toBe(true)
  await waitFor(() => expect(screen.getByRole("checkbox").hasAttribute("disabled")).toBe(false))
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.click(save)
  await waitFor(() => expect(mocks.updateGlobalAutomation.mock.calls[1]?.[1]).toMatchObject({
    enabled: false,
    instanceSelection: saved.instanceSelection,
    sortingConfig: { scoreRules: [{ conditional: { condition: { instances: [{ key: "2", name: "Library" }] } } }] },
  }))
})

it("cannot strip saved Instance conditions from a running Global workflow while the feature is off", () => {
  mocks.on = false
  const saved = {
    ...rule,
    conditions: {
      schemaVersion: "1" as const,
      pause: { enabled: true, condition: { field: "INSTANCE" as const, operator: "EQUAL" as const, instances: [{ key: "1", name: "Cinema" }] } },
    },
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowJsonEditDialog scope={GLOBAL_SCOPE} rule={saved} onOpenChange={vi.fn()} />
    </QueryClientProvider>
  )
  const unrestricted = { name: "Queue", conditions: { schemaVersion: "1", pause: { enabled: true } } }
  fireEvent.change(screen.getByRole("textbox"), { target: { value: JSON.stringify(unrestricted) } })
  fireEvent.click(screen.getByText("preferences.workflowsOverview.editJsonDialog.save"))
  expect(screen.getByText("preferences.workflowsOverview.instanceImport.selectionOff")).toBeTruthy()
  expect(mocks.updateGlobalAutomation).not.toHaveBeenCalled()
  expect(mocks.listGlobalInstances).not.toHaveBeenCalled()
})

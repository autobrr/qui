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
import type { Automation, GlobalAutomation } from "@/types"

import { WorkflowsOverview } from "./WorkflowsOverview"

const mocks = vi.hoisted(() => ({
  instances: {
    instances: [
      { id: 1, name: "main", isActive: true },
      { id: 2, name: "spare", isActive: true },
      { id: 3, name: "archive", isActive: true },
    ],
  },
  trackerData: { data: undefined },
  features: [] as string[],
  rules: {} as Record<number, Automation[]>,
  globalRules: [] as GlobalAutomation[],
  downloads: [] as { content: string; filename: string; mimeType?: string }[],
  failing: [] as number[],
  hold: null as Promise<void> | null,
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => mocks.trackerData }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => mocks.trackerData }))
vi.mock("@/lib/csv-export", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/csv-export")>(),
  downloadBlob: (content: string, filename: string, mimeType?: string) => {
    mocks.downloads.push({ content, filename, mimeType })
  },
}))
vi.mock("@/lib/api", () => ({
  api: {
    getApplicationInfo: () => Promise.resolve({ experimentalFeatures: mocks.features }),
    listAutomations: async (instanceId: number) => {
      const rules = mocks.rules[instanceId] ?? []
      if (mocks.hold) await mocks.hold
      if (mocks.failing.includes(instanceId)) throw new Error("instance unreachable")
      return rules
    },
    listGlobalAutomations: () => Promise.resolve(mocks.globalRules),
    getAutomationActivity: () => Promise.resolve([]),
    getPendingDeletes: () => Promise.resolve({ rules: [] }),
  },
}))

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  mocks.features = []
  mocks.rules = {}
  mocks.globalRules = []
  mocks.downloads = []
  mocks.failing = []
  mocks.hold = null
})

function rule(instanceId: number, id: number, name: string, sortOrder: number, extra: Partial<Automation> = {}): Automation {
  return { id, instanceId, name, trackerPattern: "*", enabled: true, dryRun: false, notify: true, sortOrder, conditions: { schemaVersion: "1" }, ...extra }
}

function globalRule(id: number, name: string, sortOrder: number): GlobalAutomation {
  return { id, name, trackerPattern: "*", enabled: true, dryRun: false, notify: true, sortOrder, conditions: { schemaVersion: "1" }, willNotRunOn: [] }
}

function renderOverview(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkflowsOverview />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function headerAction(container: HTMLElement) {
  return container.querySelector<HTMLElement>("[data-slot='card-action']")
}

async function openExport(container: HTMLElement) {
  const action = await waitFor(() => {
    const found = headerAction(container)
    if (!found) throw new Error("no header action")
    return found
  })
  fireEvent.click(within(action).getByRole("button", { name: "Export" }))
  return screen.findByRole("dialog", { name: "Export workflows" })
}

describe("WorkflowsOverview Export with workflowSharing", () => {
  it("shows no Export button while it is off", async () => {
    const { container } = renderOverview()

    fireEvent.click(await screen.findByRole("button", { name: /main/ }))
    expect(await screen.findByRole("button", { name: "Import" })).toBeTruthy()
    expect(headerAction(container)).toBeNull()
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull()
  })

  it("downloads one Rule file with Global and each ticked instance in card order and their workflows in order", async () => {
    mocks.features = ["workflowSharing"]
    mocks.globalRules = [globalRule(41, "Everywhere later", 2), globalRule(40, "Everywhere", 1)]
    mocks.rules = {
      1: [rule(1, 11, "Second", 2, { dryRun: true }), rule(1, 10, "First", 1, { intervalSeconds: 3600 })],
      2: [rule(2, 20, "Spare only", 1)],
      3: [rule(3, 30, "Archive", 1, { notify: false })],
    }
    const { container } = renderOverview()
    const dialog = await openExport(container)
    await waitFor(() => expect(within(dialog).getAllByText("2 workflows")).toHaveLength(2))
    expect(within(dialog).getAllByRole("checkbox").map(box => box.closest("label")?.textContent)).toEqual([
      "Global2 workflows",
      "main2 workflows",
      "spare1 workflow",
      "archive1 workflow",
    ])
    expect(within(dialog).getAllByRole("checkbox").every(box => box.getAttribute("aria-checked") === "true")).toBe(true)
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /spare/ }))
    const download = within(dialog).getByRole("button", { name: "Download" })
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(false))
    fireEvent.click(download)

    expect(mocks.downloads).toHaveLength(1)
    const [file] = mocks.downloads
    expect(file.filename).toMatch(/^qui-workflows-\d{4}-\d{2}-\d{2}\.json$/)
    expect(file.mimeType).toBe("application/json")
    expect(JSON.parse(file.content)).toEqual({
      quiWorkflows: 1,
      global: [
        { name: "Everywhere", trackerPattern: "*", conditions: { schemaVersion: "1" } },
        { name: "Everywhere later", trackerPattern: "*", conditions: { schemaVersion: "1" } },
      ],
      instances: [
        {
          name: "main",
          workflows: [
            { name: "First", trackerPattern: "*", conditions: { schemaVersion: "1" }, intervalSeconds: 3600 },
            { name: "Second", trackerPattern: "*", conditions: { schemaVersion: "1" }, dryRun: true },
          ],
        },
        { name: "archive", workflows: [{ name: "Archive", trackerPattern: "*", conditions: { schemaVersion: "1" }, notify: false }] },
      ],
    })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Export workflows" })).toBeNull())
  })

  it("leaves the global part out when Global is unticked", async () => {
    mocks.features = ["workflowSharing"]
    mocks.globalRules = [globalRule(40, "Everywhere", 1)]
    mocks.rules = { 1: [rule(1, 10, "Main rule", 1)] }
    const { container } = renderOverview()
    const dialog = await openExport(container)
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Global/ }))
    const download = within(dialog).getByRole("button", { name: "Download" })
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(false))
    fireEvent.click(download)

    const file = JSON.parse(mocks.downloads[0].content)
    expect("global" in file).toBe(false)
    expect(file.instances.map((part: { name: string }) => part.name)).toEqual(["main", "spare", "archive"])
  })

  it("says that an instance could not load and downloads the others once it is unticked", async () => {
    mocks.features = ["workflowSharing"]
    mocks.failing = [2]
    mocks.rules = { 1: [rule(1, 10, "Main rule", 1)], 3: [rule(3, 30, "Archive", 1)] }
    const { container } = renderOverview()
    const dialog = await openExport(container)

    await within(dialog).findByText("Could not load")
    const download = within(dialog).getByRole("button", { name: "Download" })
    expect(download.hasAttribute("disabled")).toBe(true)
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /spare/ }))
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(false))
    fireEvent.click(download)

    expect(JSON.parse(mocks.downloads[0].content).instances.map((part: { name: string }) => part.name)).toEqual(["main", "archive"])
  })

  it.each([
    ["finishes", false, "Renamed"],
    ["fails", true, null],
  ])("keeps Download off while a ticked instance refreshes, and downloads the new list once the refresh %s", async (_, fails, exported) => {
    mocks.features = ["workflowSharing"]
    mocks.rules = { 1: [rule(1, 10, "Old name", 1)] }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = renderOverview(client)
    const dialog = await openExport(container)
    const download = within(dialog).getByRole("button", { name: "Download" })
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(false))

    let release = () => {}
    mocks.hold = new Promise(resolve => {
      release = resolve
    })
    mocks.rules = { 1: [rule(1, 10, "Renamed", 1)] }
    if (fails) mocks.failing = [1]
    void client.invalidateQueries({ queryKey: ["automations", 1] })
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(true))
    release()

    if (exported === null) {
      await within(dialog).findByText("Could not load")
      expect(download.hasAttribute("disabled")).toBe(true)
      return
    }
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(false))
    fireEvent.click(download)
    expect(JSON.parse(mocks.downloads[0].content).instances[0].workflows.map((workflow: { name: string }) => workflow.name)).toEqual([exported])
  })
})

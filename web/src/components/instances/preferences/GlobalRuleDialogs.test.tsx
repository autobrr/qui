/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"

import "@/i18n"
import type { AutomationActivity, AutomationDryRunResult, AutomationPreviewResult, GlobalAutomation, GlobalRunResult, InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [
    { id: 1, name: "main", isActive: true },
    { id: 2, name: "spare", isActive: true },
    { id: 3, name: "off", isActive: false },
  ],
  dryRun: vi.fn<(instanceId: number) => Promise<AutomationDryRunResult>>(),
  previews: {} as Record<number, AutomationPreviewResult>,
  previewed: [] as number[],
  runGate: Promise.resolve(),
  runResult: { instances: [] } as GlobalRunResult,
  toast: { loading: vi.fn(() => "toast-id"), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances }) }))
vi.mock("@/lib/api", () => ({
  api: {
    dryRunGlobalAutomation: mocks.dryRun,
    previewGlobalAutomation: (instanceId: number) => {
      mocks.previewed.push(instanceId)
      return Promise.resolve(mocks.previews[instanceId] ?? { totalMatches: 0, examples: [] })
    },
    applyGlobalAutomationNow: () => mocks.runGate.then(() => mocks.runResult),
  },
}))

import { GlobalDryRunDialog, RunGlobalWorkflowNowDialog } from "./GlobalRuleDialogs"

afterEach(() => {
  vi.clearAllMocks()
  mocks.previews = {}
  mocks.previewed = []
  mocks.runGate = Promise.resolve()
  mocks.runResult = { instances: [] }
})

const selection: GlobalAutomation["instanceSelection"] = { mode: "only", instances: [{ key: "main-key" }] }

const tagRule: GlobalAutomation = {
  id: 4,
  name: "Tag everywhere",
  trackerPattern: "*",
  conditions: { schemaVersion: "1", tags: [{ enabled: true, tags: ["x"], mode: "full" }] },
  enabled: true,
  dryRun: false,
  notify: false,
  sortOrder: 1,
  willNotRunOn: [],
}

const deleteRule: GlobalAutomation = {
  ...tagRule,
  id: 7,
  name: "Remove unregistered",
  conditions: { schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field: "IS_UNREGISTERED", operator: "EQUAL", value: "true" } } },
}

function withClient(dialog: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      {dialog}
    </QueryClientProvider>
  )
}

describe("GlobalDryRunDialog", () => {
  const summary: AutomationActivity = { id: 9, instanceId: 2, hash: "", action: "tags_changed", outcome: "dry-run", createdAt: "2026-12-03T12:00:00Z" }

  function renderDryRun(onShowResult = vi.fn(), onClose = vi.fn(), rule = tagRule) {
    const instances = mocks.instances.filter(instance => instance.isActive) as InstanceResponse[]
    withClient(<GlobalDryRunDialog rule={rule} instances={instances} initialInstanceId={2} onClose={onClose} onShowResult={onShowResult} />)
    return { onShowResult, onClose }
  }

  it("marks the instances where the rule won't run in the instance list", async () => {
    Element.prototype.scrollIntoView = () => {}
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView")
    })
    renderDryRun(vi.fn(), vi.fn(), { ...tagRule, willNotRunOn: [{ instanceId: 1, instanceName: "main", field: "IS_UNREGISTERED", requires: "qBittorrent 5.1+" }] })

    fireEvent.keyDown(screen.getByRole("combobox", { name: "On:" }), { key: "Enter" })

    expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual(["main (won't run here)", "spare"])
  })

  it("sends the saved selection even when the dry run targets a different instance", async () => {
    mocks.dryRun.mockRejectedValue(new Error("excluded"))
    renderDryRun(vi.fn(), vi.fn(), { ...tagRule, instanceSelection: selection })
    fireEvent.click(screen.getByRole("button", { name: "Dry run" }))
    await waitFor(() => expect(mocks.dryRun).toHaveBeenCalledWith(2, expect.objectContaining({ instanceSelection: selection })))
  })

  it("says at once that the dry run is running, and turns that message into the result with a way to open it", async () => {
    let finish: (result: AutomationDryRunResult) => void = () => {}
    mocks.dryRun.mockReturnValue(new Promise(resolve => {
      finish = resolve
    }))
    const { onShowResult, onClose } = renderDryRun()

    fireEvent.click(screen.getByRole("button", { name: "Dry run" }))

    expect(onClose).toHaveBeenCalled()
    expect(mocks.toast.loading).toHaveBeenCalledWith("Running a dry run of \"Tag everywhere\"…")
    expect(mocks.toast.success).not.toHaveBeenCalled()

    await act(async () => finish({ status: "dry-run-completed", activities: [summary] }))

    const [message, options] = mocks.toast.success.mock.calls[0]
    expect(message).toBe("Dry-run completed for \"Tag everywhere\"")
    expect(options.id).toBe("toast-id")
    expect(options.action.label).toBe("Show result")
    options.action.onClick()
    expect(onShowResult).toHaveBeenCalledWith(2, summary)
  })

  it("replaces the running message when the dry run fails", async () => {
    mocks.dryRun.mockRejectedValue(new Error("instance is offline"))
    renderDryRun()

    fireEvent.click(screen.getByRole("button", { name: "Dry run" }))

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("instance is offline", { id: "toast-id" }))
  })
})

describe("RunGlobalWorkflowNowDialog", () => {
  it("says what a delete rule removes on each active instance before the run, and names the instances while it runs", async () => {
    mocks.previews = { 1: { totalMatches: 3, examples: [] } }
    mocks.runResult = { instances: [{ instanceId: 1, instanceName: "main", status: "ran", activities: [] }, { instanceId: 2, instanceName: "spare", status: "ran", activities: [] }] }
    let finishRun = () => {}
    mocks.runGate = new Promise<void>(resolve => {
      finishRun = resolve
    })
    withClient(<RunGlobalWorkflowNowDialog rule={deleteRule} onClose={vi.fn()} />)
    const dialog = screen.getByRole("alertdialog")

    await within(dialog).findByText("This rule will affect 3 torrents that currently match.")
    await within(dialog).findByText("No torrent matches the delete action right now.")
    const before = within(dialog).getAllByRole("list").at(-1)
    expect(before && within(before).getAllByRole("listitem").map(line => line.textContent)).toEqual([
      "mainThis rule will affect 3 torrents that currently match.",
      "spareNo torrent matches the delete action right now.",
    ])
    expect(mocks.previewed).toEqual([1, 2])

    fireEvent.click(within(dialog).getByRole("button", { name: "Run now" }))

    const running = await waitFor(() => {
      const list = within(dialog).getByRole("list")
      expect(list.getAttribute("aria-busy")).toBe("true")
      return list
    })
    expect(within(running).getAllByRole("listitem").map(line => line.textContent)).toEqual(["main", "spare"])

    await act(async () => finishRun())

    expect(await within(dialog).findByRole("list", { name: "Result for each instance" })).toBeTruthy()
  })

  it("leaves an excluded instance out of delete previews and reports it as excluded", async () => {
    mocks.runResult = { instances: [{ instanceId: 1, instanceName: "main", status: "ran" }, { instanceId: 2, instanceName: "spare", status: "excluded" }] }
    const rule = { ...deleteRule, instanceSelection: selection, willNotRunOn: [{ instanceId: 2, instanceName: "spare", excluded: true, field: "", requires: "" }] }
    withClient(<RunGlobalWorkflowNowDialog rule={rule} onClose={vi.fn()} />)
    expect(screen.getByRole("alertdialog", { name: "Run \"Remove unregistered\" now?" })).toBeTruthy()
    await screen.findAllByText("No torrent matches the delete action right now.")
    expect(screen.getByText("Excluded").closest("li")?.textContent).toBe("spareExcluded")
    fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    const result = await screen.findByRole("list", { name: "Result for each instance" })
    expect(within(result).getAllByRole("listitem").map(line => line.textContent)).toEqual(["mainRan", "spareExcluded"])
    expect(mocks.previewed).toEqual([1])
  })

  it("asks no instance for a preview when the rule deletes nothing", () => {
    withClient(<RunGlobalWorkflowNowDialog rule={tagRule} onClose={vi.fn()} />)

    expect(screen.getAllByRole("listitem").map(line => line.textContent)).toEqual(["Tag"])
    expect(mocks.previewed).toEqual([])
  })
})

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { expect, it, onTestFinished, vi } from "vitest"

import * as csv from "@/lib/csv-export"
import type { useWorkflowPreview } from "@/hooks/useWorkflowPreview"
import type { ActionConditions, AutomationPreviewInput, AutomationPreviewResult } from "@/types"

type DialogPreview = ReturnType<typeof useWorkflowPreview>["preview"]

export function dialogPreview(props: Partial<DialogPreview>): DialogPreview {
  return {
    result: null, view: "needed", loading: false, error: null, switching: false, switchError: undefined,
    paging: false, exporting: false, changeView: vi.fn(), loadMore: vi.fn(), exportCsv: vi.fn(), ...props,
  }
}

function pendingPage() {
  let resolve!: (page: AutomationPreviewResult) => void
  let reject!: (error: Error) => void
  const promise = new Promise<AutomationPreviewResult>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

type Preview = (instanceId: number, input: AutomationPreviewInput, signal?: AbortSignal) => Promise<AutomationPreviewResult>
type Open = (conditions: ActionConditions, preview: Preview) => Promise<HTMLElement>

const freeSpace: ActionConditions = {
  schemaVersion: "1",
  delete: { enabled: true, mode: "deleteWithFiles", condition: { field: "FREE_SPACE", operator: "LESS_THAN", value: "1000000000" } },
}

function rows(label: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    name: label + index, hash: index.toString(16).padStart(40, "0"), score: 2, size: 1, ratio: 1, seedingTime: 1,
    tracker: "tracker.example.invalid", category: "", tags: "", state: "stalledUP", addedOn: 1,
    uploaded: 0, downloaded: 0, numSeeds: 0, numComplete: 0, numLeechs: 0, numIncomplete: 0, progress: 1,
    availability: 0, timeActive: 0, lastActivity: 0, completionOn: 0, totalSize: 1,
  }))
}

function captureDownload() {
  const download = vi.spyOn(csv, "downloadBlob").mockImplementation(() => {})
  onTestFinished(() => download.mockRestore())
  return download
}

async function pickInstance(dialog: ReturnType<typeof within>, name: string) {
  fireEvent.keyDown(dialog.getByRole("combobox", { name: "On:" }), { key: "Enter" })
  fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" })
}

function selectTab(dialog: ReturnType<typeof within>, name: string) {
  fireEvent.mouseDown(dialog.getByRole("tab", { name }), { button: 0 })
}

export function testWorkflowConfirmation(confirm: "Save Rule" | "Enable Rule", open: Open) {
  const pendingLabel = confirm === "Enable Rule" ? "Enable without preview" : "Save without preview"
  const hint = confirm === "Enable Rule" ? /turns this rule on for every instance/ : /save without waiting for the preview/

  it("keeps the displayed preview for paging and CSV after either switch fails", async () => {
    const download = captureDownload()
    const needed = rows("Needed-", 40)
    const eligible = rows("Eligible-", 26)
    const pending = pendingPage()
    let attempt = 0
    const dialog = within(await open(freeSpace, async (_, { previewOffset = 0, previewLimit, previewView }) => {
      if (previewView === "eligible" && ++attempt === 1) return pending.promise
      if (previewView === "needed" && attempt > 1) throw new Error("Needed unavailable")
      const list = previewView === "eligible" ? eligible : needed
      return { totalMatches: list.length, examples: list.slice(previewOffset, previewOffset + (previewLimit ?? 0)) }
    }))
    await dialog.findByText("Needed-24")
    const tab = (name: string) => dialog.getByRole("tab", { name })
    const button = (name: string) => dialog.getByRole("button", { name })
    selectTab(dialog, "All eligible")
    expect(tab("Needed to reach target").getAttribute("aria-selected")).toBe("true")
    expect(button("Load more").hasAttribute("disabled")).toBe(true)
    expect(button("Export CSV").hasAttribute("disabled")).toBe(true)
    expect(button(confirm).hasAttribute("disabled")).toBe(false)
    expect(attempt).toBe(1)
    await act(async () => pending.reject(new Error("Eligible unavailable")))
    expect(dialog.getByRole("alert").textContent).toContain("All eligible")
    expect(dialog.getByRole("alert").textContent).toContain("Eligible unavailable")
    expect(dialog.getByText(/removed now to reach/)).toBeTruthy()
    expect(dialog.getByText(/affect 40 torrents/)).toBeTruthy()
    fireEvent.click(button("Load more"))
    await dialog.findByText("Needed-39")
    expect(dialog.getByRole("alert")).toBeTruthy()
    fireEvent.click(button("Export CSV"))
    await waitFor(() => expect(download).toHaveBeenCalledOnce())
    expect(download.mock.calls[0][0].split("\n").slice(1).map(line => line.split(",")[0])).toEqual(needed.map(row => row.name))
    selectTab(dialog, "All eligible")
    await dialog.findByText("Eligible-24")
    expect(dialog.queryByText("Needed-39")).toBeNull()
    expect(dialog.queryByRole("alert")).toBeNull()
    selectTab(dialog, "Needed to reach target")
    expect((await dialog.findByRole("alert")).textContent).toContain("Needed to reach target")
    expect(tab("All eligible").getAttribute("aria-selected")).toBe("true")
    expect(dialog.getByText(/could remove while/)).toBeTruthy()
    expect(dialog.getByText(/affect 26 torrents/)).toBeTruthy()
    fireEvent.click(button("Load more"))
    await dialog.findByText("Eligible-25")
  })

  it("drops the previous rows when the instance skips the rule on Load more", async () => {
    const dialog = within(await open(freeSpace, async (_, { previewOffset }) => previewOffset
      ? { totalMatches: 0, examples: [], skipped: { field: "FREE_SPACE", requires: "disk access" } }
      : { totalMatches: 26, examples: rows("Needed-", 25) }))

    await dialog.findByText("Needed-24")
    fireEvent.click(dialog.getByRole("button", { name: "Load more" }))
    await dialog.findByText(/Does not run on this instance/)
    expect(dialog.queryByRole("table")).toBeNull()
    expect(dialog.queryByRole("button", { name: "Export CSV" })).toBeNull()
  })

  it("can request another view before the first result and through an error, a skip and zero matches", async () => {
    const first = pendingPage()
    let initial: AbortSignal | undefined
    let calls = 0
    const dialog = within(await open(freeSpace, async (_, input, signal) => {
      if (++calls === 1) {
        initial = signal
        return first.promise
      }
      if (calls === 2) throw new Error("View unavailable")
      if (input.previewView === "needed") {
        return { totalMatches: 0, examples: [], skipped: { field: "PRIVATE", requires: "qBittorrent 5.0+" } }
      }
      return { totalMatches: 0, examples: [] }
    }))
    selectTab(dialog, "All eligible")
    await dialog.findByText(/View unavailable/)
    expect(initial?.aborted).toBe(true)
    expect(dialog.getByRole("tab", { name: "All eligible", selected: true })).toBeTruthy()
    selectTab(dialog, "Needed to reach target")
    await dialog.findByText(/Does not run on this instance/)
    expect(dialog.queryByText(/View unavailable/)).toBeNull()
    selectTab(dialog, "All eligible")
    await dialog.findByRole("tab", { name: "All eligible", selected: true })
    await act(async () => first.resolve({ totalMatches: 1, examples: rows("Late", 1) }))
    expect(dialog.queryByText("Late0")).toBeNull()
    expect(dialog.queryByText(/Does not run/)).toBeNull()
    expect(dialog.getByText(/No torrents currently match/)).toBeTruthy()
    expect(dialog.queryByRole("alert")).toBeNull()
  })

  it("lets All eligible replace a failed first Needed request", async () => {
    const dialog = within(await open(freeSpace, async (_, input) => {
      if (input.previewView === "needed") throw new Error("Needed unavailable")
      return { totalMatches: 1, examples: rows("Eligible", 1) }
    }))
    await dialog.findByText(/Needed unavailable/)
    expect(dialog.getByText(hint)).toBeTruthy()
    expect(dialog.getByRole("button", { name: confirm })).toBeTruthy()
    selectTab(dialog, "All eligible")
    await dialog.findByText("Eligible0")
    expect(dialog.queryByText(/Needed unavailable/)).toBeNull()
    expect(dialog.getByRole("tab", { name: "All eligible", selected: true })).toBeTruthy()
  })

  it("carries a pending tab to the next instance and ignores stale replies on return and reopen", async () => {
    const old = pendingPage()
    const spare = pendingPage()
    const back = pendingPage()
    const stale = pendingPage()
    let mainRequests = 0
    let neededRequests = 0
    const dialog = within(await open(freeSpace, async (id, input) => {
      if (input.previewView === "needed") {
        if (++neededRequests === 2) return stale.promise
        return { totalMatches: 1, examples: rows("Needed", 1) }
      }
      if (id === 2) return spare.promise
      return ++mainRequests === 1 ? old.promise : back.promise
    }))
    await dialog.findByText("Needed0")
    selectTab(dialog, "All eligible")
    await pickInstance(dialog, "spare")
    expect(dialog.queryByText("Needed0")).toBeNull()
    expect(dialog.getByRole("tab", { name: "All eligible", selected: true })).toBeTruthy()
    await pickInstance(dialog, "main")
    await act(async () => old.resolve({ totalMatches: 1, examples: rows("Obsolete", 1) }))
    expect(dialog.getByRole("button", { name: pendingLabel })).toBeTruthy()
    expect(dialog.getByText(hint)).toBeTruthy()
    await act(async () => back.resolve({ totalMatches: 1, examples: rows("Current", 1) }))
    await act(async () => spare.reject(new Error("Late failure")))
    expect(dialog.getByText("Current0")).toBeTruthy()
    expect(dialog.queryByText(/Late failure/)).toBeNull()
    selectTab(dialog, "Needed to reach target")
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }))
    fireEvent.click(confirm === "Save Rule" ? screen.getByRole("button", { name: "Save" }) : screen.getByRole("switch"))
    const reopened = within(await screen.findByRole("alertdialog"))
    await reopened.findByText("Needed0")
    await act(async () => stale.resolve({ totalMatches: 1, examples: rows("Obsolete", 1) }))
    expect(reopened.getByText("Needed0")).toBeTruthy()
    expect(reopened.queryByText("Obsolete0")).toBeNull()
  })

  it("keeps repeated rows in order and pages by rows received with the latest counts", async () => {
    const list = rows("Row-", 51)
    list[25] = list[24]
    const dialog = within(await open(freeSpace, async (_, { previewOffset: offset = 0 }) => ({
      totalMatches: offset ? 49 : 39, waitingCount: offset ? 2 : 1, examples: list.slice(offset, offset + 25),
    })))
    fireEvent.click(await dialog.findByRole("button", { name: "Load more" }))
    await dialog.findByText("Row-49")
    expect(dialog.getByText(/affect 49 torrents/)).toBeTruthy()
    expect(dialog.getByText(/2 torrents have not/)).toBeTruthy()
    fireEvent.click(dialog.getByRole("button", { name: "Load more" }))
    await dialog.findByText("Row-50")
    expect(dialog.getAllByText(/^Row-/).map(node => node.textContent)).toEqual(list.map(row => row.name))
    expect(dialog.queryByRole("button", { name: "Load more" })).toBeNull()
  })

  it.each([
    { action: "Delete", conditions: freeSpace },
    { action: "Category", conditions: { schemaVersion: "1", category: { enabled: true, category: "sorted" } } },
    { action: "Tag", conditions: { schemaVersion: "1", tags: [{ enabled: true, tags: ["ordered"], mode: "add" }] } },
  ] satisfies { action: string; conditions: ActionConditions }[])("finishes the original $action CSV after changing instances and closing", async ({ action, conditions }) => {
    const download = captureDownload()
    const second = pendingPage()
    const late = pendingPage()
    const list = rows("Original-", 800)
    let visits = 0
    const dialog = within(await open(conditions, async (id, input) => {
      if (id === 2) return late.promise
      if (input.previewView === "eligible" || visits > 1) return { totalMatches: 1, examples: rows("Other", 1) }
      if (input.previewLimit === 500) {
        if (input.previewOffset === 500) return second.promise
        return { totalMatches: 800, examples: list.slice(0, 500) }
      }
      if (++visits > 1) return { totalMatches: 1, examples: rows("Returned", 1) }
      return { totalMatches: 800, examples: list.slice(0, 25) }
    }))
    fireEvent.click(await dialog.findByRole("button", { name: "Export CSV" }))
    if (action === "Delete") {
      selectTab(dialog, "All eligible")
      await dialog.findByText("Other0")
    } else {
      expect(dialog.queryByRole("tab")).toBeNull()
    }
    await pickInstance(dialog, "spare")
    expect(dialog.queryByRole("table")).toBeNull()
    await pickInstance(dialog, "main")
    const current = action === "Delete" ? "Other0" : "Returned0"
    await dialog.findByText(current)
    await act(async () => late.resolve({ totalMatches: 1, examples: rows("Late", 1) }))
    expect(dialog.getByText(current)).toBeTruthy()
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }))
    await act(async () => second.resolve({ totalMatches: 800, examples: list.slice(500) }))
    expect(download).toHaveBeenCalledOnce()
    const [content, filename] = download.mock.calls[0]
    expect(filename).toBe("Remove_unregistered_preview.csv")
    const [header, ...lines] = content.split("\n")
    const score = confirm === "Save Rule" ? ",Score" : ""
    const deletes = action === "Delete" ? ",Deletes" : ""
    expect(header).toBe(`Name,Hash,Tracker,Size,Ratio,Seeding Time (s),Category,Tags,State,Added On,Path${score}${deletes}`)
    expect(lines.map(line => line.split(",")[0])).toEqual(list.map(row => row.name))
    if (score) expect(lines[0].split(",")[11]).toBe("2.00")
  })

  it("reports a failed CSV page after close without downloading a partial file", async () => {
    const download = captureDownload()
    const error = vi.spyOn(toast, "error")
    onTestFinished(() => error.mockRestore())
    const second = pendingPage()
    const dialog = within(await open(freeSpace, async (_, { previewLimit = 25, previewOffset }) => {
      if (previewOffset === 500) return second.promise
      return { totalMatches: 500, waitingCount: 300, examples: rows("Waiting", previewLimit) }
    }))
    fireEvent.click(await dialog.findByRole("button", { name: "Export CSV" }))
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }))
    await act(async () => second.reject(new Error("CSV unavailable")))
    expect(error).toHaveBeenCalledWith("CSV unavailable", expect.objectContaining({ id: expect.anything() }))
    expect(download).not.toHaveBeenCalled()
  })
}

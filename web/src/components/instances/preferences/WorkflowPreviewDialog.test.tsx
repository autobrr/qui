/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, opts?: Record<string, unknown>) =>
        opts && "error" in opts ? `${key}:${String(opts.error)}` : opts && "time" in opts ? `${key}:${String(opts.time)}` : key,
      i18n: { t: (key: string) => key },
    }),
  }
})
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => ({ data: undefined }) }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => ({ data: undefined }) }))
const formatters = vi.hoisted(() => ({ formatTimestamp: (timestamp: number) => `at ${timestamp}` }))
vi.mock("@/lib/utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/utils")>(),
  formatBytes: (bytes: number) => `${bytes} B`,
}))
vi.mock("@/hooks/useDateTimeFormatters", () => ({ useDateTimeFormatters: () => formatters }))
const incognito = vi.hoisted(() => ({ mode: [false, () => {}] as [boolean, () => void] }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => incognito.mode }))

import { WorkflowPreviewDialog } from "@/components/instances/preferences/WorkflowPreviewDialog"
import { dialogPreview } from "@/test/workflow-confirmation"
import { TooltipProvider } from "@/components/ui/tooltip"

afterEach(() => {
  cleanup()
  incognito.mode = [false, () => {}]
})

const baseProps = {
  onOpenChange: () => {},
  title: "title",
  description: <p>description</p>,
  confirmLabel: "save",
  withoutPreview: { label: "Save without preview", hint: "You can save now." },
  isConfirming: false,
}

describe("WorkflowPreviewDialog", () => {
  it.each([
    { name: "while the preview loads", props: { loading: true } },
    { name: "after the preview fails", props: { error: "HTTP error status 504" } },
    { name: "with a loaded preview", props: { result: { totalMatches: 0, examples: [] } } },
  ])("shows the dry-run toggle $name", ({ props }) => {
    const onDryRunChange = vi.fn()
    render(<WorkflowPreviewDialog {...baseProps} preview={dialogPreview(props)} onConfirm={() => {}} dryRun onDryRunChange={onDryRunChange} />)

    const toggle = screen.getByRole("switch", { name: "preferences.workflowDialog.footer.dryRun" })
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(toggle)
    expect(onDryRunChange).toHaveBeenCalledWith(false)
  })

  it.each([
    { name: "while the preview loads", props: { loading: true } },
    { name: "with a loaded preview", props: { result: { totalMatches: 0, examples: [] } } },
  ])("shows no dry-run toggle $name for a caller without one", ({ props }) => {
    render(<WorkflowPreviewDialog {...baseProps} preview={dialogPreview(props)} onConfirm={() => {}} />)

    expect(screen.queryByRole("switch")).toBeNull()
  })

  it("lets the user save while the preview is still loading", () => {
    const onConfirm = vi.fn()
    render(<WorkflowPreviewDialog {...baseProps} onConfirm={onConfirm} preview={dialogPreview({ loading: true })} />)

    fireEvent.click(screen.getByRole("button", { name: baseProps.withoutPreview.label }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it("says why the rule does not run on the instance", () => {
    const preview = { totalMatches: 0, examples: [], skipped: { field: "PRIVATE", requires: "qBittorrent 5.0+" } }
    render(<WorkflowPreviewDialog {...baseProps} onConfirm={() => {}} preview={dialogPreview({ result: preview })} />)

    expect(screen.getByText("queryBuilder.ruleSkip")).toBeTruthy()
  })

  const row = (name: string, hash: string, waitsUntil?: number) => ({
    name, hash, size: 1, ratio: 1, seedingTime: 1, tracker: "tracker.example", category: "", tags: "", state: "stalledUP", addedOn: 1,
    uploaded: 0, downloaded: 0, numSeeds: 0, numComplete: 0, numLeechs: 0, numIncomplete: 0, progress: 1, availability: 0,
    timeActive: 0, lastActivity: 0, completionOn: 0, totalSize: 1, waitsUntil,
  })

  it("shows the file decision for each delete and leaves waiting rows alone", () => {
    const examples = [
      { ...row("whole", "a".repeat(40)), filesKept: false },
      { ...row("partial", "b".repeat(40)), filesKept: true },
      row("later", "c".repeat(40), 4102444800),
    ]
    render(<WorkflowPreviewDialog {...baseProps} onConfirm={() => {}} preview={dialogPreview({ result: { totalMatches: 2, waitingCount: 1, examples } })} />)

    const names = screen.getAllByRole("row").slice(1).map(tr => within(tr).getAllByRole("cell")[1].textContent)
    expect(names).toEqual(["wholepreferences.workflowsOverview.withFiles", "partialpreferences.workflowsOverview.filesKept", "later"])
  })

  it("says for each row whether the rule deletes it now or when its wait ends", () => {
    const examples = [
      row("due", "a".repeat(40)),
      row("waiting", "b".repeat(40), 4102444800),
      row("tracker down", "c".repeat(40), 1),
    ]
    const preview = { totalMatches: 1, waitingCount: 3, examples }
    render(<WorkflowPreviewDialog {...baseProps} onConfirm={() => {}} preview={dialogPreview({ result: preview })} />)

    const cells = screen.getAllByRole("row").slice(1).map(tr => within(tr).getAllByRole("cell")).map(td => [td[1].textContent, td[5].textContent])
    expect(cells).toEqual([
      ["due", "preferences.workflowPreview.deletesNow"],
      ["waiting", "preferences.workflowPreview.waitsUntil:at 4102444800"],
      ["tracker down", "preferences.workflowPreview.waitsForTracker"],
    ])
    expect(screen.getByText("preferences.workflowPreview.andMoreTorrents")).toBeTruthy()
    expect(screen.getByText("preferences.workflowPreview.exportCSV")).toBeTruthy()
  })

  it("shows no planted torrent name, tracker, category or path in incognito mode", () => {
    incognito.mode = [true, () => {}]
    const planted = { ...row("Planted.Show.S01.1080p-GRP", "0123456789abcdef0123456789abcdef01234567"), tracker: "planted-tracker.example.invalid", category: "planted-category", contentPath: "/data/planted-path" }
    render(<TooltipProvider><WorkflowPreviewDialog {...baseProps} onConfirm={() => {}} preview={dialogPreview({ result: { totalMatches: 1, examples: [planted] } })} /></TooltipProvider>)

    const table = screen.getByRole("table")
    expect(within(table).getAllByRole("row")).toHaveLength(2)
    for (const value of ["Planted.Show.S01.1080p-GRP", "planted-tracker.example.invalid", "planted-category", "/data/planted-path"]) {
      expect(table.textContent).not.toContain(value)
    }
  })

  it("shows no deletes column when no torrent waits", () => {
    render(<WorkflowPreviewDialog {...baseProps} onConfirm={() => {}} preview={dialogPreview({ result: { totalMatches: 1, examples: [row("due", "a".repeat(40))] } })} />)

    expect(screen.getByText("due")).toBeTruthy()
    expect(screen.queryByText("preferences.workflowPreview.deletes")).toBeNull()
  })

  it("keeps the dialog open with the error when the preview fails", () => {
    const onConfirm = vi.fn()
    render(<WorkflowPreviewDialog {...baseProps} onConfirm={onConfirm} preview={dialogPreview({ error: "HTTP error status 504" })} />)

    expect(screen.getByText("preferences.workflowPreview.previewFailed:HTTP error status 504")).toBeTruthy()
    expect(screen.queryByText("description")).toBeNull()

    fireEvent.click(screen.getByText("save"))

    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIncognito } from "@/lib/incognito"
import type { OrphanScanFile, OrphanScanRun } from "@/types"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatISOTimestamp: (iso: string) => `pref:${iso}` }),
}))

const { getOrphanScanRun, downloadBlob } = vi.hoisted(() => ({ getOrphanScanRun: vi.fn(), downloadBlob: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: { getOrphanScanRun } }))
vi.mock("@/lib/csv-export", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/csv-export")>(), downloadBlob }))

const { files, runQuery, confirmMutation, useOrphanScanRun } = vi.hoisted(() => {
  const files: OrphanScanFile[] = [
    { id: 1, runId: 1, filePath: "/data/a.mkv", fileSize: 10, isAbandonedDir: false, linkBaseDirOnly: false, status: "pending", modifiedAt: "2026-01-02T03:04:05Z" },
    { id: 2, runId: 1, filePath: "/data/b.mkv", fileSize: 20, isAbandonedDir: false, linkBaseDirOnly: false, status: "pending" },
    { id: 3, runId: 1, filePath: "/data/leftover", fileSize: 0, isAbandonedDir: true, linkBaseDirOnly: false, status: "pending" },
  ]
  return {
    files,
    runQuery: { data: { files, id: 1, status: "preview_ready", filesFound: 2, partial: false, errorMessage: "", filesystemMode: "local", identityComplete: true, linkBaseDirFiles: 0 } },
    confirmMutation: { isPending: false, mutate: vi.fn() },
    useOrphanScanRun: vi.fn<(instanceId: number, runId: number, page: { offset: number }) => object>(),
  }
})

vi.mock("@/hooks/useOrphanScan", () => ({
  ORPHAN_SCAN_PREVIEW_PAGE_SIZE: 200,
  useOrphanScanRun,
  useConfirmOrphanScanDeletion: () => confirmMutation,
}))

import { OrphanScanPreviewDialog } from "@/components/instances/preferences/OrphanScanPreviewDialog"
import "@/i18n"

beforeEach(() => {
  incognito.on = false
  runQuery.data.files = files
  runQuery.data.filesFound = 2
  runQuery.data.partial = false
  runQuery.data.errorMessage = ""
  runQuery.data.filesystemMode = "local"
  runQuery.data.identityComplete = true
  runQuery.data.linkBaseDirFiles = 0
  downloadBlob.mockClear()
  runQuery.data.files[0].errorMessage = undefined
  confirmMutation.mutate.mockClear()
  useOrphanScanRun.mockImplementation(() => runQuery)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("formats the Modified column with the date/time preferences", () => {
  render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const cells = [...document.body.querySelectorAll("tbody td:nth-child(3)")].map((td) => td.textContent)
  expect(cells).toEqual(["pref:2026-01-02T03:04:05Z", "-", "-"])
})

it("shows no size for an abandoned directory row", () => {
  render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const sizes = [...document.body.querySelectorAll("tbody td:nth-child(2)")].map((td) => td.textContent)
  expect(sizes[2]).toBe("-")
  expect(sizes[0]).not.toBe("-")
})

it("shows a partial-scan warning before allowing manual deletion", () => {
  runQuery.data.partial = true
  runQuery.data.errorMessage = "Partial scan: /data/missing is unavailable. Automatic cleanup is disabled."
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const warning = getByRole("alert")
  expect(warning.textContent).toContain("preferences.orphanScanOverview.statusPartial")
  expect(warning.textContent).toContain(runQuery.data.errorMessage)
  fireEvent.click(getByRole("button", { name: "preferences.orphanScanPreview.deleteItems" }))
  expect(confirmMutation.mutate).toHaveBeenCalledWith(1, expect.any(Object))
})

it("keeps Delete disabled for a remote run without complete identity, says why inline and does not promise removal", () => {
  runQuery.data.filesystemMode = "remote"
  runQuery.data.identityComplete = false
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const deleteButton = getByRole("button", { name: "preferences.orphanScanPreview.deleteItems" })
  expect(deleteButton.hasAttribute("disabled")).toBe(true)
  expect(document.body.textContent).toContain("preferences.orphanScanPreview.remoteDeleteUnavailable")
  expect(document.body.textContent).toContain("preferences.orphanScanPreview.remoteDescription")
  expect(document.body.textContent).not.toContain("preferences.orphanScanPreview.description")
  fireEvent.click(deleteButton)
  expect(confirmMutation.mutate).not.toHaveBeenCalled()
})

it("keeps Delete disabled for a local run without complete identity and says why inline", () => {
  runQuery.data.filesystemMode = "local"
  runQuery.data.identityComplete = false
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const deleteButton = getByRole("button", { name: "preferences.orphanScanPreview.deleteItems" })
  expect(deleteButton.hasAttribute("disabled")).toBe(true)
  expect(document.body.textContent).toContain("preferences.orphanScanPreview.localDeleteUnavailable")
  expect(document.body.textContent).not.toContain("preferences.orphanScanPreview.remoteDeleteUnavailable")
  fireEvent.click(deleteButton)
  expect(confirmMutation.mutate).not.toHaveBeenCalled()
})

it("offers Delete for a local run without the remote note", () => {
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  expect(getByRole("button", { name: "preferences.orphanScanPreview.deleteItems" }).hasAttribute("disabled")).toBe(false)
  expect(document.body.textContent).not.toContain("preferences.orphanScanPreview.remoteDeleteUnavailable")
  expect(document.body.textContent).toContain("preferences.orphanScanPreview.description")
  expect(document.body.textContent).not.toContain("preferences.orphanScanPreview.remoteDescription")
})

it("offers Delete for a remote run whose scan read every file's identity", () => {
  runQuery.data.filesystemMode = "remote"
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const deleteButton = getByRole("button", { name: "preferences.orphanScanPreview.deleteItems" })
  expect(deleteButton.hasAttribute("disabled")).toBe(false)
  expect(document.body.textContent).not.toContain("preferences.orphanScanPreview.remoteDeleteUnavailable")
  fireEvent.click(deleteButton)
  expect(confirmMutation.mutate).toHaveBeenCalledWith(1, expect.any(Object))
})

it("shows fake paths and hides the error messages in incognito mode", () => {
  incognito.on = true
  runQuery.data.partial = true
  runQuery.data.errorMessage = "Partial scan: /data/missing is unavailable."
  runQuery.data.files[0].errorMessage = "remove /data/a.mkv: permission denied"
  const fake = renderHook(() => useIncognito()).result.current
  render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const text = document.body.textContent ?? ""
  expect(text).not.toContain("/data")
  expect(text).toContain(fake.filePath("/data/a.mkv"))
  expect(text).toContain(fake.filePath("/data/leftover"))
  expect(text).toContain("preferences.orphanScanOverview.statusPartial")
})

it("adds the next page under the rows already shown and skips a row it already shows", () => {
  runQuery.data.filesFound = 4
  runQuery.data.files = [files[0], files[1]]
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  runQuery.data = { ...runQuery.data, files: [files[1], files[2]] }
  fireEvent.click(getByRole("button", { name: "preferences.orphanScanPreview.loadMore" }))

  const paths = [...document.body.querySelectorAll("tbody td:nth-child(1)")].map((td) => td.textContent)
  expect(paths).toEqual(["/data/a.mkv", "/data/b.mkv", "/data/leftover"])
})

it("asks for the first page again when it failed, instead of skipping to the next one", () => {
  const refetch = vi.fn()
  useOrphanScanRun.mockImplementation(() => ({ data: undefined, isError: true, isLoading: false, isFetching: false, refetch }))
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={{ ...runQuery.data, filesFound: 400 } as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  fireEvent.click(getByRole("button", { name: "preferences.orphanScanPreview.loadMore" }))

  expect(useOrphanScanRun.mock.calls.map(([, , page]) => page.offset)).not.toContain(200)
  expect(refetch).toHaveBeenCalled()
})

it("marks the rows that only a link base directory brought in, counts them, and exports the mark", async () => {
  const linked = { ...files[1], linkBaseDirOnly: true }
  runQuery.data.files = [files[0], linked]
  runQuery.data.linkBaseDirFiles = 1
  getOrphanScanRun.mockResolvedValue({ files: [files[0], linked] })
  const { getByRole } = render(
    <TooltipProvider>
      <OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={runQuery.data as unknown as OrphanScanRun} />
    </TooltipProvider>
  )

  const marked = [...document.body.querySelectorAll("tbody tr")].map((tr) => tr.textContent?.includes("preferences.orphanScanPreview.linkBaseDirOnly"))
  expect(marked).toEqual([false, true])
  const badge = [...document.body.querySelectorAll("tbody [data-slot=badge]")].find((el) => el.textContent === "preferences.orphanScanPreview.linkBaseDirOnly")
  expect(badge?.previousElementSibling?.textContent).toBe(linked.filePath)
  expect(document.body.textContent).toContain("preferences.orphanScanPreview.linkBaseDirCount")

  fireEvent.click(getByRole("button", { name: "preferences.orphanScanPreview.exportCSV" }))
  await waitFor(() => expect(downloadBlob).toHaveBeenCalled())
  const rows = String(downloadBlob.mock.calls[0][0]).split("\n").map((line) => line.split(",")[2])
  expect(rows).toEqual(["Link base directory only", "no", "yes"])
})

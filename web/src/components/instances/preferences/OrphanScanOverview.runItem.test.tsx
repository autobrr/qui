/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render as rtlRender, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactElement } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIncognito } from "@/lib/incognito"
import type { OrphanScanRun } from "@/types"

const { getOrphanScanRun, incognito, i18n } = vi.hoisted(() => ({ getOrphanScanRun: vi.fn(), incognito: { on: false }, i18n: { language: "en" } }))
vi.mock("@/lib/api", () => ({ api: { getOrphanScanRun } }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, ...rtlRender(<QueryClientProvider client={client}><TooltipProvider>{ui}</TooltipProvider></QueryClientProvider>) }
}

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>()
  return {
    ...actual,
    useTranslation: () => ({
      i18n,
      t: (key: string, opts?: Record<string, unknown>) => {
        const value = opts?.total ?? opts?.count ?? opts?.deleted
        const size = opts?.size === undefined ? "" : `:${String(opts.size)}`
        return value === undefined ? key : `${key}:${String(value)}${size}`
      },
    }),
  }
})

import { OrphanScanRunItem } from "@/components/instances/preferences/OrphanScanRunItem"

function makeRun(overrides: Partial<OrphanScanRun> = {}): OrphanScanRun {
  return {
    id: 1,
    instanceId: 1,
    status: "completed",
    triggeredBy: "manual",
    scanPathCount: 0,
    filesFound: 0,
    filesDeleted: 0,
    foldersDeleted: 0,
    bytesReclaimed: 0,
    truncated: false,
    startedAt: "2026-01-01T00:00:00Z",
    completedAt: "2026-01-01T00:00:00Z",
    filesystemMode: "local",
    identityComplete: true,
    linkBaseDirCount: 0,
    filesKept: 0,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  getOrphanScanRun.mockReset()
  incognito.on = false
  vi.useRealTimers()
})

describe("OrphanScanRunItem", () => {
  const paths = ["/data/torrents/movies", "/data/torrents/cross-seed/MTV"]

  const copyButton = (container: HTMLElement) => container.querySelector("[aria-label='actions.copyValue']")

  it("expands a run that only has scan paths, loading them once after it opens", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    getOrphanScanRun.mockResolvedValue({ ...makeRun({ status: "scanning", scanPathCount: 2 }), scanPaths: paths, files: [] })
    const { client, container } = render(<OrphanScanRunItem run={makeRun({ status: "scanning", scanPathCount: 2 })} />)
    expect(getOrphanScanRun).not.toHaveBeenCalled()

    fireEvent.click(container.querySelector("button")!)

    expect(container.textContent).toContain("preferences.orphanScanOverview.scannedPaths:2")
    expect(container.textContent).toContain("preferences.orphanScanOverview.scanPathsLoading")
    expect(copyButton(container)).toBeNull()
    await waitFor(() => expect(container.textContent).toContain(paths.join("\n")))
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.scanPathsLoading")
    expect(copyButton(container)).not.toBeNull()

    fireEvent.click(container.querySelector("button")!)
    fireEvent.click(container.querySelector("button")!)
    await client.invalidateQueries({ queryKey: ["orphan-scan", 1] })
    await client.invalidateQueries({ queryKey: ["orphan-scan"] })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(getOrphanScanRun).toHaveBeenCalledTimes(1)
    expect(getOrphanScanRun).toHaveBeenCalledWith(1, 1, { limit: 1 })
  })

  it("shows fake scan paths and hides the error text of a failed run in incognito mode", async () => {
    incognito.on = true
    const fake = renderHook(() => useIncognito()).result.current
    const run = makeRun({ status: "failed", scanPathCount: 1, errorMessage: "walk /srv/planted: permission denied" })
    getOrphanScanRun.mockResolvedValue({ ...run, scanPaths: ["/srv/planted"], files: [] })
    const { container } = render(<OrphanScanRunItem run={run} />)

    fireEvent.click(container.querySelector("button")!)

    await waitFor(() => expect(container.textContent).toContain(fake.savePath("/srv/planted")))
    expect(container.textContent).toContain(fake.reason(run.errorMessage ?? ""))
    expect(container.textContent).not.toContain("planted")
  })

  it.each([
    { scanPaths: ["/data/downloads"], want: ["scannedPaths:1/data/downloads", "linkBaseDirsTotal:2/data/links\n/srv/links"], copies: 2 },
    { scanPaths: [], want: ["linkBaseDirsTotal:2/data/links\n/srv/links"], copies: 1 },
  ])("shows the link base directories beside $scanPaths.length scan paths", async ({ scanPaths, want, copies }) => {
    const run = makeRun({ scanPathCount: scanPaths.length, linkBaseDirCount: 2 })
    getOrphanScanRun.mockResolvedValue({ ...run, scanPaths, linkBaseDirs: ["/data/links", "/srv/links"], files: [] })
    const { container } = render(<OrphanScanRunItem run={run} />)

    fireEvent.click(container.querySelector("button")!)

    for (const text of want) await waitFor(() => expect(container.textContent).toContain(text))
    expect(container.textContent?.includes("scannedPaths")).toBe(scanPaths.length > 0)
    expect(container.querySelectorAll("[aria-label='actions.copyValue']")).toHaveLength(copies)
  })

  it("loads the link base directories that a running scan saves after its row opened", async () => {
    const run = makeRun({ status: "scanning", scanPathCount: 1 })
    getOrphanScanRun.mockResolvedValue({ ...run, scanPaths: ["/data/downloads"], files: [] })
    const { client, container, rerender } = render(<OrphanScanRunItem run={run} />)
    fireEvent.click(container.querySelector("button")!)
    await waitFor(() => expect(container.textContent).toContain("/data/downloads"))

    getOrphanScanRun.mockResolvedValue({ ...run, scanPaths: ["/data/downloads"], linkBaseDirs: ["/data/links"], files: [] })
    rerender(<QueryClientProvider client={client}><TooltipProvider><OrphanScanRunItem run={{ ...run, linkBaseDirCount: 1 }} /></TooltipProvider></QueryClientProvider>)

    expect(container.textContent).toContain("/data/downloads")
    expect(container.textContent).toContain("linkBaseDirsTotal:1preferences.orphanScanOverview.scanPathsLoading")
    await waitFor(() => expect(container.textContent).toContain("/data/links"))
  })

  it("shows each run its own paths when several runs are open", async () => {
    getOrphanScanRun.mockImplementation(async (instanceId: number, runId: number) => ({ scanPaths: [`/instance-${instanceId}/run-${runId}`] }))
    const runs = [makeRun({ id: 1, instanceId: 3, scanPathCount: 1 }), makeRun({ id: 2, instanceId: 3, scanPathCount: 1 })]
    const { container } = render(<>{runs.map((run) => <OrphanScanRunItem key={run.id} run={run} />)}</>)

    for (const button of container.querySelectorAll("button")) fireEvent.click(button)

    await waitFor(() => expect(container.textContent).toContain("/instance-3/run-1"))
    await waitFor(() => expect(container.textContent).toContain("/instance-3/run-2"))
  })

  it("shows an error line when the scan paths fail to load", async () => {
    getOrphanScanRun.mockRejectedValue(new Error("boom"))
    const { container } = render(<OrphanScanRunItem run={makeRun({ scanPathCount: 2, linkBaseDirCount: 1 })} />)

    fireEvent.click(container.querySelector("button")!)

    expect(container.textContent).not.toContain("preferences.orphanScanOverview.scanPathsLoadFailed")
    await waitFor(() => expect(container.textContent?.split("preferences.orphanScanOverview.scanPathsLoadFailed")).toHaveLength(3))
    expect(container.textContent).toContain("preferences.orphanScanOverview.scannedPaths:2")
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.scanPathsLoading")
    expect(copyButton(container)).toBeNull()
  })

  it("keeps the reclaimed size's number and unit together", () => {
    const { container } = render(<OrphanScanRunItem run={makeRun({ filesFound: 7, filesDeleted: 7, bytesReclaimed: 9.2 * 1024 ** 3 })} />)

    expect(container.textContent).toMatch(/9\.2\u00a0GiB/)
  })

  it("renders a run with no error and no scan paths as a plain row", () => {
    const { container } = render(<OrphanScanRunItem run={makeRun()} />)

    expect(container.querySelector("button")).toBeNull()
  })
  it.each([
    { status: "completed" as const, filesFound: 0 },
    { status: "preview_ready" as const, filesFound: 1 },
  ])("identifies a partial $status run before expanding it", ({ status, filesFound }) => {
    const warning = "Partial scan: /data/missing is unavailable"
    const { container } = render(
      <TooltipProvider>
        <OrphanScanRunItem run={makeRun({ status, filesFound, partial: true, errorMessage: warning })} />
      </TooltipProvider>
    )

    expect(container.textContent).toContain("preferences.orphanScanOverview.statusPartial")
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.statusClean")
    fireEvent.click(container.querySelector("button")!)
    expect(container.textContent).toContain(warning)
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.linkBaseDirsTotal")
    expect(getOrphanScanRun).not.toHaveBeenCalled()
  })

  it.each([
    { filesDeleted: 9, foldersDeleted: 3, want: ["deletedFiles:9", "deletedDirs:3"], omit: [] },
    { filesDeleted: 9, foldersDeleted: 0, want: ["deletedFiles:9"], omit: ["deletedDirs"] },
    { filesDeleted: 0, foldersDeleted: 3, want: ["deletedDirs:3"], omit: ["deletedFiles"] },
    { filesDeleted: 0, foldersDeleted: 0, want: ["deletedFiles:0"], omit: ["deletedDirs"] },
  ])("names $filesDeleted files and $foldersDeleted directories in the deleted stats", ({ filesDeleted, foldersDeleted, want, omit }) => {
    const { container } = render(<OrphanScanRunItem run={makeRun({ filesFound: 12, filesDeleted, foldersDeleted })} />)

    for (const fragment of want) expect(container.textContent).toContain(`preferences.orphanScanOverview.${fragment}`)
    for (const fragment of omit) expect(container.textContent).not.toContain(`preferences.orphanScanOverview.${fragment}`)
  })

  it.each([
    { filesDeleted: 3, filesKept: 5, want: ["deletedFiles:3", "keptFiles:5"], omit: [] },
    { filesDeleted: 0, filesKept: 5, want: ["keptFiles:5"], omit: ["deletedStats"] },
  ])("names the $filesKept entries that auto-cleanup kept beside $filesDeleted deleted files", ({ filesDeleted, filesKept, want, omit }) => {
    const { container } = render(<OrphanScanRunItem run={makeRun({ filesFound: filesDeleted + filesKept, filesDeleted, filesKept, linkBaseDirFiles: filesKept })} />)

    for (const fragment of want) expect(container.textContent).toContain(`preferences.orphanScanOverview.${fragment}`)
    for (const fragment of omit) expect(container.textContent).not.toContain(`preferences.orphanScanOverview.${fragment}`)
  })

  it.each([
    { stage: "torrents" as const, want: ["progressTorrents"] },
    { stage: "walking" as const, want: ["progressWalking:3", "progressFilesSeen:48211", "progressOrphans:12"] },
    { stage: "checking" as const, want: ["progressChecking"] },
    { stage: "saving" as const, want: ["progressSaving"] },
  ])("names the $stage stage of a running scan", ({ stage, want }) => {
    const progress = { stage, torrents: 1834, rootsDone: 1, rootsTotal: 3, filesSeen: 48211, orphansFound: 12 }
    const { container } = render(<OrphanScanRunItem run={makeRun({ status: "scanning", scanPathCount: 3, progress })} />)

    for (const fragment of want) expect(container.textContent).toContain(`preferences.orphanScanOverview.${fragment}`)
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.scanningPaths")
  })

  it("counts the scan paths of a running scan that has no progress", () => {
    const { container } = render(<OrphanScanRunItem run={makeRun({ status: "scanning", scanPathCount: 3 })} />)
    expect(container.textContent).toContain("preferences.orphanScanOverview.scanningPaths:3")
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.progress")
  })

  it("keeps a failed run failed when its scan was partial", () => {
    const { container } = render(<OrphanScanRunItem run={makeRun({ status: "failed", partial: true, errorMessage: "Deletion failed" })} />)
    expect(container.textContent).toContain("preferences.orphanScanOverview.statusFailed")
    expect(container.textContent).not.toContain("preferences.orphanScanOverview.statusPartial")
  })

})

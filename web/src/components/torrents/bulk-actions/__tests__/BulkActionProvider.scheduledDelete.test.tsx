/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, renderHook, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    bulkAction: vi.fn(),
    getDeleteCrossSeeds: vi.fn(),
    getUnregisteredDeleteWarning: vi.fn(),
    addCrossSeedBlocklist: vi.fn(),
    renameTorrent: vi.fn(),
    getTorrents: vi.fn(),
    exportTorrent: vi.fn(),
    getInstanceCapabilities: vi.fn(),
  },
}))

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

import "@/i18n"
import { TooltipProvider } from "@/components/ui/tooltip"
import { TorrentSelectionProvider, useTorrentSelectionContext, type TorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { api } from "@/lib/api"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { applyTorrentEdits, getTorrentEdits, resetTorrentEditsForTests } from "@/lib/pending-torrent-edits"
import type { ActionTarget } from "@/lib/torrent-selection"
import { makeFilters } from "@/test/mockFilters"
import { LIST_FACTS } from "@/test/mockListFacts"
import { makeTorrent } from "@/test/mockTorrent"
import type { ExperimentalFeature, ScheduledDeleteRow, Torrent } from "@/types"
import { toast } from "sonner"
import { BulkActionProvider } from "../BulkActionProvider"
import { useBulkActions } from "../bulk-actions-context"
import { resetPendingListRefetchesForTests } from "../bulk-action-requests"

const mockedApi = vi.mocked(api, true)
const mockedToast = vi.mocked(toast)

const INSTANCE_ID = 7
const HASH_A = "abcdef0123456789abcdef0123456789abcdef71"
const HASH_B = "abcdef0123456789abcdef0123456789abcdef72"
const HASH_C = "abcdef0123456789abcdef0123456789abcdef73"

const priorSchedule: ScheduledDeleteRow = { seeding_time_seconds: 3 * 86400, ratio: 2, delete_files: true, block_cross_seeds: true }
const nextSchedule: ScheduledDeleteRow = { seeding_time_seconds: 7 * 86400, ratio: 1, delete_files: false }

function pendingRequest<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush(times = 1) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function ticksTarget(...previewTorrents: Torrent[]): ActionTarget {
  return { kind: "ticks", hashes: previewTorrents.map(t => t.hash), count: previewTorrents.length, previewTorrents }
}

function selectAllTarget(count: number, ...previewTorrents: Torrent[]): ActionTarget {
  return { kind: "selectAll", selectAll: { filters: makeFilters(), search: "" }, count, previewTorrents }
}

function renderScheduledModule(
  published: Partial<TorrentSelectionSummary> & { actionTarget: ActionTarget },
  experimentalFeatures: ExperimentalFeature[] = ["scheduledDelete"]
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  queryClient.setQueryData(["application-info"], { experimentalFeatures })
  const refetchSpy = vi.spyOn(queryClient, "refetchQueries")
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <TorrentSelectionProvider>
          <BulkActionProvider>{children}</BulkActionProvider>
        </TorrentSelectionProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  const { result } = renderHook(() => {
    const { publishSummary } = useTorrentSelectionContext()
    return { ...useBulkActions(), publish: publishSummary }
  }, { wrapper })
  const select = (next: Partial<TorrentSelectionSummary> & { actionTarget: ActionTarget }) => act(() => {
    result.current.publish({ instanceId: INSTANCE_ID, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS, ...next })
  })
  select(published)
  return { result, queryClient, refetchSpy, select }
}

function shownSchedule(torrents: Torrent[], viewInstanceId = INSTANCE_ID) {
  return applyTorrentEdits(torrents, getTorrentEdits(), viewInstanceId).rows.map(row => row.scheduled_delete)
}

function undoActionOfToast(index = mockedToast.success.mock.calls.length - 1) {
  const options = mockedToast.success.mock.calls[index]?.[1] as { action?: { label: string; onClick: () => void } } | undefined
  return options?.action
}

function buttonByText(label: string) {
  return Array.from(document.querySelectorAll("button")).find(btn => btn.textContent === label)
}

async function openAndSchedule(
  pick: ReturnType<typeof useBulkActions>["pick"],
  options?: { days?: string; button?: string; checkCrossSeeds?: boolean }
) {
  act(() => pick("torrent.delete"))
  await flush()
  if (options?.checkCrossSeeds) {
    fireEvent.click(buttonByText("Check")!)
    await flush(2)
    fireEvent.click(document.getElementById("deleteCrossSeeds")!)
  }
  if (!options?.button) fireEvent.click(document.getElementById("deleteLater")!)
  if (options?.days) fireEvent.change(document.getElementById("deleteLaterDays")!, { target: { value: options.days } })
  fireEvent.click(buttonByText(options?.button ?? "Schedule delete")!)
  await flush(2)
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  resetTorrentEditsForTests()
  resetPendingListRefetchesForTests()
  mockedApi.bulkAction.mockResolvedValue(undefined)
  mockedApi.getInstanceCapabilities.mockResolvedValue({ supportsRenameTorrent: true, supportsSetComment: true, supportsTorrentExport: true } as never)
  mockedApi.getUnregisteredDeleteWarning.mockResolvedValue({ count: 0, trackers: [] })
  mockedApi.getDeleteCrossSeeds.mockResolvedValue({ matches: [], uncheckedInstances: [] })
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("BulkActionProvider scheduled delete undo and cancel", () => {
  it("hides Delete later and Cancel scheduled delete on a scheduled torrent while the Experimental feature is off", async () => {
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })) }, [])
    act(() => result.current.pick("torrent.delete"))
    await flush()
    expect(document.getElementById("deleteLater")).toBeNull()
    expect(buttonByText("Cancel scheduled delete")).toBeUndefined()
  })

  it("shows Undo after scheduling ticked rows and restores each torrent including blockCrossSeeds", async () => {
    const unscheduled = makeTorrent({ hash: HASH_A })
    const replaced = makeTorrent({ hash: HASH_B, scheduled_delete: priorSchedule })
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(unscheduled, replaced) })

    await openAndSchedule(result.current.pick)
    const undo = undoActionOfToast()
    expect(undo?.label).toBe("Undo")

    mockedApi.bulkAction.mockClear()
    const cancelReq = pendingRequest()
    const restoreReq = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(cancelReq.promise).mockReturnValueOnce(restoreReq.promise)

    act(() => undo!.onClick())
    await flush()

    const scheduledRows = [
      { ...unscheduled, scheduled_delete: nextSchedule },
      { ...replaced, scheduled_delete: nextSchedule },
    ]
    expect(shownSchedule(scheduledRows)).toEqual([undefined, priorSchedule])
    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "cancelScheduledDelete", hashes: [HASH_A], selectAll: false })],
    ])

    cancelReq.resolve()
    await flush()
    expect(mockedApi.bulkAction.mock.calls[1]).toEqual([
      INSTANCE_ID,
      expect.objectContaining({
        action: "scheduleDelete",
        hashes: [HASH_B],
        selectAll: false,
        seedingTimeSeconds: 3 * 86400,
        ratio: 2,
        deleteFiles: true,
        blockCrossSeeds: true,
      }),
    ])
    restoreReq.resolve()
    await flush()
  })

  it("keeps saved deleteFiles and blockCrossSeeds when updating a shared schedule even without a cross-seed tag", async () => {
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })) })

    act(() => result.current.pick("torrent.delete"))
    await flush()
    expect(document.getElementById("deleteFiles")!.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(document.getElementById("deleteLater")!)
    expect(document.getElementById("deleteFiles")!.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(document.getElementById("deleteLater")!)
    expect(document.getElementById("deleteFiles")!.getAttribute("aria-checked")).toBe("true")
    fireEvent.change(document.getElementById("deleteLaterDays")!, { target: { value: "10" } })
    fireEvent.click(buttonByText("Update schedule")!)
    await flush(2)

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({
      action: "scheduleDelete",
      hashes: [HASH_A],
      seedingTimeSeconds: 10 * 86400,
      ratio: 2,
      deleteFiles: true,
      blockCrossSeeds: true,
    })]])
  })

  it("offers no Undo when the schedule takes in cross-seeds that were not ticked, since two cached lists can disagree on their earlier schedule", async () => {
    const selected = makeTorrent({ hash: HASH_A })
    mockedApi.getDeleteCrossSeeds.mockResolvedValue({
      matches: [{
        instanceId: INSTANCE_ID, instanceName: "primary", hash: HASH_B, name: "Cross-Seed Release",
        category: "", size: 1024, progress: 1, state: "uploading", tags: "cross-seed",
        tracker: "https://tracker.example.invalid/announce", savePath: "/data", contentPath: "/data/file",
        matchType: "content_path",
      }],
      uncheckedInstances: [],
    })
    const { result, queryClient } = renderScheduledModule({ actionTarget: ticksTarget(selected) })
    queryClient.setQueryData(["torrents-list", INSTANCE_ID, "current"], { torrents: [selected, makeTorrent({ hash: HASH_B })] })
    queryClient.setQueryData(["torrents-list", INSTANCE_ID, "earlier"], { torrents: [makeTorrent({ hash: HASH_B, scheduled_delete: priorSchedule })] })

    await openAndSchedule(result.current.pick, { checkCrossSeeds: true })

    expect(mockedApi.bulkAction).toHaveBeenCalledWith(INSTANCE_ID, expect.objectContaining({
      action: "scheduleDelete",
      hashes: expect.arrayContaining([HASH_A, HASH_B]),
    }))
    expect(undoActionOfToast()).toBeUndefined()
  })

  it("remembers the delete-files choice that the dialog shows while it edits a shared schedule", async () => {
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })) })
    const deleteFilesChecked = () => document.getElementById("deleteFiles")!.getAttribute("aria-checked")

    act(() => result.current.pick("torrent.delete"))
    await flush()
    expect(deleteFilesChecked()).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Remember delete files preference" }))
    await flush()
    fireEvent.click(document.getElementById("deleteLater")!)
    expect(deleteFilesChecked()).toBe("true")

    fireEvent.click(document.getElementById("deleteLater")!)
    fireEvent.click(document.getElementById("deleteFiles")!)
    expect(deleteFilesChecked()).toBe("false")
    fireEvent.click(document.getElementById("deleteLater")!)
    expect(deleteFilesChecked()).toBe("false")
  })

  it("skips the restore of a torrent that the user cancelled while Undo waited for an earlier step", async () => {
    const unscheduled = makeTorrent({ hash: HASH_A })
    const replaced = makeTorrent({ hash: HASH_B, scheduled_delete: priorSchedule })
    const { result, select } = renderScheduledModule({ actionTarget: ticksTarget(unscheduled, replaced) })

    await openAndSchedule(result.current.pick)
    const undo = undoActionOfToast()
    mockedApi.bulkAction.mockClear()
    const firstStep = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(firstStep.promise)
    act(() => undo!.onClick())
    await flush()

    select({ actionTarget: ticksTarget({ ...replaced, scheduled_delete: nextSchedule }) })
    act(() => result.current.pick("torrent.cancel-scheduled-delete"))
    await flush()
    firstStep.resolve()
    await flush(2)

    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "cancelScheduledDelete", hashes: [HASH_A] })],
      [INSTANCE_ID, expect.objectContaining({ action: "cancelScheduledDelete", hashes: [HASH_B] })],
    ])
  })

  it("ignores a stale Undo toast after the torrent was scheduled again", async () => {
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(makeTorrent({ hash: HASH_A })) })
    await openAndSchedule(result.current.pick)
    const firstUndo = undoActionOfToast(0)
    await openAndSchedule(result.current.pick, { days: "14" })

    mockedApi.bulkAction.mockClear()
    act(() => firstUndo!.onClick())
    await flush()
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
  })

  it("turns an earlier Undo stale when Select all cancels torrents that the list has not loaded", async () => {
    const replaced = makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })
    const { result, select } = renderScheduledModule({ actionTarget: ticksTarget(replaced) })
    await openAndSchedule(result.current.pick, { button: "Update schedule", days: "10" })
    const undo = undoActionOfToast()

    select({ actionTarget: selectAllTarget(25, makeTorrent({ hash: HASH_B, scheduled_delete: nextSchedule })) })
    act(() => result.current.pick("torrent.cancel-scheduled-delete"))
    await flush(2)
    mockedApi.bulkAction.mockClear()
    act(() => undo!.onClick())
    await flush(2)

    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
  })

  it("shows no Undo after scheduling with Select all", async () => {
    const { result } = renderScheduledModule({ actionTarget: selectAllTarget(25, makeTorrent({ hash: HASH_A })) })
    await openAndSchedule(result.current.pick)
    expect(mockedToast.success).toHaveBeenCalledTimes(1)
    expect(undoActionOfToast()).toBeUndefined()
  })

  it("cancels scheduled deletes optimistically, announces that cross-seeds are allowed again, and rolls back on failure", async () => {
    const scheduled = makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })
    const unscheduled = makeTorrent({ hash: HASH_B })
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(scheduled, unscheduled) })

    const req = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(req.promise)
    act(() => result.current.pick("torrent.cancel-scheduled-delete"))
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "cancelScheduledDelete", hashes: [HASH_A], selectAll: false })],
    ])
    expect(shownSchedule([scheduled, unscheduled])).toEqual([undefined, undefined])

    req.resolve()
    await flush()
    expect(mockedToast.success).toHaveBeenCalledWith(
      "Cancelled the scheduled delete of 1 torrent",
      { description: "Cross-seeds are allowed again." }
    )

    resetTorrentEditsForTests()
    mockedToast.error.mockClear()
    const failReq = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(failReq.promise)
    act(() => result.current.pick("torrent.cancel-scheduled-delete"))
    await flush()
    expect(shownSchedule([scheduled])).toEqual([undefined])

    failReq.reject(new Error("permission denied"))
    await flush()
    expect(shownSchedule([scheduled])).toEqual([priorSchedule])
    expect(mockedToast.error).toHaveBeenCalledWith(
      "Failed to cancel the scheduled delete of 1 torrent",
      { description: "permission denied" }
    )
  })

  it("cancels from the Delete dialog footer button and closes the dialog", async () => {
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })) })
    act(() => result.current.pick("torrent.delete"))
    await flush()
    fireEvent.click(buttonByText("Cancel scheduled delete")!)
    await flush(2)
    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "cancelScheduledDelete", hashes: [HASH_A], selectAll: false })],
    ])
    expect(document.querySelector("[role=alertdialog]")).toBeNull()
  })

  it("shows the partial-failure error toast and removes unsaved clocks without waiting for a stalled list reload", async () => {
    const rowA = { ...makeTorrent({ hash: HASH_A }), instanceId: INSTANCE_ID } as Torrent
    const rowC = { ...makeTorrent({ hash: HASH_C }), instanceId: 9 } as Torrent
    const actionTarget: ActionTarget = {
      kind: "ticks",
      hashes: [],
      targets: [{ instanceId: INSTANCE_ID, hash: HASH_A }, { instanceId: 9, hash: HASH_C }],
      count: 2,
      previewTorrents: [rowA, rowC],
    }
    const { result, refetchSpy } = renderScheduledModule({ instanceId: ALL_INSTANCES_ID, instanceIds: [INSTANCE_ID, 9], actionTarget })
    refetchSpy.mockReturnValue(new Promise(() => {}))
    mockedApi.bulkAction.mockRejectedValueOnce(new Error("instance 9 offline"))

    await openAndSchedule(result.current.pick)
    expect(mockedToast.error).toHaveBeenCalledWith(
      "Not every torrent was scheduled",
      { description: "instance 9 offline A clock marks each torrent that is." }
    )
    expect(shownSchedule([rowA, rowC], ALL_INSTANCES_ID)).toEqual([undefined, undefined])
    expect(refetchSpy).toHaveBeenCalledTimes(1)
  })

  it("ignores cancelScheduledDelete while the Experimental feature is off", async () => {
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule })) }, [])
    act(() => result.current.pick("torrent.cancel-scheduled-delete"))
    await flush()
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
  })

  it("rolls back optimistic undo changes and shows an error toast when undo fails", async () => {
    const unscheduled = makeTorrent({ hash: HASH_A })
    const { result } = renderScheduledModule({ actionTarget: ticksTarget(unscheduled) })
    await openAndSchedule(result.current.pick)

    const undo = undoActionOfToast()
    const failUndo = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(failUndo.promise)
    act(() => undo!.onClick())
    await flush()
    const scheduledRow = { ...unscheduled, scheduled_delete: nextSchedule }
    expect(shownSchedule([scheduledRow])).toEqual([undefined])

    failUndo.reject(new Error("server down"))
    await flush()
    expect(shownSchedule([scheduledRow])).toEqual([nextSchedule])
    expect(mockedToast.error).toHaveBeenCalledWith("Failed to undo the scheduled delete", { description: "server down" })
  })

  it("announces cross-seeds allowed again without a partial count when cancelling Select all with unloaded rows", async () => {
    const actionTarget = selectAllTarget(30, makeTorrent({ hash: HASH_A, scheduled_delete: priorSchedule }))
    const { result } = renderScheduledModule({ actionTarget })
    act(() => result.current.pick("torrent.cancel-scheduled-delete"))
    await flush(2)
    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "cancelScheduledDelete", selectAll: true })],
    ])
    expect(mockedToast.success).toHaveBeenCalledWith("Cancelled scheduled deletes", { description: "Cross-seeds are allowed again." })
  })
})

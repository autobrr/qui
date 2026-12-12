/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react"
import { useMemo, useState, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"

vi.mock("@/lib/api", () => ({
  api: { bulkAction: vi.fn(), getDeleteCrossSeeds: vi.fn(), getUnregisteredDeleteWarning: vi.fn(), addCrossSeedBlocklist: vi.fn(), renameTorrent: vi.fn(), getTorrents: vi.fn(), getTorrentField: vi.fn(), exportTorrent: vi.fn(), getInstanceCapabilities: vi.fn() },
}))

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const stubs = vi.hoisted(() => ({ confirmArgs: {} as Record<string, unknown[]> }))
vi.mock("@/components/torrents/TorrentDialogs", async (importOriginal) => {
  const { createElement } = await import("react")
  type StubProps = Record<string, unknown> & { open: boolean; onConfirm: (...args: unknown[]) => void; onOpenChange: (open: boolean) => void }
  const stub = (name: string, show: (props: StubProps) => unknown[]) => (props: StubProps) => props.open ? createElement("div", { role: "dialog" },
    createElement("h2", null, name),
    createElement("p", null, show(props).map(value => JSON.stringify(value)).join(" ")),
    createElement("button", { onClick: () => props.onConfirm(...(stubs.confirmArgs[name] ?? [])) }, `confirm:${name}`)
  ) : null
  return {
    ...(await importOriginal<typeof import("@/components/torrents/TorrentDialogs")>()),
    TagEditorDialog: stub("tags", p => [p.hashCount, p.availableTags, p.isLoadingTags]),
    SetCategoryDialog: stub("category", p => [p.hashCount, Object.keys(p.availableCategories as object), p.isLoadingCategories, p.useSubcategories, p.initialCategory]),
    SetLocationDialog: stub("location", p => [p.hashCount, p.instanceId, p.capabilities, p.initialLocation]),
    ShareLimitDialog: stub("shareLimit", p => [p.hashCount, p.instanceIds]),
    SpeedLimitsDialog: stub("speedLimits", p => [p.hashCount]),
    SetCommentDialog: stub("comment", p => [p.hashCount, p.instanceId, p.torrentHash]),
    RenameTorrentDialog: stub("rename", p => [p.currentName]),
  }
})

vi.mock("@/components/transfers/TransferDialog", async () => {
  const { createElement } = await import("react")
  return {
    TransferDialog: (p: { open: boolean; sourceInstanceId: number; hash: string; name: string; onStarted: () => void }) => p.open ? createElement("div", { role: "dialog" },
      createElement("h2", null, "transfer"), createElement("p", null, JSON.stringify([p.sourceInstanceId, p.hash, p.name])),
      createElement("button", { onClick: p.onStarted }, "started")) : null,
  }
})
vi.mock("@/components/transfers/TransferBatchDialog", async () => {
  const { createElement } = await import("react")
  return {
    TransferBatchDialog: (p: { open: boolean; sourceInstanceId: number; actionTarget: ActionTarget }) => p.open ? createElement("div", { role: "dialog" },
      createElement("h2", null, "transferBatch"), createElement("p", null, JSON.stringify([p.sourceInstanceId, p.actionTarget.count, p.actionTarget.kind === "ticks" ? p.actionTarget.hashes : null]))) : null,
  }
})
vi.mock("@/components/shares/ShareDialog", async () => {
  const { createElement } = await import("react")
  return {
    ShareDialog: (p: { open: boolean; instanceId: number; torrents: unknown[] }) => p.open ? createElement("div", { role: "dialog" },
      createElement("h2", null, "share"), createElement("p", null, JSON.stringify([p.instanceId, p.torrents]))) : null,
  }
})

const translation = vi.hoisted(() => ({
  t: (key: string, opts?: Record<string, unknown>) => opts && "count" in opts ? `${key}/${opts.count}` : opts && "size" in opts ? `${key}/${opts.size}` : opts && "name" in opts ? `${key}/${opts.name}` : key,
}))
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => translation,
}))

import "@/i18n"

import { BulkActionProvider } from "../BulkActionProvider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useBulkActions } from "../bulk-actions-context"
import { TorrentSelectionProvider, useTorrentSelectionContext, type TorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { useTorrentSelectionMembership } from "@/hooks/useTorrentSelectionMembership"
import { useTorrentTableNotifications } from "@/hooks/torrent-table/useTorrentTableNotifications"
import { instanceCapabilitiesQuery } from "@/hooks/useInstanceCapabilities"
import { api } from "@/lib/api"
import { BULK_ACTION_IDS, type BulkActionId } from "@/lib/bulk-actions"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { resetPendingListRefetchesForTests } from "../bulk-action-requests"
import { applyTorrentEdits, getTorrentEdits, resetTorrentEditsForTests } from "@/lib/pending-torrent-edits"
import type { TorrentActionTarget } from "@/lib/torrent-action-targets"
import { buildActionTarget, EMPTY_ACTION_TARGET, hasSelection, type ActionTarget, type SelectAllTarget } from "@/lib/torrent-selection"
import { makeFilters } from "@/test/mockFilters"
import { LIST_FACTS } from "@/test/mockListFacts"
import { makeTorrent } from "@/test/mockTorrent"
import { formatBytes } from "@/lib/utils"
import type { LocalCrossSeedMatch, Torrent, TorrentResponse } from "@/types"
import { toast } from "sonner"

const mockedApi = vi.mocked(api, true)
const mockedToast = vi.mocked(toast, true)

const INSTANCE_ID = 7

function makeHarness() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const refetchSpy = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue(undefined)
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue(undefined)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <TorrentSelectionProvider>
          <BulkActionProvider>{children}</BulkActionProvider>
        </TorrentSelectionProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return { queryClient, wrapper, refetchSpy, invalidateSpy }
}

function renderModule(published?: Partial<TorrentSelectionSummary> & { actionTarget: ActionTarget }) {
  const harness = makeHarness()
  const { result } = renderHook(() => {
    const { selection, dispatch, publishSummary } = useTorrentSelectionContext()
    return { ...useBulkActions(), publish: publishSummary, selection, dispatchSelection: dispatch }
  }, { wrapper: harness.wrapper })
  const publish = (value: Partial<TorrentSelectionSummary> & { actionTarget: ActionTarget }) => act(() => {
    result.current.publish({ instanceId: INSTANCE_ID, totalSize: 0, excludedSize: 0, ...value, listFacts: value.listFacts ?? LIST_FACTS })
  })
  if (published) publish(published)
  return { ...harness, result, publish }
}

function ticks(...hashes: string[]): ActionTarget {
  return { kind: "ticks", hashes, count: hashes.length, previewTorrents: hashes.map(hash => makeTorrent({ hash })) }
}

function pairs(targets: TorrentActionTarget[], previewTorrents: Torrent[] = []): ActionTarget {
  return { kind: "ticks", hashes: [], targets, count: targets.length, previewTorrents }
}

function selectAll(count: number, part: Partial<SelectAllTarget> = {}, loaded: string[] = []): ActionTarget {
  return { kind: "selectAll", selectAll: { filters: makeFilters(), search: "", ...part }, count, previewTorrents: loaded.map(hash => makeTorrent({ hash })) }
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

function shownRows(...hashes: string[]) {
  return applyTorrentEdits(hashes.map(hash => makeTorrent({ hash, name: `name of ${hash}`, category: "old", state: "uploading", progress: 1 })), getTorrentEdits(), INSTANCE_ID).rows
}

function pendingRequest() {
  let settle: { resolve: () => void; reject: (error: Error) => void } = { resolve: () => {}, reject: () => {} }
  const promise = new Promise<never>((resolve, reject) => {
    settle = { resolve: () => resolve(undefined as never), reject }
  })
  return { promise, ...settle }
}

function clickTryAgain(options: unknown) {
  const action = typeof options === "object" && options !== null && "action" in options ? options.action : undefined
  if (typeof action !== "object" || action === null || !("onClick" in action) || typeof action.onClick !== "function") throw new Error("no Try again")
  action.onClick()
}

function dialogTitle() {
  return document.body.querySelector("[role=\"dialog\"] h2, [role=\"alertdialog\"] h2")?.textContent ?? null
}

function clickButton(text: string) {
  const button = Array.from(document.body.querySelectorAll("button")).find(b => b.textContent === text)
  if (!button) throw new Error(`no button ${text}`)
  fireEvent.click(button)
}

const countListRefetches = (refetchSpy: ReturnType<typeof makeHarness>["refetchSpy"]) =>
  refetchSpy.mock.calls.filter(call => {
    const key = (call[0] as { queryKey?: unknown[] } | undefined)?.queryKey
    return Array.isArray(key) && key[0] === "torrents-list"
  }).length

beforeEach(() => {
  stubs.confirmArgs = {}
  vi.useFakeTimers()
  resetPendingListRefetchesForTests()
  resetTorrentEditsForTests()
  localStorage.clear()
  mockedApi.bulkAction.mockResolvedValue(undefined as never)
  mockedApi.getUnregisteredDeleteWarning.mockResolvedValue({ count: 0, trackers: [] })
  mockedApi.getInstanceCapabilities.mockResolvedValue({
    supportsRenameTorrent: true,
    supportsSetComment: true,
    supportsTorrentExport: true,
  } as never)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("bulk action module - requests", () => {
  it("sends a pick for the published Action target to the instance of the page", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1", "h2"), instanceIds: [INSTANCE_ID] })

    act(() => result.current.pick("torrent.pause"))
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "pause", hashes: ["h1", "h2"], selectAll: false, instanceIds: [INSTANCE_ID] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.pause/2")
  })

  it("sends the direction of a toggle and names it in the toast", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.sequential-download-off"))
    await flush()

    expect(mockedApi.bulkAction.mock.calls[0][1]).toMatchObject({ action: "toggleSequentialDownload", enable: false })
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.toggleSequentialDownloadDisable/1")
  })

  it("names the action and the count of the request in a failure toast", async () => {
    mockedApi.bulkAction.mockRejectedValueOnce(new Error("qbit down"))
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.top-priority"))
    await flush()

    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.topPriority/2", { description: "qbit down", action: expect.objectContaining({ label: "actionToasts.tryAgain" }) })
  })

  it("resume uses the 2000ms refetch branch", async () => {
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.resume"))
    await flush()

    refetchSpy.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999)
    })
    expect(refetchSpy).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    const refetchedKeys = refetchSpy.mock.calls.map(c => (c[0] as { queryKey: unknown[] }).queryKey[0])
    expect(refetchedKeys).toContain("torrents-list")
  })

  it("schedules a follow-up list refetch after the first one", async () => {
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.pause"))
    await flush()
    expect(mockedApi.bulkAction).toHaveBeenCalledTimes(1)
    expect(countListRefetches(refetchSpy)).toBe(0)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(countListRefetches(refetchSpy)).toBe(2)
  })

  it("a burst of picks collapses into one trailing refetch pair", async () => {
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1") })

    for (const action of ["torrent.pause", "torrent.resume", "torrent.pause", "torrent.resume", "torrent.pause"] as const) {
      act(() => result.current.pick(action))
      await flush()
    }
    expect(mockedApi.bulkAction).toHaveBeenCalledTimes(5)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000)
    })
    expect(countListRefetches(refetchSpy)).toBe(2)
  })
})

describe("Select all confirmation on a partial page", () => {
  const rows = [..."abcde"].map(char => makeTorrent({ hash: char.repeat(40) }))
  const [a, b, c, d, e] = rows
  const view = { instanceId: INSTANCE_ID, filters: makeFilters(), search: "", sort: "added_on", order: "desc", groupCopies: false } as const
  const page = { torrents: [a, b], total: 5, hasMore: true }
  const excluded = [b.hash, c.hash, d.hash, e.hash]

  function renderPage(keep = a, complete = false) {
    const { result } = renderHook(() => {
      const [snapshot, setSnapshot] = useState<TorrentResponse>(complete ? { torrents: rows, total: 5, hasMore: false } : page)
      const { selection, dispatch, publishSummary } = useTorrentSelectionContext()
      const { reconcileSelection, verifySingle } = useTorrentSelectionMembership(view, false)
      const listFacts = useMemo(() => ({ ...LIST_FACTS, verifySingle }), [verifySingle])
      const actionTarget = useMemo(() => buildActionTarget(selection, {
        ...view, columnFilters: null, isCrossInstance: false,
      }, { loaded: snapshot.torrents, ticked: [], totalCount: snapshot.total }), [selection, snapshot])
      useTorrentTableNotifications({
        ...snapshot, instanceId: INSTANCE_ID, totalCount: 5, onSelectionChange: publishSummary, listFacts, actionTarget,
        totalSize: 0, excludedSize: 0, isLoading: false, supportsTrackerHealth: false, allowSubcategories: false,
      })
      const update = (data = snapshot) => {
        setSnapshot(data)
        reconcileSelection(data)
      }
      return { ...useBulkActions(), dispatch, actionTarget, update }
    }, { wrapper: makeHarness().wrapper })
    act(() => {
      result.current.dispatch({ type: "selectAll" })
      result.current.dispatch({ type: "tick", checked: false, keys: rows.filter(row => row !== keep).map(row => row.hash) })
    })
    act(() => result.current.update())
    return result
  }

  it("asks before Recheck when an off-page replacement leaves the same page and total", async () => {
    const action = "recheck"
    mockedApi.getTorrents.mockResolvedValueOnce({ torrents: [c, d, e], total: 3 })
      .mockResolvedValue({ torrents: [d, e], total: 2 })
    mockedApi.getTorrentField.mockResolvedValueOnce({ values: [], total: 2 })
    const result = renderPage()
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
    act(() => result.current.update())
    expect(result.current.actionTarget.count).toBe(1)
    act(() => result.current.pick(`torrent.${action}`))
    await flush()
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    expect(result.current.actionTarget.count).toBe(2)
    expect(alertTitle()).toBe(`${action}Dialog.title/2`)
    act(() => result.current.update())
    expect(mockedApi.getTorrentField).toHaveBeenCalledTimes(1)
    clickButton(`${action}Dialog.confirm`)
    await flush()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action, selectAll: true, excludeHashes: excluded })]])
    expect(mockedApi.bulkAction.mock.calls[0][1].requireSingle).toBeFalsy()
  })

  it("checks again when a verified pair shrinks to one and grows back", async () => {
    mockedApi.getTorrents.mockResolvedValue({ torrents: [c, d, e], total: 3 })
    mockedApi.getTorrentField.mockResolvedValueOnce({ values: [], total: 2 })
      .mockResolvedValueOnce({ values: [], total: 1 })
      .mockResolvedValueOnce({ values: [], total: 2 })
    const result = renderPage()
    await flush()
    act(() => result.current.pick("torrent.recheck"))
    await flush()
    expect(alertTitle()).toBe("recheckDialog.title/2")
    clickButton("recheckDialog.confirm")
    await flush()
    act(() => result.current.pick("torrent.reannounce"))
    await flush()
    expect(alertTitle()).toBeNull()
    expect(mockedApi.bulkAction.mock.calls[1]?.[1]).toMatchObject({ action: "reannounce", requireSingle: true })
    expect(result.current.actionTarget.count).toBe(1)
    act(() => result.current.pick("torrent.recheck"))
    await flush()
    expect(alertTitle()).toBe("recheckDialog.title/2")
    expect(mockedApi.bulkAction).toHaveBeenCalledTimes(2)
  })

  it("keeps a verified off-page single through an unrelated speed update", async () => {
    const answer = { torrents: [d, e], total: 2 }
    let finish!: (response: { values: string[]; total: number }) => void
    mockedApi.getTorrents.mockResolvedValueOnce(answer)
    mockedApi.getTorrentField.mockReturnValueOnce(new Promise(done => { finish = done }))
    const result = renderPage(c)
    await flush()
    act(() => result.current.pick("torrent.reannounce"))
    act(() => result.current.update({ ...page, torrents: [{ ...a, upspeed: 123 }, b] }))
    finish({ values: [], total: 1 })
    await flush()
    expect(alertTitle()).toBeNull()
    expect(mockedApi.bulkAction.mock.calls[0]?.[1]).toMatchObject({
      action: "reannounce", requireSingle: true, selectAll: true, excludeHashes: [a.hash, b.hash, d.hash, e.hash],
    })
  })

  it("uses a complete list without another read", async () => {
    const result = renderPage(a, true)
    act(() => result.current.pick("torrent.recheck"))
    await flush()
    expect(mockedApi.getTorrents).not.toHaveBeenCalled()
    expect(mockedApi.getTorrentField).not.toHaveBeenCalled()
    expect(mockedApi.bulkAction.mock.calls[0][1]).toMatchObject({ action: "recheck", requireSingle: true, selectAll: true })
  })

  it("waits for a verified count when the last poll has expired", async () => {
    const result = renderPage(a, true)
    act(() => result.current.update({ torrents: rows, total: 5, cacheMetadata: { isStale: true, source: "cache", age: 3 } }))
    mockedApi.getTorrentField.mockResolvedValueOnce({ values: [], total: 1 })
    act(() => result.current.pick("torrent.recheck"))
    await flush()
    expect(mockedApi.getTorrentField.mock.calls[0]?.[2]).toMatchObject({ selectAll: true, excludeHashes: excluded })
    expect(mockedApi.bulkAction.mock.calls[0]?.[1]).toMatchObject({ action: "recheck", requireSingle: true })
  })

  it.each(["scope", "tick", "error", "partial", "timeout", "replacement"])("does not run after an invalid verification (%s)", async reason => {
    const answer = { torrents: [c, d, e], total: 3 }
    mockedApi.getTorrents.mockResolvedValueOnce(answer).mockResolvedValue({ torrents: [b, d, e], total: 3 })
    const result = renderPage()
    await flush()
    let finish!: (response: { values: string[]; total: number }) => void
    if (reason === "error") mockedApi.getTorrentField.mockRejectedValueOnce(new Error("offline"))
    else mockedApi.getTorrentField.mockReturnValueOnce(new Promise(done => { finish = done }))
    act(() => result.current.pick("torrent.recheck"))
    if (reason === "scope") act(() => result.current.dispatch({ type: "scope", scope: "changed" }))
    if (reason === "tick") act(() => result.current.dispatch({ type: "tick", keys: [b.hash], checked: true }))
    if (reason === "timeout") act(() => vi.advanceTimersByTime(10000))
    if (reason === "replacement") act(() => result.current.update({ ...page, torrents: [a, c] }))
    if (reason === "partial") act(() => result.current.update({ ...page, partialResults: true }))
    if (reason !== "error") finish({ values: [], total: 1 })
    await flush()
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    expect(alertTitle()).toBeNull()
    expect(mockedToast.error).toHaveBeenCalledTimes(reason === "scope" || reason === "tick" ? 0 : 1)
  })
})

describe("bulk action module - confirmations", () => {
  it("asks before a Recheck of more than 1 torrent, and runs a Recheck of 1 torrent at once", async () => {
    const { result, publish } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.recheck"))
    await flush()
    expect(alertTitle()).toBe("recheckDialog.title/2")
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()

    clickButton("recheckDialog.confirm")
    await flush()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "recheck", hashes: ["h1", "h2"] })]])
    expect(alertTitle()).toBeNull()

    publish({ actionTarget: ticks("solo") })
    act(() => result.current.pick("torrent.reannounce"))
    await flush()
    expect(alertTitle()).toBeNull()
    expect(mockedApi.bulkAction.mock.calls[1]).toEqual([INSTANCE_ID, expect.objectContaining({ action: "reannounce", hashes: ["solo"] })])
  })

  it("pins a Recheck of 1 torrent to its instance so the Unified view does not fan out by hash", async () => {
    const { result } = renderModule({ instanceId: 0, instanceIds: [3, 4, 5], actionTarget: pairs([{ instanceId: 3, hash: "shared" }]) })

    act(() => result.current.pick("torrent.recheck"))
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[0, expect.objectContaining({ action: "recheck", hashes: [], targets: [{ instanceId: 3, hash: "shared" }] })]])
  })

  it("keeps the direction of automatic management, and the confirm sends it for the Action target", async () => {
    const { result } = renderModule({ instanceId: 0, instanceIds: [3, 4, 5], actionTarget: pairs([{ instanceId: 3, hash: "shared" }]) })

    act(() => result.current.pick("torrent.auto-tmm-on"))
    await flush()
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()

    clickButton("dialogs.tmm.enableCount/1")
    await flush()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[0, expect.objectContaining({ action: "toggleAutoTMM", enable: true, targets: [{ instanceId: 3, hash: "shared" }] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.toggleAutoTMMEnable/1")
  })

  it("shows the live count in an open confirmation, and the confirm sends the live target", async () => {
    const { result, publish } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.reannounce"))
    publish({ actionTarget: ticks("h1", "h2", "h3") })
    expect(alertTitle()).toBe("reannounceDialog.title/3")

    clickButton("reannounceDialog.confirm")
    await flush()
    expect(mockedApi.bulkAction.mock.calls[0][1]).toMatchObject({ action: "reannounce", hashes: ["h1", "h2", "h3"] })
  })

  it("closes the confirmation and shows the new state before the server answers, and the old state when the request fails", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.recheck"))
    clickButton("recheckDialog.confirm")
    await flush()

    expect(alertTitle()).toBeNull()
    expect(shownRows("h1", "h2", "h3").map(row => row.state)).toEqual(["checkingUP", "checkingUP", "uploading"])

    request.reject(new Error("qbit down"))
    await flush()

    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.recheck/2", { description: "qbit down", action: expect.objectContaining({ label: "actionToasts.tryAgain" }) })
    expect(shownRows("h1", "h2").map(row => row.state)).toEqual(["uploading", "uploading"])
  })

  it("closes an open confirmation when the Layout publishes nothing", () => {
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.recheck"))
    expect(alertTitle()).toBe("recheckDialog.title/2")

    act(() => result.current.publish(null))
    expect(alertTitle()).toBeNull()
  })

  it("closes an open confirmation when the selection becomes empty", () => {
    const { result, publish } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.recheck"))
    expect(alertTitle()).toBe("recheckDialog.title/2")

    publish({ actionTarget: EMPTY_ACTION_TARGET })
    expect(alertTitle()).toBeNull()
  })

  it("sends a select-all request with the scope and the Exclusions", async () => {
    const filters = makeFilters({ categories: ["movies"] })
    const actionTarget: ActionTarget = { kind: "selectAll", selectAll: { filters, search: "linux", excludeHashes: ["skip"] }, count: 40, previewTorrents: [] }
    const { result } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.recheck"))
    expect(alertTitle()).toBe("recheckDialog.title/40")
    clickButton("recheckDialog.confirm")
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "recheck", hashes: [], selectAll: true, search: "linux", excludeHashes: ["skip"] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.recheck/40")
  })
})

function alertTitle() {
  return document.body.querySelector("[role=\"alertdialog\"] h2")?.textContent ?? null
}

function checkbox(id: string) {
  const box = document.getElementById(id)
  if (!box) throw new Error(`no checkbox ${id}`)
  return box
}

function crossSeedMatch(overrides: Partial<LocalCrossSeedMatch>): LocalCrossSeedMatch {
  return {
    instanceId: INSTANCE_ID,
    instanceName: "qb",
    hash: "match",
    name: "Example.Release.2024.1080p-GRP",
    size: 1,
    progress: 1,
    savePath: "/data",
    contentPath: "/data/x",
    category: "",
    tags: "",
    state: "uploading",
    tracker: "",
    matchType: "content_path",
    ...overrides,
  } as LocalCrossSeedMatch
}

async function findCrossSeeds(matches: LocalCrossSeedMatch[], { tick = true } = {}) {
  mockedApi.getDeleteCrossSeeds.mockResolvedValue({ matches, uncheckedInstances: [] })
  clickButton("crossSeedWarning.idle.check")
  await flush()
  if (tick) fireEvent.click(checkbox("deleteCrossSeeds"))
}

function clickDeleteConfirm() {
  const button = Array.from(document.body.querySelectorAll("button")).find(b => b.textContent?.startsWith("deleteDialog.deleteCount"))
  if (!button) throw new Error("no delete confirm button")
  fireEvent.click(button)
}

async function confirmDelete(label?: string) {
  if (label) clickButton(label)
  else clickDeleteConfirm()
  await flush()
  await flush()
}

const TORRENTS_LIST_KEY = ["torrents-list", INSTANCE_ID, "page-1"]

type CachedList = { torrents: { hash: string }[]; total: number; totalCount: number }

describe("bulk action module - delete", () => {
  it("deletes the Action target, removes its rows from the cached list, clears the selection, and closes the dialog", async () => {
    const { result, queryClient } = renderModule({ actionTarget: ticks("h1", "h2") })
    act(() => result.current.dispatchSelection({ type: "tick", keys: ["h1", "h2"], checked: true }))
    queryClient.setQueryData(TORRENTS_LIST_KEY, {
      torrents: [makeTorrent({ hash: "h1" }), makeTorrent({ hash: "h2" }), makeTorrent({ hash: "h3" })],
      total: 3,
      totalCount: 10,
    })

    act(() => result.current.pick("torrent.delete"))
    expect(alertTitle()).toBe("deleteDialog.title/2")
    await confirmDelete()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "delete", hashes: ["h1", "h2"], selectAll: false, deleteFiles: false })]])
    const cache = queryClient.getQueryData(TORRENTS_LIST_KEY) as CachedList
    expect(cache.torrents.map(t => t.hash)).toEqual(["h3"])
    expect(cache.total).toBe(1)
    expect(cache.totalCount).toBe(8)
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.delete/2")
    expect(hasSelection(result.current.selection)).toBe(false)
    expect(alertTitle()).toBeNull()
  })

  it("sends the Select all scope with the filters, and removes the loaded rows of the target", async () => {
    const filters = makeFilters({ categories: ["raw"] })
    const { result, queryClient } = renderModule({ actionTarget: selectAll(100, { filters, search: "ubuntu", excludeHashes: ["zz"] }, ["a", "b"]) })
    queryClient.setQueryData(TORRENTS_LIST_KEY, {
      torrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" }), makeTorrent({ hash: "c" })],
      total: 100,
      totalCount: 100,
    })

    act(() => result.current.pick("torrent.delete"))
    expect(alertTitle()).toBe("deleteDialog.titleSelectAll/100")
    await confirmDelete("deleteDialog.deleteCount/100")

    const [, body] = mockedApi.bulkAction.mock.calls[0]
    expect(body).toMatchObject({ hashes: [], selectAll: true, search: "ubuntu", excludeHashes: ["zz"] })
    expect(body.filters).toBe(filters)
    const cache = queryClient.getQueryData(TORRENTS_LIST_KEY) as CachedList
    expect(cache.torrents.map(t => t.hash)).toEqual(["c"])
    expect(cache.totalCount).toBe(0)
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.delete/100")
  })

  it("shows the size of the filter minus the loaded Exclusions", () => {
    const { result } = renderModule({ actionTarget: selectAll(100), totalSize: 3 * 1024 ** 3, excludedSize: 1024 ** 3 })

    act(() => result.current.pick("torrent.delete"))

    expect(document.body.textContent).toContain(`deleteDialog.totalSize/${formatBytes(2 * 1024 ** 3)}`)
  })

  it("uses the deleteWithFiles toast and the 5000ms refetch when the delete-files preference is locked on", async () => {
    localStorage.setItem("qui-delete-files-lock", JSON.stringify(true))
    localStorage.setItem("qui-delete-files-default", JSON.stringify(true))
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.delete"))
    await confirmDelete()

    expect(mockedApi.bulkAction.mock.calls[0][1].deleteFiles).toBe(true)
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.deleteWithFiles/1")
    refetchSpy.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4999)
    })
    expect(countListRefetches(refetchSpy)).toBe(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)
  })

  it("uses the 2000ms refetch when the user keeps the files", async () => {
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.delete"))
    await confirmDelete()

    refetchSpy.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999)
    })
    expect(countListRefetches(refetchSpy)).toBe(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)
  })

  it("puts the rows and the selection back and names the failure when the delete fails", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const { result, queryClient, publish } = renderModule({ actionTarget: ticks("h1", "h2") })
    act(() => result.current.dispatchSelection({ type: "tick", keys: ["h1", "h2"], checked: true }))
    queryClient.setQueryData(TORRENTS_LIST_KEY, { torrents: [makeTorrent({ hash: "h1" }), makeTorrent({ hash: "h2" })], total: 2, totalCount: 2 })

    act(() => result.current.pick("torrent.delete"))
    clickDeleteConfirm()
    publish({ actionTarget: EMPTY_ACTION_TARGET })
    request.reject(new Error("boom"))
    await flush()
    await flush()

    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.delete/2", { description: "boom" })
    expect((queryClient.getQueryData(TORRENTS_LIST_KEY) as CachedList).torrents.map(t => t.hash)).toEqual(["h1", "h2"])
    expect(shownRows("h1", "h2").map(row => row.hash)).toEqual(["h1", "h2"])
    expect(hasSelection(result.current.selection)).toBe(true)
    expect(alertTitle()).toBeNull()
  })

  it("keeps the Delete dialog of a swiped card on its card when an earlier delete fails", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const { result, publish } = renderModule({ actionTarget: ticks("h1", "h2") })
    act(() => result.current.dispatchSelection({ type: "tick", keys: ["h1", "h2"], checked: true }))
    act(() => result.current.pick("torrent.delete"))
    clickDeleteConfirm()
    publish({ actionTarget: EMPTY_ACTION_TARGET })

    publish({ actionTarget: ticks("h3") })
    act(() => result.current.pick("torrent.delete"))
    request.reject(new Error("boom"))
    await flush()
    await flush()

    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.delete/2", { description: "boom" })
    expect(hasSelection(result.current.selection)).toBe(false)
    expect(alertTitle()).toBe("deleteDialog.title/1")
  })

  it("closes the dialog and hides the rows at once when the files stay, and keeps them hidden after the server answers", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const { result } = renderModule({ actionTarget: ticks("h1") })
    act(() => result.current.dispatchSelection({ type: "tick", keys: ["h1"], checked: true }))

    act(() => result.current.pick("torrent.delete"))
    clickDeleteConfirm()

    expect(alertTitle()).toBeNull()
    expect(hasSelection(result.current.selection)).toBe(false)
    expect(shownRows("h1", "h2").map(row => row.hash)).toEqual(["h2"])

    request.resolve()
    await flush()
    await flush()
    expect(shownRows("h1", "h2").map(row => row.hash)).toEqual(["h2"])
  })

  it("keeps the rows of a delete with files on screen until the server confirmed it", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.delete"))
    fireEvent.click(checkbox("deleteFiles"))
    clickButton("deleteDialog.deleteCountWithFiles/1")

    expect(alertTitle()).toBeNull()
    expect(shownRows("h1", "h2").map(row => row.hash)).toEqual(["h1", "h2"])

    request.resolve()
    await flush()
    await flush()
    expect(mockedApi.bulkAction.mock.calls[0][1]).toMatchObject({ action: "delete", deleteFiles: true })
    expect(shownRows("h1", "h2").map(row => row.hash)).toEqual(["h2"])
  })

  it("starts each open with \"also delete cross-seeds\" cleared and no cross-seed result", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" })])
    expect(checkbox("deleteCrossSeeds").getAttribute("aria-checked")).toBe("true")
    clickButton("deleteDialog.cancel")
    await flush()

    act(() => result.current.pick("torrent.delete"))
    expect(document.getElementById("deleteCrossSeeds")).toBeNull()
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" })], { tick: false })
    expect(checkbox("deleteCrossSeeds").getAttribute("aria-checked")).toBe("false")
  })

  it("lists the chosen cross-seeds in the same request, as plain hashes on one instance", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" })])
    await confirmDelete()

    expect(mockedApi.getDeleteCrossSeeds).toHaveBeenCalledWith(INSTANCE_ID, { targets: [{ instanceId: INSTANCE_ID, hash: "h1" }] }, expect.any(AbortSignal))
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ hashes: ["h1", "cs1"], targets: undefined })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.delete/2")
  })

  it("lists the chosen cross-seeds as pairs, and no bare hash, on the cross-instance endpoint", async () => {
    const { result } = renderModule({ actionTarget: pairs([{ instanceId: INSTANCE_ID, hash: "h1" }], [makeTorrent({ hash: "h1" })]) })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" })])
    await confirmDelete()

    const [, body] = mockedApi.bulkAction.mock.calls[0]
    expect(body.hashes).toEqual([])
    expect(body.targets).toEqual([{ instanceId: INSTANCE_ID, hash: "h1" }, { instanceId: INSTANCE_ID, hash: "cs1" }])
  })

  it("checks the Select all scope, and deletes the chosen cross-seeds in a second request with the same delete-files choice", async () => {
    localStorage.setItem("qui-delete-files-lock", JSON.stringify(true))
    localStorage.setItem("qui-delete-files-default", JSON.stringify(true))
    const scope = { filters: makeFilters(), search: "", excludeHashes: ["cs1"] }
    const { result } = renderModule({ actionTarget: selectAll(50, scope, ["a"]) })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" }), crossSeedMatch({ instanceId: 9, hash: "cs2" })])
    await confirmDelete("deleteDialog.deleteCountWithFiles/52")

    expect(mockedApi.getDeleteCrossSeeds).toHaveBeenCalledWith(INSTANCE_ID, { selectAll: true, ...scope }, expect.any(AbortSignal))
    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ hashes: [], selectAll: true, excludeHashes: ["cs1"], deleteFiles: true })],
      [0, { action: "delete", deleteFiles: true, instanceIds: undefined, hashes: [], targets: [{ instanceId: INSTANCE_ID, hash: "cs1" }, { instanceId: 9, hash: "cs2" }] }],
    ])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.deleteWithFiles/50")
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.deleteWithFiles/2")
  })

  it("sends the chosen cross-seeds to the all-instances scope when one is on another instance", async () => {
    const { result, queryClient } = renderModule({ actionTarget: ticks("h1") })
    queryClient.setQueryData(TORRENTS_LIST_KEY, {
      torrents: [makeTorrent({ hash: "h1" }), makeTorrent({ hash: "cs1" }), makeTorrent({ hash: "keep" })],
      total: 10,
      totalCount: 10,
    })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" }), crossSeedMatch({ instanceId: 9, hash: "cs2" })])
    await confirmDelete()

    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ hashes: ["h1"] })],
      [0, expect.objectContaining({ hashes: [], targets: [{ instanceId: INSTANCE_ID, hash: "cs1" }, { instanceId: 9, hash: "cs2" }] })],
    ])
    const cache = queryClient.getQueryData(TORRENTS_LIST_KEY) as CachedList
    expect(cache.torrents.map(t => t.hash)).toEqual(["keep"])
    expect(cache.totalCount).toBe(8)
  })

  it("closes the dialog and clears the selection when only the cross-seed request fails", async () => {
    mockedApi.bulkAction.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error("boom"))
    const { result } = renderModule({ actionTarget: selectAll(50, {}, ["a"]) })
    act(() => result.current.dispatchSelection({ type: "selectAll" }))

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: "cs1" })])
    await confirmDelete("deleteDialog.deleteCount/51")

    expect(mockedApi.bulkAction).toHaveBeenCalledTimes(2)
    expect(mockedToast.error).toHaveBeenCalledTimes(1)
    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.delete/1", { description: "boom" })
    expect(hasSelection(result.current.selection)).toBe(false)
    expect(alertTitle()).toBeNull()
  })

  it("closes the dialog and clears the selection when a Select all delete fails in the Unified view", async () => {
    mockedApi.bulkAction.mockRejectedValueOnce(new Error("boom"))
    const { result } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget: selectAll(50, {}, ["a"]) })
    act(() => result.current.dispatchSelection({ type: "selectAll" }))

    act(() => result.current.pick("torrent.delete"))
    await confirmDelete("deleteDialog.deleteCount/50")

    expect(mockedApi.bulkAction.mock.calls[0][0]).toBe(ALL_INSTANCES_ID)
    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.delete/1", { description: "boom" })
    expect(hasSelection(result.current.selection)).toBe(false)
    expect(alertTitle()).toBeNull()
  })

  it("refetches the list when a delete fails in the Unified view, for Select all and for ticked torrents", async () => {
    const targets: ActionTarget[] = [selectAll(50, {}, ["a"]), pairs([{ instanceId: INSTANCE_ID, hash: "h1" }, { instanceId: 9, hash: "h2" }])]
    for (const actionTarget of targets) {
      mockedApi.bulkAction.mockRejectedValueOnce(new Error("boom"))
      const { result, refetchSpy } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget })

      act(() => result.current.pick("torrent.delete"))
      await confirmDelete(actionTarget.kind === "selectAll" ? "deleteDialog.deleteCount/50" : "deleteDialog.deleteCount/2")
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })

      expect(countListRefetches(refetchSpy)).toBe(1)
      cleanup()
    }
  })

  it("blocks the tagged torrent before the delete, only when the user asks", async () => {
    const order: string[] = []
    mockedApi.addCrossSeedBlocklist.mockImplementation(async () => {
      order.push("block")
      return {} as Awaited<ReturnType<typeof api.addCrossSeedBlocklist>>
    })
    mockedApi.bulkAction.mockImplementation(async (_id, body) => {
      order.push(body.action)
    })
    const actionTarget: ActionTarget = { kind: "ticks", hashes: ["a"], count: 1, previewTorrents: [makeTorrent({ hash: "a", tags: "cross-seed" })] }
    const { result } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.delete"))
    await confirmDelete()
    expect(order).toEqual(["delete"])

    order.length = 0
    act(() => result.current.pick("torrent.delete"))
    fireEvent.click(checkbox("blockCrossSeeds"))
    await confirmDelete()
    expect(order).toEqual(["block", "delete"])
    expect(mockedApi.addCrossSeedBlocklist).toHaveBeenCalledWith({ instanceId: INSTANCE_ID, infoHash: "a" })
  })

  it("offers no block for a target without the tag", () => {
    const { result } = renderModule({ actionTarget: ticks("a") })

    act(() => result.current.pick("torrent.delete"))

    expect(document.getElementById("blockCrossSeeds")).toBeNull()
  })

  it("offers the block for a tagged cross-seed, and blocks no untagged target", async () => {
    localStorage.setItem(`qui-cross-seed-blocklist-${INSTANCE_ID}`, JSON.stringify(true))
    const { result } = renderModule({ actionTarget: ticks("a") })

    act(() => result.current.pick("torrent.delete"))
    expect(document.getElementById("blockCrossSeeds")).toBeNull()
    await findCrossSeeds([crossSeedMatch({ instanceId: 9, hash: "a", tags: "cross-seed" })], { tick: false })
    expect(checkbox("blockCrossSeeds").getAttribute("aria-checked")).toBe("true")
    await confirmDelete()

    expect(mockedApi.addCrossSeedBlocklist).not.toHaveBeenCalled()
  })

  it("blocks no torrent on another instance that the delete keeps", async () => {
    localStorage.setItem(`qui-cross-seed-blocklist-${INSTANCE_ID}`, JSON.stringify(true))
    const actionTarget: ActionTarget = { kind: "ticks", hashes: ["a"], count: 1, previewTorrents: [makeTorrent({ hash: "a", tags: "cross-seed" })] }
    const { result } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ instanceId: 9, hash: "a", tags: "cross-seed" })], { tick: false })
    await confirmDelete()

    expect(mockedApi.addCrossSeedBlocklist.mock.calls).toEqual([[{ instanceId: INSTANCE_ID, infoHash: "a" }]])
  })
})

function dialogValues(name: string) {
  const title = Array.from(document.body.querySelectorAll("[role=\"dialog\"] h2")).find(h => h.textContent === name)
  return title?.nextElementSibling?.textContent ?? null
}

function confirmDialog(name: string, ...args: unknown[]) {
  stubs.confirmArgs[name] = args
  clickButton(`confirm:${name}`)
}

const CROSS_INSTANCE_FACTS = { ...LIST_FACTS, isCrossInstance: true, categories: { movies: { name: "movies", savePath: "/m" }, tv: { name: "tv", savePath: "/t" } }, tags: ["one", "two"], allowSubcategories: true }

describe("bulk action module - recently unregistered warning", () => {
  function deleteButton(label: string) {
    const button = Array.from(document.body.querySelectorAll("button")).find(b => b.textContent === label)
    if (!button) throw new Error(`no button ${label}`)
    return button
  }

  it("asks once for the Select all scope when Delete opens, shows the counts, and keeps Delete enabled", async () => {
    mockedApi.getUnregisteredDeleteWarning.mockResolvedValue({
      count: 312,
      since: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      trackers: [{ host: "tracker.example.invalid", count: 312 }],
    })
    const filters = makeFilters({ status: ["unregistered"] })
    const { result } = renderModule({ actionTarget: selectAll(340, { filters }, ["a", "b"]) })

    act(() => result.current.pick("torrent.delete"))
    await flush()

    expect(mockedApi.getUnregisteredDeleteWarning.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ selectAll: true, filters }), expect.anything()]])
    expect(document.body.textContent).toContain("unregisteredWarning.some/340")
    expect(document.body.textContent).toContain("unregisteredWarning.tracker/312")
    expect(deleteButton("deleteDialog.deleteCount/340").disabled).toBe(false)

    await findCrossSeeds([crossSeedMatch({ hash: "x1" })])
    await flush()
    expect(mockedApi.getUnregisteredDeleteWarning).toHaveBeenCalledTimes(1)

    await confirmDelete("deleteDialog.deleteCount/341")
    expect(mockedApi.bulkAction).toHaveBeenCalled()
  })

  it("shows no warning and keeps Delete enabled when the request fails", async () => {
    mockedApi.getUnregisteredDeleteWarning.mockRejectedValue(new Error("boom"))
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.delete"))
    await flush()

    expect(mockedApi.getUnregisteredDeleteWarning.mock.calls).toEqual([[INSTANCE_ID, { targets: [{ instanceId: INSTANCE_ID, hash: "h1" }, { instanceId: INSTANCE_ID, hash: "h2" }] }, expect.anything()]])
    expect(document.body.textContent).not.toContain("unregisteredWarning")
    expect(deleteButton("deleteDialog.deleteCount/2").disabled).toBe(false)
    await confirmDelete()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "delete", hashes: ["h1", "h2"] })]])
  })

  it("reads the warning when the user aims at Delete, so the open dialog asks no second time", async () => {
    mockedApi.getUnregisteredDeleteWarning.mockResolvedValue({ count: 0, trackers: [] })
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.warm("delete"))
    await flush()
    expect(mockedApi.getUnregisteredDeleteWarning).toHaveBeenCalledTimes(1)

    act(() => result.current.pick("torrent.delete"))
    await flush()
    expect(mockedApi.getUnregisteredDeleteWarning).toHaveBeenCalledTimes(1)
  })

  it.each([
    { name: "keeps a slot for the warning while it loads when a target is unregistered at its tracker", health: "unregistered" as const, slot: true },
    { name: "keeps no slot for the warning while it loads when each target is registered", health: undefined, slot: false },
  ])("$name", async ({ health, slot }) => {
    mockedApi.getUnregisteredDeleteWarning.mockReturnValue(new Promise(() => {}))
    const previewTorrents = [makeTorrent({ hash: "h1" }), makeTorrent({ hash: "h2", tracker_health: health })]
    const { result } = renderModule({ actionTarget: { kind: "ticks", hashes: ["h1", "h2"], count: 2, previewTorrents } })

    act(() => result.current.pick("torrent.delete"))
    await flush()

    expect(document.body.querySelector("[data-slot=skeleton]") !== null).toBe(slot)
  })

  it("asks nothing while Delete is closed", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })
    act(() => result.current.pick("torrent.set-tags"))
    await flush()
    expect(mockedApi.getUnregisteredDeleteWarning).not.toHaveBeenCalled()
  })
})

describe("bulk action module - dialogs with values", () => {
  it("updates the tags in two steps, the removal first, then closes and names the count", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.set-tags"))
    expect(dialogTitle()).toBe("tags")
    confirmDialog("tags", { add: ["new1", "new2"], remove: ["old1"] })
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "removeTags", tags: "old1", hashes: ["h1", "h2"], selectAll: false })],
      [INSTANCE_ID, expect.objectContaining({ action: "addTags", tags: "new1,new2", hashes: ["h1", "h2"], selectAll: false })],
    ])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.updatedTags/2")
    expect(dialogTitle()).toBeNull()
  })

  it("closes the tag editor with no request when the plan is empty", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-tags"))
    confirmDialog("tags", { add: [], remove: [] })
    await flush()

    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    expect(dialogTitle()).toBeNull()
  })

  it("closes the tag editor after a partial failure, and names the step that failed", async () => {
    mockedApi.bulkAction.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error("add failed"))
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-tags"))
    confirmDialog("tags", { add: ["new1"], remove: ["old1"] })
    await flush()

    const errorKeys = mockedToast.error.mock.calls.map(call => call[0])
    expect(errorKeys).toEqual(["actionToasts.partialTags.title/1"])
    expect(dialogTitle()).toBeNull()
  })

  it("sends the Select all scope, not the loaded rows, for the tags", async () => {
    const filters = makeFilters({ categories: ["movies"] })
    const { result } = renderModule({ actionTarget: selectAll(40, { filters, search: "linux", excludeHashes: ["b"] }, ["a"]) })

    act(() => result.current.pick("torrent.set-tags"))
    confirmDialog("tags", { add: ["keep"], remove: [] })
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "addTags", hashes: [], selectAll: true, search: "linux", excludeHashes: ["b"] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.updatedTags/40")
  })

  it("schedules the follow-up list refetch after a tag update", async () => {
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-tags"))
    confirmDialog("tags", { add: ["tag1"], remove: [] })
    await flush()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(countListRefetches(refetchSpy)).toBe(2)
  })

  it("lists each category and each tag of the list response in the Unified view", () => {
    const { result } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget: pairs([{ instanceId: 3, hash: "a" }]), listFacts: CROSS_INSTANCE_FACTS })

    act(() => result.current.pick("torrent.set-category"))
    expect(dialogValues("category")).toBe("1 [\"movies\",\"tv\"] false true \"\"")
    act(() => result.current.pick("torrent.set-tags"))
    expect(dialogValues("tags")).toBe("1 [\"one\",\"two\"] false")
  })

  it("shows the loading state on a single instance until the metadata loads", () => {
    const { result } = renderModule({ actionTarget: ticks("h1"), listFacts: { ...CROSS_INSTANCE_FACTS, isCrossInstance: false } })

    act(() => result.current.pick("torrent.set-category"))
    expect(dialogValues("category")).toBe("1 [] true true \"\"")
  })

  it("sets the category of the dialog, closes and shows it on the rows before the server answers, and puts the old category back on a failure", async () => {
    const failing = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(failing.promise)
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.set-category"))
    confirmDialog("category", "movies")
    await flush()
    expect(dialogTitle()).toBeNull()
    expect(shownRows("h1", "h2", "h3").map(row => row.category)).toEqual(["movies", "movies", "old"])

    failing.reject(new Error("qbit down"))
    await flush()
    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.setCategory/2", { description: "qbit down", action: expect.objectContaining({ label: "actionToasts.tryAgain" }) })
    expect(shownRows("h1", "h2").map(row => row.category)).toEqual(["old", "old"])

    act(() => result.current.pick("torrent.set-category"))
    confirmDialog("category", "movies")
    await flush()
    expect(mockedApi.bulkAction.mock.calls[1]).toEqual([INSTANCE_ID, expect.objectContaining({ action: "setCategory", category: "movies", hashes: ["h1", "h2"] })])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.setCategory/2")
    expect(shownRows("h1").map(row => row.category)).toEqual(["movies"])
  })

  it("sets the category of the submenu at once", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick({ kind: "category", category: "" }))
    await flush()

    expect(dialogTitle()).toBeNull()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "setCategory", category: "", hashes: ["h1"] })]])
  })

  it("opens the location dialog at once, then sets the location with the 1000ms refetch", async () => {
    const capabilities = { supportsSetLocation: true } as unknown as NonNullable<typeof LIST_FACTS.capabilities>
    const { result, refetchSpy } = renderModule({ actionTarget: ticks("h1"), listFacts: { ...LIST_FACTS, capabilities } })

    act(() => result.current.pick("torrent.set-location"))
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    expect(dialogValues("location")).toBe(`1 ${INSTANCE_ID} {"supportsSetLocation":true} "/downloads"`)

    confirmDialog("location", "/data/new")
    await flush()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "setLocation", location: "/data/new", hashes: ["h1"] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.setLocation/1")
    expect(dialogTitle()).toBeNull()

    refetchSpy.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999)
    })
    expect(countListRefetches(refetchSpy)).toBe(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)
  })

  it("sends the share limits", async () => {
    const { result } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget: pairs([{ instanceId: 3, hash: "a" }, { instanceId: 4, hash: "b" }]) })

    act(() => result.current.pick("torrent.set-share-limits"))
    expect(dialogValues("shareLimit")).toBe("2 [3,4]")
    confirmDialog("shareLimit", 2, 60, -1)
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[0, expect.objectContaining({ action: "setShareLimit", ratioLimit: 2, seedingTimeLimit: 60, inactiveSeedingTimeLimit: -1, targets: [{ instanceId: 3, hash: "a" }, { instanceId: 4, hash: "b" }] })]])
    expect(dialogTitle()).toBeNull()
  })

  it("sends the two speed limits in two requests, and closes when both succeed", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-speed-limits"))
    confirmDialog("speedLimits", 100, 200)
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([
      [INSTANCE_ID, expect.objectContaining({ action: "setUploadLimit", uploadLimit: 100, hashes: ["h1"] })],
      [INSTANCE_ID, expect.objectContaining({ action: "setDownloadLimit", downloadLimit: 200, hashes: ["h1"] })],
    ])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.setUploadLimit/1")
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.setDownloadLimit/1")
    expect(dialogTitle()).toBeNull()
  })

  it("sends only the upload limit when the download limit is negative", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-speed-limits"))
    confirmDialog("speedLimits", 500, -1)
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "setUploadLimit", uploadLimit: 500 })]])
    expect(dialogTitle()).toBeNull()
  })

  it("closes the speed limits at once, shows both limits on the row, and leaves the other actions usable while the requests run", async () => {
    const upload = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(upload.promise).mockResolvedValueOnce(undefined as never)
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-speed-limits"))
    confirmDialog("speedLimits", 100, 200)
    expect(dialogTitle()).toBeNull()
    await flush()

    expect(result.current.canRun("torrent.set-location", ticks("h1"))).toEqual({ canRun: true })
    expect(shownRows("h1").map(row => [row.up_limit, row.dl_limit])).toEqual([[102400, 204800]])

    upload.resolve()
    await flush()
    expect(mockedApi.bulkAction.mock.calls.map(call => call[1].action)).toEqual(["setUploadLimit", "setDownloadLimit"])
  })

  it("names the speed limit that failed and takes only that limit off the row again", async () => {
    mockedApi.bulkAction.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error("qbit down"))
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.set-speed-limits"))
    confirmDialog("speedLimits", 100, 200)
    await flush()

    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.failed.setDownloadLimit/1", { description: "qbit down", action: expect.objectContaining({ label: "actionToasts.tryAgain" }) })
    expect(shownRows("h1").map(row => [row.up_limit, row.dl_limit])).toEqual([[102400, makeTorrent({ hash: "h1" }).dl_limit]])
  })

  it("shows the comment of one torrent from its instance, and sends the comment", async () => {
    const torrent = { ...makeTorrent({ hash: "a" }), instanceId: 3 }
    const { result } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget: pairs([{ instanceId: 3, hash: "a" }], [torrent]) })

    act(() => result.current.pick("torrent.set-comment"))
    expect(dialogValues("comment")).toBe("1 3 \"a\"")
    confirmDialog("comment", "note")
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[0, expect.objectContaining({ action: "setComment", comment: "note", targets: [{ instanceId: 3, hash: "a" }] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.setComment/1")
    expect(dialogTitle()).toBeNull()
  })

  it("shows the new comment in the details of the torrent before the server answers, and the old one when the request fails", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const torrent = { ...makeTorrent({ hash: "a" }), instanceId: 3 }
    const { result, queryClient } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget: pairs([{ instanceId: 3, hash: "a" }], [torrent]) })
    const propertiesKey = ["torrent-properties", 3, "a"]
    queryClient.setQueryData(propertiesKey, { comment: "old" })
    const comment = () => (queryClient.getQueryData(propertiesKey) as { comment: string }).comment

    act(() => result.current.pick("torrent.set-comment"))
    confirmDialog("comment", "note")
    await flush()
    expect(comment()).toBe("note")

    request.reject(new Error("qbit down"))
    await flush()
    expect(comment()).toBe("old")
  })

  it("sends the same request again from Try again of the failure toast", async () => {
    mockedApi.bulkAction.mockRejectedValueOnce(new Error("qbit down")).mockResolvedValueOnce(undefined as never)
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.set-category"))
    confirmDialog("category", "movies")
    await flush()
    act(() => clickTryAgain(mockedToast.error.mock.calls[0][1]))
    await flush()
    expect(mockedApi.bulkAction.mock.calls).toHaveLength(2)
    expect(mockedApi.bulkAction.mock.calls[1]).toEqual(mockedApi.bulkAction.mock.calls[0])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.success.setCategory/2")
  })

  it("opens the Transfer dialog for one torrent on its instance", () => {
    const torrent = { ...makeTorrent({ hash: "a", name: "Some.Linux.ISO" }), instanceId: 3 }
    const { result } = renderModule({ instanceId: ALL_INSTANCES_ID, actionTarget: pairs([{ instanceId: 3, hash: "a" }], [torrent]) })

    act(() => result.current.pick("torrent.transfer"))
    expect(dialogValues("transfer")).toBe(JSON.stringify([3, "a", "Some.Linux.ISO"]))
  })

  it("opens the Transfer dialog of a batch for several ticked torrents, with the Action target", () => {
    const hashes = ["a", "b", "c"].map(digit => digit.repeat(40))
    const { result } = renderModule({ actionTarget: ticks(...hashes) })

    act(() => result.current.pick("torrent.transfer"))
    expect(dialogValues("transferBatch")).toBe(JSON.stringify([INSTANCE_ID, 3, hashes]))
    expect(dialogValues("transfer")).toBeNull()
  })

  it("opens the Transfer dialog of a batch for a Select all whose one torrent is not loaded", () => {
    const { result } = renderModule({ actionTarget: selectAll(1) })

    act(() => result.current.pick("torrent.transfer"))
    expect(dialogValues("transferBatch")).toBe(JSON.stringify([INSTANCE_ID, 1, null]))
  })

  it("clears the selection when a Transfer starts, so a phone leaves its selection mode", () => {
    const { result } = renderModule({ actionTarget: ticks("a") })
    act(() => result.current.dispatchSelection({ type: "tick", keys: ["a"], checked: true }))

    act(() => result.current.pick("torrent.transfer"))
    act(() => clickButton("started"))

    expect(hasSelection(result.current.selection)).toBe(false)
  })

  it("opens the Share dialog with each torrent of the Action target on the instance of the page", () => {
    const actionTarget: ActionTarget = { kind: "ticks", hashes: ["a", "b"], count: 2, previewTorrents: [makeTorrent({ hash: "a", name: "A" }), makeTorrent({ hash: "b", name: "B" })] }
    const { result } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.share"))
    expect(dialogValues("share")).toBe(JSON.stringify([INSTANCE_ID, [{ hash: "a", name: "A" }, { hash: "b", name: "B" }]]))
  })

  it("renames one torrent on the instance of the page, with the follow-up refetch", async () => {
    mockedApi.renameTorrent.mockResolvedValue(undefined)
    const actionTarget: ActionTarget = { kind: "ticks", hashes: ["a"], count: 1, previewTorrents: [makeTorrent({ hash: "a", name: "Old.Name" })] }
    const { result, refetchSpy } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.rename"))
    expect(dialogValues("rename")).toBe("\"Old.Name\"")
    confirmDialog("rename", "  New.Name ")
    await flush()

    expect(mockedApi.renameTorrent.mock.calls).toEqual([[INSTANCE_ID, "a", "New.Name"]])
    expect(mockedToast.success).toHaveBeenCalledWith("actionToasts.renameTorrentSuccess/New.Name")
    expect(dialogTitle()).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(countListRefetches(refetchSpy)).toBe(2)
  })

  it("opens no Rename dialog when two torrents are the target", () => {
    const actionTarget: ActionTarget = { kind: "ticks", hashes: ["a", "b"], count: 2, previewTorrents: [makeTorrent({ hash: "a", name: "Old.Name" }), makeTorrent({ hash: "b" })] }
    const { result } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.rename"))

    expect(dialogTitle()).toBeNull()
    expect(mockedApi.renameTorrent).not.toHaveBeenCalled()
  })

  it("renames a cross-seed row of another instance on that instance, not on the instance of the page", async () => {
    mockedApi.renameTorrent.mockResolvedValue(undefined)
    const remote = { ...makeTorrent({ hash: "a", name: "Old.Name" }), instanceId: 3 }
    const local = { ...makeTorrent({ hash: "a", name: "Old.Name" }), instanceId: INSTANCE_ID }
    const { result } = renderModule({ actionTarget: pairs([{ instanceId: 3, hash: "a" }], [remote]) })

    act(() => result.current.pick("torrent.rename"))
    confirmDialog("rename", "New.Name")
    await flush()

    expect(mockedApi.renameTorrent.mock.calls).toEqual([[3, "a", "New.Name"]])
    expect(applyTorrentEdits([remote, local], getTorrentEdits(), INSTANCE_ID).rows.map(row => row.name)).toEqual(["New.Name", "Old.Name"])
  })

  it("rejects an empty name with an error toast and no request", async () => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.rename"))
    confirmDialog("rename", "   ")
    await flush()

    expect(mockedApi.renameTorrent).not.toHaveBeenCalled()
    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.renameTorrentEmpty")
    expect(dialogTitle()).toBe("rename")
  })

  it("closes the rename and shows the new name before the server answers, and the old name when the request fails", async () => {
    const request = pendingRequest()
    mockedApi.renameTorrent.mockReturnValueOnce(request.promise)
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick("torrent.rename"))
    confirmDialog("rename", "new")
    await flush()
    expect(dialogTitle()).toBeNull()
    expect(shownRows("h1").map(row => row.name)).toEqual(["new"])

    request.reject(new Error("taken"))
    await flush()

    expect(mockedToast.error).toHaveBeenCalledWith("actionToasts.renameTorrentFailed", { action: expect.objectContaining({ label: "actionToasts.tryAgain" }) })
    expect(shownRows("h1").map(row => row.name)).toEqual(["name of h1"])
  })
})

describe("bulk action module - export", () => {
  it("exports the Select all scope in the sort of the list, with its own busy state", async () => {
    let finish = () => {}
    mockedApi.getTorrents.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ torrents: [], hasMore: false } as never)
    }))
    const target = selectAll(40, { search: "linux" })
    const { result, queryClient } = renderModule({ actionTarget: target, listFacts: { ...LIST_FACTS, sortField: "size", sortOrder: "asc" } })
    act(() => {
      queryClient.setQueryData(instanceCapabilitiesQuery(INSTANCE_ID).queryKey, {
        supportsRenameTorrent: true,
        supportsSetComment: true,
        supportsTorrentExport: true,
      })
    })

    act(() => result.current.pick("torrent.export"))
    await flush()
    expect(mockedApi.getTorrents).toHaveBeenCalledWith(INSTANCE_ID, expect.objectContaining({ search: "linux", sort: "size", order: "asc" }))
    expect(result.current.canRun("torrent.export", target)).toEqual({ canRun: false, reason: "pending" })
    expect(result.current.canRun("torrent.set-location", target)).toEqual({ canRun: true })

    act(() => result.current.pick("torrent.pause"))
    await flush()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "pause", selectAll: true })]])

    finish()
    await flush()
    expect(result.current.canRun("torrent.export", target)).toEqual({ canRun: true })
    expect(mockedToast.info).toHaveBeenCalledWith("contextMenu.toast.noTorrentsFoundToExport")
  })
})

describe("bulk action module - renders", () => {
  it("keeps the value of an Action surface when a dialog opens and closes", () => {
    const { wrapper } = makeHarness()
    let surfaceRenders = 0
    const picks: Array<ReturnType<typeof useBulkActions>["pick"]> = []
    function Surface() {
      surfaceRenders++
      picks.push(useBulkActions().pick)
      return null
    }
    function Layout() {
      const { publishSummary } = useTorrentSelectionContext()
      return <button onClick={() => publishSummary({ instanceId: INSTANCE_ID, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS, actionTarget: ticks("h1", "h2") })}>publish</button>
    }
    render(<><Layout /><Surface /></>, { wrapper })
    clickButton("publish")
    const rendersBefore = surfaceRenders

    act(() => picks[0]("torrent.recheck"))
    expect(alertTitle()).toBe("recheckDialog.title/2")
    clickButton("recheckDialog.cancel")
    expect(alertTitle()).toBeNull()

    expect(surfaceRenders).toBe(rendersBefore)
    expect(new Set(picks).size).toBe(1)
  })
})

describe("bulk action module - all 25 Bulk action ids", () => {
  type ProviderOutcome =
    | { kind: "request"; body: Record<string, unknown> }
    | { kind: "dialog"; title: string }
    | { kind: "alert"; title: string }
    | { kind: "export" }

  const expectedById: Record<BulkActionId, ProviderOutcome> = {
    "torrent.pause": { kind: "request", body: { action: "pause", hashes: ["h1"] } },
    "torrent.resume": { kind: "request", body: { action: "resume", hashes: ["h1"] } },
    "torrent.recheck": { kind: "request", body: { action: "recheck", hashes: ["h1"] } },
    "torrent.reannounce": { kind: "request", body: { action: "reannounce", hashes: ["h1"] } },
    "torrent.delete": { kind: "alert", title: "deleteDialog.title/1" },
    "torrent.cancel-scheduled-delete": { kind: "request", body: { action: "cancelScheduledDelete", hashes: ["h1"] } },
    "torrent.top-priority": { kind: "request", body: { action: "topPriority", hashes: ["h1"] } },
    "torrent.increase-priority": { kind: "request", body: { action: "increasePriority", hashes: ["h1"] } },
    "torrent.decrease-priority": { kind: "request", body: { action: "decreasePriority", hashes: ["h1"] } },
    "torrent.bottom-priority": { kind: "request", body: { action: "bottomPriority", hashes: ["h1"] } },
    "torrent.force-start-on": { kind: "request", body: { action: "forceStart", enable: true, hashes: ["h1"] } },
    "torrent.force-start-off": { kind: "request", body: { action: "forceStart", enable: false, hashes: ["h1"] } },
    "torrent.sequential-download-on": { kind: "request", body: { action: "toggleSequentialDownload", enable: true, hashes: ["h1"] } },
    "torrent.sequential-download-off": { kind: "request", body: { action: "toggleSequentialDownload", enable: false, hashes: ["h1"] } },
    "torrent.auto-tmm-on": { kind: "alert", title: "dialogs.tmm.enableTitle/1" },
    "torrent.auto-tmm-off": { kind: "alert", title: "dialogs.tmm.disableTitle/1" },
    "torrent.set-category": { kind: "dialog", title: "category" },
    "torrent.set-tags": { kind: "dialog", title: "tags" },
    "torrent.set-location": { kind: "dialog", title: "location" },
    "torrent.set-share-limits": { kind: "dialog", title: "shareLimit" },
    "torrent.set-speed-limits": { kind: "dialog", title: "speedLimits" },
    "torrent.set-comment": { kind: "dialog", title: "comment" },
    "torrent.rename": { kind: "dialog", title: "rename" },
    "torrent.export": { kind: "export" },
    "torrent.transfer": { kind: "dialog", title: "transfer" },
    "torrent.share": { kind: "dialog", title: "share" },
  }

  it.each(BULK_ACTION_IDS)("handles %s with the same dialog, export, or request", async (id) => {
    const pendingExport = pendingRequest()
    mockedApi.exportTorrent.mockReturnValue(pendingExport.promise)
    const actionTarget = id === "torrent.cancel-scheduled-delete"
      ? { kind: "ticks" as const, hashes: ["h1"], count: 1, previewTorrents: [makeTorrent({ hash: "h1", scheduled_delete: { ratio: 1, delete_files: false } })] }
      : ticks("h1")
    const { result, queryClient } = renderModule({ actionTarget })
    act(() => {
      queryClient.setQueryData(instanceCapabilitiesQuery(INSTANCE_ID).queryKey, {
        supportsRenameTorrent: true,
        supportsSetComment: true,
        supportsTorrentExport: true,
      })
    })

    act(() => result.current.pick(id))
    await flush()

    const expected = expectedById[id]
    if (expected.kind === "request") {
      expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining(expected.body)]])
      expect(dialogTitle()).toBeNull()
    } else if (expected.kind === "export") {
      expect(mockedApi.exportTorrent).toHaveBeenCalledWith(INSTANCE_ID, "h1")
      expect(result.current.canRun("torrent.export", ticks("h1"))).toEqual({ canRun: false, reason: "pending" })
    } else if (expected.kind === "alert") {
      expect(alertTitle()).toBe(expected.title)
      expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    } else {
      expect(dialogTitle()).toBe(expected.title)
      expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    }
  })

  it.each(["movies", ""])("sends category pick %j at once with no dialog", async (category) => {
    const { result } = renderModule({ actionTarget: ticks("h1") })

    act(() => result.current.pick({ kind: "category", category }))
    await flush()

    expect(dialogTitle()).toBeNull()
    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "setCategory", category, hashes: ["h1"] })]])
  })
})

const SCHEDULED_HASH = "abcdef0123456789abcdef0123456789abcdef0a"
const CROSS_SEED_HASH = "abcdef0123456789abcdef0123456789abcdefc1"
const OTHER_CROSS_SEED_HASH = "abcdef0123456789abcdef0123456789abcdefc2"
const EXCLUDED_HASH = "abcdef0123456789abcdef0123456789abcdefee"

describe("bulk action module - Delete later", () => {
  beforeEach(() => {
    _resetClientSettingsForTests()
    seedAndMarkReady({})
  })

  async function scheduleDelete() {
    fireEvent.click(checkbox("deleteLater"))
    clickButton("scheduledDelete.confirm")
    await flush()
    await flush()
  }

  it("schedules the ticked torrents, shows the schedule on their rows at once, and names the count and the terms", async () => {
    const request = pendingRequest()
    mockedApi.bulkAction.mockReturnValueOnce(request.promise)
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.delete"))
    fireEvent.click(checkbox("deleteLater"))
    expect(alertTitle()).toBe("scheduledDelete.title/2")
    clickButton("scheduledDelete.confirm")
    await flush()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({
      action: "scheduleDelete", hashes: ["h1", "h2"], selectAll: false, seedingTimeSeconds: 604800, ratio: 1, deleteFiles: false, blockCrossSeeds: false,
    })]])
    const scheduled = { seeding_time_seconds: 604800, ratio: 1, delete_files: false }
    expect(shownRows("h1", "h2", "h3").map(row => row.scheduled_delete)).toEqual([scheduled, scheduled, undefined])

    request.resolve()
    await flush()
    expect(mockedToast.success).toHaveBeenCalledWith("scheduledDelete.scheduled/2", {
      description: "scheduledDelete.termsBoth scheduledDelete.filesStay",
      action: expect.objectContaining({ label: "Undo" }),
    })
    expect(alertTitle()).toBeNull()
  })

  it("schedules ticked rows of another instance on an instance page through the all-instances scope, so the server schedules each one", async () => {
    const { result } = renderModule({ actionTarget: pairs([{ instanceId: INSTANCE_ID, hash: "h1" }, { instanceId: 9, hash: "h2" }]) })

    act(() => result.current.pick("torrent.delete"))
    await scheduleDelete()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[ALL_INSTANCES_ID, expect.objectContaining({
      action: "scheduleDelete", targets: [{ instanceId: INSTANCE_ID, hash: "h1" }, { instanceId: 9, hash: "h2" }],
    })]])
  })

  it("sends the files choice, the block, and the ticked cross-seeds with the schedule, and blocks nothing at once", async () => {
    localStorage.setItem("qui-delete-files-lock", JSON.stringify(true))
    localStorage.setItem("qui-delete-files-default", JSON.stringify(true))
    const actionTarget: ActionTarget = { kind: "ticks", hashes: [SCHEDULED_HASH], count: 1, previewTorrents: [makeTorrent({ hash: SCHEDULED_HASH, tags: "cross-seed" })] }
    const { result } = renderModule({ actionTarget })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ hash: CROSS_SEED_HASH })])
    fireEvent.click(checkbox("blockCrossSeeds"))
    await scheduleDelete()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({
      action: "scheduleDelete", hashes: [SCHEDULED_HASH, CROSS_SEED_HASH], deleteFiles: true, blockCrossSeeds: true,
    })]])
    expect(mockedApi.addCrossSeedBlocklist).not.toHaveBeenCalled()
    expect(mockedToast.success).toHaveBeenCalledWith("scheduledDelete.scheduled/2", { description: "scheduledDelete.termsBoth scheduledDelete.filesGo" })
  })

  it("schedules the Select all scope", async () => {
    const scope = { filters: makeFilters(), search: "ubuntu", excludeHashes: [EXCLUDED_HASH] }
    const { result } = renderModule({ actionTarget: selectAll(100, scope, [SCHEDULED_HASH]) })

    act(() => result.current.pick("torrent.delete"))
    await scheduleDelete()

    expect(mockedApi.bulkAction.mock.calls).toEqual([[INSTANCE_ID, expect.objectContaining({ action: "scheduleDelete", hashes: [], selectAll: true, search: "ubuntu", excludeHashes: [EXCLUDED_HASH] })]])
    expect(mockedToast.success).toHaveBeenCalledWith("scheduledDelete.scheduled/100", expect.anything())
  })

  it("names the part that was scheduled, reads the list before it names a request across instances that failed, and says that a clock marks each saved one", async () => {
    mockedApi.bulkAction.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error("offline"))
    const { result, refetchSpy } = renderModule({ actionTarget: selectAll(50, { filters: makeFilters(), search: "" }, [SCHEDULED_HASH]) })

    act(() => result.current.pick("torrent.delete"))
    await findCrossSeeds([crossSeedMatch({ instanceId: 9, hash: OTHER_CROSS_SEED_HASH })])
    refetchSpy.mockClear()
    await scheduleDelete()

    expect(mockedApi.bulkAction.mock.calls.map(([scope, body]) => [scope, body.action])).toEqual([[INSTANCE_ID, "scheduleDelete"], [0, "scheduleDelete"]])
    expect(mockedToast.success).toHaveBeenCalledWith("scheduledDelete.scheduled/50", expect.anything())
    expect(mockedToast.error).toHaveBeenCalledWith("scheduledDelete.partlyFailed", { description: "offline scheduledDelete.clockMarksScheduled" })
    expect(countListRefetches(refetchSpy)).toBe(1)
    expect(refetchSpy.mock.invocationCallOrder[0]).toBeLessThan(mockedToast.error.mock.invocationCallOrder[0])
    refetchSpy.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(countListRefetches(refetchSpy)).toBe(1)
  })

  it("takes the schedule off the rows and names the failure when the server refuses", async () => {
    mockedApi.bulkAction.mockRejectedValueOnce(new Error("boom"))
    const { result } = renderModule({ actionTarget: ticks("h1", "h2") })

    act(() => result.current.pick("torrent.delete"))
    await scheduleDelete()

    expect(mockedToast.error).toHaveBeenCalledWith("scheduledDelete.failed/2", { description: "boom" })
    expect(mockedToast.success).not.toHaveBeenCalled()
    expect(shownRows("h1", "h2").map(row => row.scheduled_delete)).toEqual([undefined, undefined])
  })
})

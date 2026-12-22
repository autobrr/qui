/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { bulkDialogReducer, bulkRequest, cancelScheduledDeleteRequest, CLOSED_DIALOG, deleteRequests, deleteSize, dialogLists, dialogPick, editTargets, resolvePick, type BulkDialog, type PickOutcome } from "../bulk-action-state"
import { BULK_ACTION_IDS, type BulkActionId } from "@/lib/bulk-actions"
import type { ActionTarget } from "@/lib/torrent-selection"
import { makeFilters } from "@/test/mockFilters"
import { LIST_FACTS } from "@/test/mockListFacts"
import { makeTorrent } from "@/test/mockTorrent"
import type { Torrent } from "@/types"

describe("resolvePick", () => {
  const outcomesForOne: Record<BulkActionId, PickOutcome> = {
    "torrent.pause": { kind: "run", pick: { action: "pause" } },
    "torrent.resume": { kind: "run", pick: { action: "resume" } },
    "torrent.recheck": { kind: "run", pick: { action: "recheck" } },
    "torrent.reannounce": { kind: "run", pick: { action: "reannounce" } },
    "torrent.delete": { kind: "open", dialog: { name: "delete", deleteCrossSeeds: false } },
    "torrent.cancel-scheduled-delete": { kind: "cancelScheduledDelete" },
    "torrent.top-priority": { kind: "run", pick: { action: "topPriority" } },
    "torrent.increase-priority": { kind: "run", pick: { action: "increasePriority" } },
    "torrent.decrease-priority": { kind: "run", pick: { action: "decreasePriority" } },
    "torrent.bottom-priority": { kind: "run", pick: { action: "bottomPriority" } },
    "torrent.force-start-on": { kind: "run", pick: { action: "forceStart", enable: true } },
    "torrent.force-start-off": { kind: "run", pick: { action: "forceStart", enable: false } },
    "torrent.sequential-download-on": { kind: "run", pick: { action: "toggleSequentialDownload", enable: true } },
    "torrent.sequential-download-off": { kind: "run", pick: { action: "toggleSequentialDownload", enable: false } },
    "torrent.auto-tmm-on": { kind: "open", dialog: { name: "toggleAutoTMM", enable: true } },
    "torrent.auto-tmm-off": { kind: "open", dialog: { name: "toggleAutoTMM", enable: false } },
    "torrent.set-category": { kind: "open", dialog: { name: "setCategory" } },
    "torrent.set-tags": { kind: "open", dialog: { name: "setTags" } },
    "torrent.set-location": { kind: "open", dialog: { name: "setLocation" } },
    "torrent.set-share-limits": { kind: "open", dialog: { name: "setShareLimit" } },
    "torrent.set-speed-limits": { kind: "open", dialog: { name: "setSpeedLimits" } },
    "torrent.set-comment": { kind: "open", dialog: { name: "setComment" } },
    "torrent.rename": { kind: "open", dialog: { name: "renameTorrent" } },
    "torrent.export": { kind: "export" },
    "torrent.transfer": { kind: "open", dialog: { name: "transfer" } },
    "torrent.share": { kind: "open", dialog: { name: "share" } },
  }

  it("has unique Bulk action ids", () => {
    expect(new Set(BULK_ACTION_IDS).size).toBe(BULK_ACTION_IDS.length)
  })

  it.each(BULK_ACTION_IDS)("resolves %s for 1 torrent to its request, dialog, or export", (id) => {
    expect(resolvePick(id, 1)).toEqual(outcomesForOne[id])
  })

  it("asks before Recheck and Reannounce on more than 1 torrent", () => {
    expect(resolvePick("torrent.recheck", 2)).toEqual({ kind: "open", dialog: { name: "recheck" } })
    expect(resolvePick("torrent.reannounce", 2)).toEqual({ kind: "open", dialog: { name: "reannounce" } })
  })

  it("refuses Rename unless exactly one torrent is the target", () => {
    expect(resolvePick("torrent.rename", 0)).toBeNull()
    expect(resolvePick("torrent.rename", 2)).toBeNull()
    expect(resolvePick("torrent.rename", 1)).toEqual({ kind: "open", dialog: { name: "renameTorrent" } })
  })

  it("runs a category from the category submenu at once", () => {
    expect(resolvePick({ kind: "category", category: "movies" }, 40)).toEqual({ kind: "run", pick: { action: "setCategory", category: "movies" } })
    expect(resolvePick({ kind: "category", category: "" }, 40)).toEqual({ kind: "run", pick: { action: "setCategory", category: "" } })
  })
})

describe("bulkDialogReducer", () => {
  const recheck: BulkDialog = { name: "recheck" }

  it("opens the named dialog in place of another one", () => {
    const state = bulkDialogReducer(recheck, { type: "open", dialog: { name: "toggleAutoTMM", enable: true } })
    expect(state).toEqual({ name: "toggleAutoTMM", enable: true })
  })

  it("starts each open of the delete dialog with \"also delete cross-seeds\" cleared", () => {
    const openDelete = (state: BulkDialog) => {
      const outcome = resolvePick("torrent.delete", 2)
      if (!outcome || outcome.kind !== "open") throw new Error("delete must open a dialog")
      return bulkDialogReducer(state, { type: "open", dialog: outcome.dialog })
    }
    const checked = bulkDialogReducer(openDelete(CLOSED_DIALOG), { type: "deleteCrossSeeds", checked: true })
    expect(checked).toEqual({ name: "delete", deleteCrossSeeds: true })

    expect(openDelete(checked)).toEqual({ name: "delete", deleteCrossSeeds: false })
    expect(openDelete(bulkDialogReducer(checked, { type: "close" }))).toEqual({ name: "delete", deleteCrossSeeds: false })
  })

  it("keeps \"also delete cross-seeds\" out of the other dialogs", () => {
    expect(bulkDialogReducer(recheck, { type: "deleteCrossSeeds", checked: true })).toBe(recheck)
  })

  it("closes on close", () => {
    expect(bulkDialogReducer(recheck, { type: "close" })).toBe(CLOSED_DIALOG)
  })

  it("confirms the pick of the dialog, with the direction of automatic management", () => {
    expect(dialogPick({ name: "reannounce" })).toEqual({ action: "reannounce" })
    expect(dialogPick({ name: "toggleAutoTMM", enable: true })).toEqual({ action: "toggleAutoTMM", enable: true })
  })
})

describe("bulkRequest", () => {
  const ticks: ActionTarget = { kind: "ticks", hashes: ["a", "b"], count: 2, previewTorrents: [] }

  it("sends the ticked hashes to the instance of the page", () => {
    expect(bulkRequest({ action: "pause" }, { instanceId: 7, actionTarget: ticks, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS })).toEqual({
      scope: 7,
      count: 2,
      editTargets: [{ instanceId: 7, hash: "a" }, { instanceId: 7, hash: "b" }],
      body: { action: "pause", hashes: ["a", "b"], targets: undefined, selectAll: false, instanceIds: undefined },
    })
  })

  it("sends the instance subset of the page and the direction of a toggle", () => {
    const pairs: ActionTarget = { kind: "ticks", hashes: [], targets: [{ instanceId: 3, hash: "x" }, { instanceId: 4, hash: "y" }], count: 2, previewTorrents: [] }
    expect(bulkRequest({ action: "forceStart", enable: false }, { instanceId: 0, instanceIds: [3, 4], actionTarget: pairs, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS })).toEqual({
      scope: 0,
      count: 2,
      editTargets: [{ instanceId: 3, hash: "x" }, { instanceId: 4, hash: "y" }],
      body: { action: "forceStart", enable: false, hashes: [], targets: [{ instanceId: 3, hash: "x" }, { instanceId: 4, hash: "y" }], selectAll: false, instanceIds: [3, 4] },
    })
  })

  it("sends the Select all scope with its Exclusions, and the instance subset of the target wins", () => {
    const filters = makeFilters({ categories: ["movies"] })
    const selectAll: ActionTarget = { kind: "selectAll", selectAll: { filters, search: "linux", instanceIds: [3], excludeTargets: [{ instanceId: 3, hash: "skip" }] }, count: 39, previewTorrents: [{ ...makeTorrent({ hash: "loaded" }), instanceId: 3 } as Torrent] }
    expect(bulkRequest({ action: "resume" }, { instanceId: 0, instanceIds: [3, 4], actionTarget: selectAll, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS })).toEqual({
      scope: 0,
      count: 39,
      editTargets: [{ instanceId: 3, hash: "loaded" }],
      body: { action: "resume", hashes: [], selectAll: true, filters, search: "linux", instanceIds: [3], excludeTargets: [{ instanceId: 3, hash: "skip" }] },
    })
  })
})

describe("requestSent", () => {
  it("closes the dialog of the action at once, except the move of files, which waits for the server", () => {
    const category: BulkDialog = { name: "setCategory" }
    const location: BulkDialog = { name: "setLocation" }

    expect(bulkDialogReducer(category, { type: "requestSent", action: "setCategory" })).toBe(CLOSED_DIALOG)
    expect(bulkDialogReducer(category, { type: "requestSent", action: "pause" })).toBe(category)
    expect(bulkDialogReducer(location, { type: "requestSent", action: "setLocation" })).toBe(location)
    expect(bulkDialogReducer(location, { type: "requestSucceeded", action: "setLocation" })).toBe(CLOSED_DIALOG)
  })

  it.each(["setCategory", "setComment", "recheck"] as const)("keeps a %s dialog that opened after the request was sent open when that request succeeds", (name) => {
    const sent = bulkDialogReducer({ name }, { type: "requestSent", action: name })
    const reopened = bulkDialogReducer(sent, { type: "open", dialog: { name } })

    expect(bulkDialogReducer(reopened, { type: "requestSucceeded", action: name })).toBe(reopened)
  })
})

describe("editTargets", () => {
  it("names each ticked torrent on the instance of the page or on its own instance in the unified list, and the loaded rows of a Select all without its Exclusions", () => {
    const ticks: ActionTarget = { kind: "ticks", hashes: ["a"], count: 1, previewTorrents: [] }
    const pairs: ActionTarget = { kind: "ticks", hashes: [], targets: [{ instanceId: 3, hash: "x" }], count: 1, previewTorrents: [] }
    const selectAll: ActionTarget = { kind: "selectAll", selectAll: { filters: makeFilters(), search: "" }, count: 40, previewTorrents: [makeTorrent({ hash: "a" }), makeTorrent({ hash: "b" })] }

    expect(editTargets({ instanceId: 7, actionTarget: ticks })).toEqual([{ instanceId: 7, hash: "a" }])
    expect(editTargets({ instanceId: 0, actionTarget: pairs })).toEqual([{ instanceId: 3, hash: "x" }])
    expect(editTargets({ instanceId: 7, actionTarget: selectAll })).toEqual([{ instanceId: 7, hash: "a" }, { instanceId: 7, hash: "b" }])
  })

  it("gives a delete the rows of the selection and of the cross-seeds that go in the same request", () => {
    const ticks: ActionTarget = { kind: "ticks", hashes: ["a"], count: 1, previewTorrents: [makeTorrent({ hash: "a" })] }
    const published = { instanceId: 7, actionTarget: ticks, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS }

    expect(deleteRequests(published, [{ instanceId: 7, hash: "cs" }], false).map(request => request.editTargets)).toEqual([[{ instanceId: 7, hash: "a" }, { instanceId: 7, hash: "cs" }]])
    expect(deleteRequests(published, [{ instanceId: 9, hash: "cs" }], false).map(request => request.editTargets)).toEqual([[{ instanceId: 7, hash: "a" }], [{ instanceId: 9, hash: "cs" }]])
  })
})

describe("deleteSize", () => {
  const facts = { instanceId: 7, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS }
  const loaded = [makeTorrent({ hash: "a", size: 100 }), makeTorrent({ hash: "b", size: 200 })]
  const selectAll: ActionTarget = { kind: "selectAll", selectAll: { filters: makeFilters(), search: "" }, count: 40, previewTorrents: loaded }

  it("gives the total of the filter minus the loaded Exclusions in Select all mode", () => {
    expect(deleteSize({ ...facts, actionTarget: selectAll, totalSize: 1000, excludedSize: 300 })).toBe(700)
  })

  it("gives the size of the ticked torrents", () => {
    const ticks: ActionTarget = { kind: "ticks", hashes: ["a", "b"], count: 2, previewTorrents: loaded }
    expect(deleteSize({ ...facts, actionTarget: ticks, totalSize: 1000 })).toBe(300)
  })

  it("gives the size of the loaded torrents of the Action target when the result is 0", () => {
    expect(deleteSize({ ...facts, actionTarget: selectAll })).toBe(300)
    expect(deleteSize({ ...facts, actionTarget: selectAll, totalSize: 300, excludedSize: 300 })).toBe(300)
  })
})

describe("dialogLists", () => {
  const facts = LIST_FACTS
  const metadata = { tags: ["instance-tag"], categories: { tv: { name: "tv", savePath: "/tv" } } }
  const listCategories = { movies: { name: "movies", savePath: "/movies" }, tv: { name: "tv", savePath: "/tv" } }

  it("shows each category and each tag of the list response in the Unified view", () => {
    const lists = dialogLists({ ...facts, isCrossInstance: true, categories: listCategories, tags: ["a", "b"] }, undefined, false)
    expect(lists).toEqual({ tags: ["a", "b"], categories: listCategories, isLoadingTags: false, isLoadingCategories: false })
  })

  it("falls back to the metadata of the instance when the cross-instance response has no lists", () => {
    const lists = dialogLists({ ...facts, isCrossInstance: true }, metadata, false)
    expect(lists).toMatchObject({ tags: ["instance-tag"], categories: metadata.categories })
  })

  it("shows the metadata of the instance on a single instance", () => {
    const lists = dialogLists({ ...facts, categories: listCategories, tags: ["a"] }, metadata, false)
    expect(lists).toMatchObject({ tags: ["instance-tag"], categories: metadata.categories })
  })

  it("shows the loading state while the metadata loads and the list is empty", () => {
    expect(dialogLists(facts, undefined, true)).toEqual({ tags: [], categories: {}, isLoadingTags: true, isLoadingCategories: true })
    const lists = dialogLists({ ...facts, isCrossInstance: true, categories: listCategories }, undefined, true)
    expect(lists).toMatchObject({ isLoadingTags: true, isLoadingCategories: false })
  })
})

describe("cancelScheduledDeleteRequest", () => {
  const schedule = { seeding_time_seconds: 604800, ratio: 1, delete_files: false }
  const scheduledA = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef01", scheduled_delete: schedule })
  const unscheduledB = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef02" })
  const scheduledC = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef03", scheduled_delete: schedule })
  const facts = { instanceId: 7, totalSize: 0, excludedSize: 0, listFacts: LIST_FACTS }

  it("cancels only the scheduled torrents of a mixed ticked selection", () => {
    const actionTarget: ActionTarget = {
      kind: "ticks",
      hashes: [scheduledA.hash, unscheduledB.hash, scheduledC.hash],
      count: 3,
      previewTorrents: [scheduledA, unscheduledB, scheduledC],
    }

    expect(cancelScheduledDeleteRequest({ ...facts, actionTarget })).toEqual({
      scope: 7,
      count: 2,
      editTargets: [{ instanceId: 7, hash: scheduledA.hash }, { instanceId: 7, hash: scheduledC.hash }],
      body: {
        action: "cancelScheduledDelete",
        hashes: [scheduledA.hash, scheduledC.hash],
        selectAll: false,
        instanceIds: undefined,
      },
    })
  })

  it("uses the all-instances scope with only scheduled targets when cancelling across instances", () => {
    const actionTarget: ActionTarget = {
      kind: "ticks",
      hashes: [],
      targets: [{ instanceId: 3, hash: scheduledA.hash }, { instanceId: 4, hash: unscheduledB.hash }],
      count: 2,
      previewTorrents: [{ ...scheduledA, instanceId: 3 } as Torrent, { ...unscheduledB, instanceId: 4 } as Torrent],
    }

    expect(cancelScheduledDeleteRequest({ ...facts, instanceId: 0, instanceIds: [3, 4], actionTarget })).toEqual({
      scope: 0,
      count: 1,
      editTargets: [{ instanceId: 3, hash: scheduledA.hash }],
      body: {
        action: "cancelScheduledDelete",
        hashes: [],
        targets: [{ instanceId: 3, hash: scheduledA.hash }],
        selectAll: false,
        instanceIds: [3, 4],
      },
    })
  })

  it("sends the Select all scope with its filters and marks the count unknown when rows are unloaded", () => {
    const filters = makeFilters({ categories: ["movies"] })
    const actionTarget: ActionTarget = {
      kind: "selectAll",
      selectAll: { filters, search: "linux", excludeHashes: [unscheduledB.hash] },
      count: 40,
      previewTorrents: [scheduledA],
    }

    expect(cancelScheduledDeleteRequest({ ...facts, actionTarget })).toEqual({
      scope: 7,
      count: "unknown",
      editTargets: [{ instanceId: 7, hash: scheduledA.hash }],
      body: {
        action: "cancelScheduledDelete",
        hashes: [],
        selectAll: true,
        filters,
        search: "linux",
        excludeHashes: [unscheduledB.hash],
        instanceIds: undefined,
      },
    })
  })
})

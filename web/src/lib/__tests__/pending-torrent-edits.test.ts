/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  applyTorrentEdits,
  beginTorrentEdit,
  busyTorrentKeys,
  dropTorrentEdit,
  getTorrentEdits,
  resetTorrentEditsForTests,
  settleTorrentEdit,
  SETTLED_PATCH_GRACE_MS,
  SETTLED_REMOVE_GRACE_MS,
  subscribeToTorrentEdits,
  UNSETTLED_EDIT_LIFETIME_MS
} from "../pending-torrent-edits"
import { predictRowEdit, tagsPatch } from "../torrent-edit-predictions"
import { buildShareLimitFormState } from "@/components/torrents/torrentLimitDialogHelpers"
import type { CrossInstanceTorrent, Torrent } from "@/types"

const row = (hash: string, fields: Partial<Torrent> = {}) => ({ hash, state: "uploading", progress: 1, category: "", tags: "", ...fields }) as Torrent

beforeEach(() => {
  vi.useFakeTimers()
  resetTorrentEditsForTests()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("pending torrent edits", () => {
  it("matches a row of the unified list by its own instance", () => {
    const rows = [{ ...row("aa"), instanceId: 2 } as CrossInstanceTorrent, { ...row("aa"), instanceId: 3 } as CrossInstanceTorrent]
    beginTorrentEdit([{ instanceId: 3, hash: "aa" }], predictRowEdit({ action: "setCategory", category: "tv" }))

    const applied = applyTorrentEdits(rows, getTorrentEdits(), 0)

    expect(applied.rows.map(current => current.category)).toEqual(["", "tv"])
  })

  it("shows a predicted value on the target rows only, keeps the other rows and the list itself when nothing matches, and puts the old value back at once when the request fails", () => {
    const rows = [row("aa"), row("bb")]
    const id = beginTorrentEdit([{ instanceId: 1, hash: "AA" }], predictRowEdit({ action: "setCategory", category: "tv" }))
    const applied = applyTorrentEdits(rows, getTorrentEdits(), 1)
    expect(applied.rows[0].category).toBe("tv")
    expect(applied.rows[1]).toBe(rows[1])
    expect(applyTorrentEdits(rows, getTorrentEdits(), 2).rows).toBe(rows)

    dropTorrentEdit(id)

    expect(applyTorrentEdits(rows, getTorrentEdits(), 1).rows).toBe(rows)
  })

  it("keeps the predicted value after the server answers, until the next list update had time to arrive", () => {
    const rows = [row("aa")]
    const id = beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "setCategory", category: "tv" }))
    settleTorrentEdit(id)

    vi.advanceTimersByTime(SETTLED_PATCH_GRACE_MS - 1)
    expect(applyTorrentEdits(rows, getTorrentEdits(), 1).rows[0].category).toBe("tv")
    vi.advanceTimersByTime(1)

    expect(getTorrentEdits()).toHaveLength(0)
  })

  it("marks the rows of a delete with files busy, hides and counts them only after the server confirmed, and stops counting them when the list no longer holds them", () => {
    const rows = [row("aa"), row("bb")]
    const id = beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "delete", deleteFiles: true }))

    expect(applyTorrentEdits(rows, getTorrentEdits(), 1).rows).toBe(rows)
    expect(busyTorrentKeys(getTorrentEdits()).has("1:aa")).toBe(true)

    settleTorrentEdit(id, { kind: "remove" })

    expect(applyTorrentEdits(rows, getTorrentEdits(), 1)).toEqual({ rows: [rows[1]], removed: 1 })
    expect(applyTorrentEdits([rows[1]], getTorrentEdits(), 1)).toEqual({ rows: [rows[1]], removed: 0 })
    expect(busyTorrentKeys(getTorrentEdits()).size).toBe(0)

    vi.advanceTimersByTime(SETTLED_REMOVE_GRACE_MS)
    expect(getTorrentEdits()).toHaveLength(0)
  })

  it("forgets a busy mark when its request ends, and an edit whose request never answers", () => {
    const busy = beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "reannounce" }))
    settleTorrentEdit(busy)
    expect(getTorrentEdits()).toHaveLength(0)

    beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "pause" }))
    vi.advanceTimersByTime(UNSETTLED_EDIT_LIFETIME_MS)
    expect(getTorrentEdits()).toHaveLength(0)
  })

  it("tells its listeners about each change", () => {
    const listener = vi.fn()
    const unsubscribe = subscribeToTorrentEdits(listener)

    const id = beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "pause" }))
    dropTorrentEdit(id)
    unsubscribe()
    beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "pause" }))

    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe("predictRowEdit", () => {
  const predicted = (request: Parameters<typeof predictRowEdit>[0], current: Torrent) => {
    const edit = predictRowEdit(request)
    return edit.kind === "patch" ? edit.patch(current) : edit.kind
  }

  it("predicts the state the server reports after pause, resume, recheck, and force start, and only marks rows busy for an action whose result it cannot know", () => {
    expect(predicted({ action: "pause" }, row("aa", { progress: 0.4 }))).toEqual({ state: "pausedDL" })
    expect(predicted({ action: "resume" }, row("aa"))).toEqual({ state: "queuedUP" })
    expect(predicted({ action: "recheck" }, row("aa", { progress: 0.4 }))).toEqual({ state: "checkingDL" })
    expect(predicted({ action: "forceStart", enable: true }, row("aa"))).toEqual({ force_start: true, state: "forcedUP" })
    expect(predicted({ action: "forceStart", enable: false }, row("aa"))).toEqual({ force_start: false })
    expect(predicted({ action: "reannounce" }, row("aa"))).toBe("busy")
    expect(predicted({ action: "setLocation" }, row("aa"))).toBe("busy")
    expect(predicted({ action: "topPriority" }, row("aa"))).toBe("busy")
    expect(predicted({ action: "delete", deleteFiles: true }, row("aa"))).toBe("busy")
    expect(predicted({ action: "delete", deleteFiles: false }, row("aa"))).toBe("remove")
  })

  it("adds and removes tags without a duplicate, in the format of the list", () => {
    const current = row("aa", { tags: "one, two" })

    expect(predicted({ action: "addTags", tags: "two,three" }, current)).toEqual({ tags: "one, two, three" })
    expect(predicted({ action: "removeTags", tags: "one" }, current)).toEqual({ tags: "two" })
    expect(predicted({ action: "setTags", tags: "x,y" }, current)).toEqual({ tags: "x, y" })
    expect(tagsPatch(["three"], ["one"])(current)).toEqual({ tags: "two, three" })
  })

  it("turns limits in KiB/s into the bytes of a row and leaves an unset share limit alone", () => {
    expect(predicted({ action: "setUploadLimit", uploadLimit: 100 }, row("aa"))).toEqual({ up_limit: 102400 })
    expect(predicted({ action: "setDownloadLimit", downloadLimit: 0 }, row("aa"))).toEqual({ dl_limit: 0 })
    expect(predicted({ action: "setShareLimit", ratioLimit: 2 }, row("aa"))).toEqual({ ratio_limit: 2 })
  })

  it("clears scheduled_delete on cancelScheduledDelete and restores it on rollback", () => {
    const schedule = { seeding_time_seconds: 604800, ratio: 1, delete_files: false }
    const rows = [row("aa", { scheduled_delete: schedule }), row("bb", { scheduled_delete: schedule })]
    const id = beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "cancelScheduledDelete" }))

    expect(applyTorrentEdits(rows, getTorrentEdits(), 1).rows.map(current => current.scheduled_delete)).toEqual([undefined, schedule])

    dropTorrentEdit(id)

    expect(applyTorrentEdits(rows, getTorrentEdits(), 1).rows.map(current => current.scheduled_delete)).toEqual([schedule, schedule])
  })

  it("seeds a Share Limits dialog reopened before the reply with the action and the mode of the save, so a second save does not send the old ones back", () => {
    const current = row("aa", { ratio_limit: 1, share_limit_action: "RemoveWithContent", share_limits_mode: "MatchAny" })
    beginTorrentEdit([{ instanceId: 1, hash: "aa" }], predictRowEdit({ action: "setShareLimit", ratioLimit: 2, seedingTimeLimit: -2, inactiveSeedingTimeLimit: -2, shareLimitAction: "Stop", shareLimitsMode: "MatchAll" }))

    const reopened = buildShareLimitFormState(applyTorrentEdits([current], getTorrentEdits(), 1).rows)

    expect([reopened.ratio.customValue, reopened.action.value, reopened.matchingMode.value]).toEqual([2, "Stop", "MatchAll"])
  })
})

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import {
  buildUndoScheduledDeleteSteps,
  countReplacedSchedules,
  scheduledDeleteEqual,
  sharedScheduledDelete,
  valuesFromScheduledDelete
} from "@/lib/scheduled-delete"
import { makeTorrent } from "@/test/mockTorrent"

const HASH_A = "abcdef0123456789abcdef0123456789abcdef01"
const HASH_B = "abcdef0123456789abcdef0123456789abcdef02"
const HASH_C = "abcdef0123456789abcdef0123456789abcdef03"

describe("scheduled-delete helpers", () => {
  const sevenDaysRatioOne = { seeding_time_seconds: 7 * 86400, ratio: 1, delete_files: false }
  const halfDayOnly = { seeding_time_seconds: 43200, delete_files: true }
  const ratioOnly = { ratio: 1.5, delete_files: false }

  it("finds a shared schedule only when every loaded torrent has the exact same schedule", () => {
    expect(sharedScheduledDelete([])).toBeUndefined()
    expect(sharedScheduledDelete([makeTorrent({ hash: HASH_A })])).toBeUndefined()
    expect(sharedScheduledDelete([
      makeTorrent({ hash: HASH_A, scheduled_delete: sevenDaysRatioOne }),
      makeTorrent({ hash: HASH_B, scheduled_delete: { ...sevenDaysRatioOne } }),
    ])).toEqual(sevenDaysRatioOne)
    expect(sharedScheduledDelete([
      makeTorrent({ hash: HASH_A, scheduled_delete: sevenDaysRatioOne }),
      makeTorrent({ hash: HASH_B, scheduled_delete: { ...sevenDaysRatioOne, delete_files: true } }),
    ])).toBeUndefined()
    expect(sharedScheduledDelete([
      makeTorrent({ hash: HASH_A, scheduled_delete: sevenDaysRatioOne }),
      makeTorrent({ hash: HASH_B }),
    ])).toBeUndefined()
  })

  it("converts a saved schedule back into input values", () => {
    expect(valuesFromScheduledDelete(sevenDaysRatioOne)).toEqual({ days: "7", ratio: "1.0" })
    expect(valuesFromScheduledDelete(halfDayOnly)).toEqual({ days: "0.5", ratio: "" })
    expect(valuesFromScheduledDelete(ratioOnly)).toEqual({ days: "", ratio: "1.5" })
  })

  it("counts only scheduled torrents whose existing schedule differs from the new one", () => {
    const torrents = [
      makeTorrent({ hash: HASH_A, scheduled_delete: sevenDaysRatioOne }),
      makeTorrent({ hash: HASH_B, scheduled_delete: halfDayOnly }),
      makeTorrent({ hash: HASH_C }),
    ]

    expect(scheduledDeleteEqual(sevenDaysRatioOne, { ...sevenDaysRatioOne })).toBe(true)
    expect(countReplacedSchedules(torrents, sevenDaysRatioOne)).toBe(1)
    expect(countReplacedSchedules(torrents, ratioOnly)).toBe(2)
    expect(countReplacedSchedules([], ratioOnly)).toBe(0)
  })

  it("groups undo entries into cancel and restore requests with minimal calls", () => {
    const blocked = { ...sevenDaysRatioOne, block_cross_seeds: true }
    const steps = buildUndoScheduledDeleteSteps([
      { target: { instanceId: 7, hash: HASH_A }, previous: undefined },
      { target: { instanceId: 7, hash: HASH_B }, previous: blocked },
      { target: { instanceId: 7, hash: HASH_C }, previous: { ...blocked } },
    ], 7)

    expect(scheduledDeleteEqual(sevenDaysRatioOne, blocked)).toBe(false)
    expect(steps).toEqual([
      {
        scope: 7,
        targets: [{ instanceId: 7, hash: HASH_A }],
        body: { action: "cancelScheduledDelete", hashes: [HASH_A], selectAll: false },
      },
      {
        scope: 7,
        targets: [{ instanceId: 7, hash: HASH_B }, { instanceId: 7, hash: HASH_C }],
        body: {
          action: "scheduleDelete",
          hashes: [HASH_B, HASH_C],
          selectAll: false,
          seedingTimeSeconds: 7 * 86400,
          ratio: 1,
          deleteFiles: false,
          blockCrossSeeds: true,
        },
      },
    ])
  })

  it("uses the all-instances scope when undo entries span instances", () => {
    const steps = buildUndoScheduledDeleteSteps([
      { target: { instanceId: 7, hash: HASH_A }, previous: undefined },
      { target: { instanceId: 9, hash: HASH_B }, previous: undefined },
    ], 7)

    expect(steps).toEqual([
      {
        scope: 0,
        targets: [{ instanceId: 7, hash: HASH_A }, { instanceId: 9, hash: HASH_B }],
        body: {
          action: "cancelScheduledDelete",
          hashes: [],
          targets: [{ instanceId: 7, hash: HASH_A }, { instanceId: 9, hash: HASH_B }],
          selectAll: false,
        },
      },
    ])
  })
})

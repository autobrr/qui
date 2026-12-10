/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { noteListSeedingTimes, noteSeedingTimes, seedingTimeAt } from "@/lib/scheduled-delete"
import { makeTorrent } from "@/test/mockTorrent"
import type { TorrentResponse } from "@/types"

const arrived = Date.UTC(2026, 11, 10)
const minuteLater = arrived + 60_000
const scheduled = { seeding_time_seconds: 7 * 86400, delete_files: false }

describe("seedingTimeAt", () => {
  it("adds the time since the row arrived while the torrent seeds", () => {
    const row = makeTorrent({ hash: "bbbb0001", state: "stalledUP", seeding_time: 100, scheduled_delete: scheduled })
    noteSeedingTimes([row], arrived)

    expect(seedingTimeAt(row, minuteLater)).toBe(160)
  })

  it("adds nothing while the torrent is stopped, since qBittorrent does not count that time", () => {
    const row = makeTorrent({ hash: "bbbb0002", state: "stoppedUP", seeding_time: 100, scheduled_delete: scheduled })
    noteSeedingTimes([row], arrived)

    expect(seedingTimeAt(row, minuteLater)).toBe(100)
  })

  it("counts again from a row that arrives with a new seeding time", () => {
    noteSeedingTimes([makeTorrent({ hash: "bbbb0003", state: "uploading", seeding_time: 100, scheduled_delete: scheduled })], arrived)
    const fresh = makeTorrent({ hash: "bbbb0003", state: "uploading", seeding_time: 150, scheduled_delete: scheduled })
    noteSeedingTimes([fresh], minuteLater)

    expect(seedingTimeAt(fresh, minuteLater + 10_000)).toBe(160)
  })

  it("keeps the counts of the same torrent on two instances apart", () => {
    const one = { ...makeTorrent({ hash: "bbbb0004", state: "uploading", seeding_time: 100, scheduled_delete: scheduled }), instanceId: 1, instanceName: "one" }
    const two = { ...one, seeding_time: 500, instanceId: 2, instanceName: "two" }
    noteSeedingTimes([one], arrived)
    noteSeedingTimes([two], minuteLater)

    expect(seedingTimeAt(one, minuteLater)).toBe(160)
    expect(seedingTimeAt(two, minuteLater)).toBe(500)
  })

  it("notes the rows of a list page and of the all-instances list", () => {
    const row = makeTorrent({ hash: "bbbb0005", state: "uploading", seeding_time: 100, scheduled_delete: scheduled })
    const crossRow = { ...makeTorrent({ hash: "bbbb0006", state: "uploading", seeding_time: 200, scheduled_delete: scheduled }), instanceId: 3, instanceName: "three" }
    noteListSeedingTimes({ torrents: [row], cross_instance_torrents: [crossRow], total: 2 } as TorrentResponse, arrived)

    expect(seedingTimeAt(row, minuteLater)).toBe(160)
    expect(seedingTimeAt(crossRow, minuteLater)).toBe(260)
  })
})

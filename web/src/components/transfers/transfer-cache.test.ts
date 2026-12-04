/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { TransferRow } from "@/lib/transfers-api"
import { fitsFilter, stillCancelling } from "./transfer-cache"

const row = (id: number, state: TransferRow["state"], finishedAt: string | null = "2026-11-17T10:00:00Z"): TransferRow => ({
  id, kind: "transfer", way: "sftp", state, startedBy: "user", ruleId: null, ruleName: "", sourceInstanceId: 1, targetInstanceId: 2,
  hash: "", name: `Built.Name.${id}-GRP`, torrents: 1, size: 0, after: "keepSeeding", leaveStopped: false, retryAt: null,
  failureClass: "", failureReason: "", createdAt: "2026-11-17T09:00:00Z", finishedAt, hints: [], step: "", progress: null,
})

describe("transfer cache", () => {
  it("puts each state in its filter", () => {
    expect(fitsFilter(row(1, "cancelled"), "finished")).toBe(true)
    expect(fitsFilter(row(1, "checking"), "active")).toBe(true)
    expect(fitsFilter(row(1, "failed"), "finished")).toBe(false)
    expect(fitsFilter(row(1, "failed"), "all")).toBe(true)
  })

  it("forgets a cancelled row once it has ended, and keeps the same set while none has", () => {
    const cancelled = new Set([3, 4])
    expect(stillCancelling(cancelled, [row(3, "copying", null)])).toBe(cancelled)
    expect([...stillCancelling(cancelled, [row(3, "cancelled")])]).toEqual([4])
  })
})

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { TransferRow } from "@/lib/transfers-api"

import { canRetry, percentOf, rowStepKey, timeLeftMs } from "./transfer-display"

function row(edit: Partial<TransferRow>): TransferRow {
  return {
    id: 1, kind: "transfer", way: "sftp", state: "waiting", startedBy: "user", ruleId: null, ruleName: "",
    sourceInstanceId: 1, targetInstanceId: 2, hash: "aaaa", name: "Show.S01.1080p-GRP", torrents: 1, size: 0,
    after: "removeWithFiles", leaveStopped: false, retryAt: null, failureClass: "", failureReason: "",
    createdAt: "2026-11-17T10:00:00Z", finishedAt: null, hints: [], step: "", progress: null,
    ...edit,
  }
}

describe("the Retry of a row", () => {
  it("waits for the end of the cleanup of a cancelled run", () => {
    expect(canRetry(row({ state: "cancelled", finishedAt: null }))).toBe(false)
    expect(canRetry(row({ state: "cancelled", finishedAt: "2026-11-17T11:00:00Z" }))).toBe(true)
  })
})

describe("the progress of a row", () => {
  it("rounds the share down and keeps it at most 100", () => {
    expect(percentOf({ done: 999, total: 1000, speed: 0 })).toBe(99)
    expect(percentOf({ done: 1000, total: 1000, speed: 0 })).toBe(100)
    expect(percentOf({ done: 5, total: 0, speed: 0 })).toBe(0)
  })

  it("knows the time left only with a speed", () => {
    expect(timeLeftMs({ done: 400, total: 1000, speed: 200 })).toBe(3000)
    expect(timeLeftMs({ done: 400, total: 1000, speed: 0 })).toBeNull()
  })
})

describe("the step of a row", () => {
  it("names the step a running row is at, in the present for a step that the details name in the past", () => {
    expect(rowStepKey(row({ state: "finishing", step: "remove from source" }))).toBe("steps.removeFromSource")
    expect(rowStepKey(row({ state: "checking", step: "check on the target" }))).toBe("currentSteps.check")
    expect(rowStepKey(row({ state: "finishing", step: "added" }))).toBe("steps.added")
  })

  it("names no step for a row that does not run, a step it does not know, or the start", () => {
    expect(rowStepKey(row({ state: "failed", step: "copy the missing files" }))).toBeNull()
    expect(rowStepKey(row({ state: "copying", step: "teleport" }))).toBeNull()
    expect(rowStepKey(row({ state: "copying", step: "start" }))).toBeNull()
  })

  it("stops naming the preparation once the copy counts bytes, as a fresh copy records no step of its own", () => {
    expect(rowStepKey(row({ state: "copying", step: "prepare" }))).toBe("currentSteps.prepare")
    expect(rowStepKey(row({ state: "copying", step: "prepare", progress: { done: 0, total: 1000, speed: 0 } }))).toBeNull()
  })
})

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { manualApplyBlocker, type ManualApplyState } from "./manual-apply-blocker"

const ready: ManualApplyState = {
  hasFile: true, fileRead: true, targetCount: 1, assembling: false, assemblyUnavailable: "",
  checkRunning: false, checkFailed: false, packReady: false, proposalFound: true,
}
const pack: ManualApplyState = { ...ready, assembling: true, targetCount: 2, proposalFound: false, packReady: true }

describe("manualApplyBlocker", () => {
  it("lets one target with a proposal through, and a pack that is ready", () => {
    expect(manualApplyBlocker(ready)).toBeNull()
    expect(manualApplyBlocker(pack)).toBeNull()
  })

  it("names the first step the user still has to wait for or take", () => {
    expect(manualApplyBlocker({ ...ready, hasFile: false, fileRead: false })).toEqual({ kind: "pickFile" })
    expect(manualApplyBlocker({ ...ready, fileRead: false })).toEqual({ kind: "readingFile" })
    expect(manualApplyBlocker({ ...ready, targetCount: 0 })).toEqual({ kind: "noTarget" })
    expect(manualApplyBlocker({ ...ready, proposalFound: false })).toEqual({ kind: "comparing" })
  })

  it("names why a pack cannot be built yet", () => {
    expect(manualApplyBlocker({ ...pack, assemblyUnavailable: "no_link_mode", checkRunning: true })).toEqual({ kind: "assemblyUnavailable", reason: "no_link_mode" })
    expect(manualApplyBlocker({ ...pack, checkRunning: true, checkFailed: true })).toEqual({ kind: "checking" })
    expect(manualApplyBlocker({ ...pack, checkFailed: true })).toEqual({ kind: "checkFailed" })
    expect(manualApplyBlocker({ ...pack, packReady: false })).toEqual({ kind: "packNotReady" })
  })
})

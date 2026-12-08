/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { makeTorrent } from "@/test/mockTorrent"
import { transferShareOffer } from "./transfer-share-offer"

const demo = vi.hoisted(() => ({ isDemo: false }))
vi.mock("@/lib/demo", () => ({ get isDemo() { return demo.isDemo } }))

const hashA = "a".repeat(40)
const hashB = "b".repeat(40)

describe("transferShareOffer", () => {
  afterEach(() => {
    demo.isDemo = false
  })

  it("offers Transfer and Share for one torrent", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 1, [3], false)).toEqual({ transfer: true, share: true })
  })

  it("offers Transfer and Share for several ticked torrents on one instance", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA }), makeTorrent({ hash: hashB })], 2, [3], false)).toEqual({ transfer: true, share: true })
  })

  it("offers Transfer in Select all mode on one instance, also for the rows that the browser did not load", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA }), makeTorrent({ hash: hashB })], 2, [3], true)).toEqual({ transfer: true, share: true })
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 5000, [3], true)).toEqual({ transfer: true, share: false })
  })

  it("offers no Transfer in Select all mode over several instances", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 5000, [3, 4], true)).toEqual({ transfer: false, share: false })
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 5000, undefined, true)).toEqual({ transfer: false, share: false })
  })

  it("offers neither in Select all mode when the loaded rows show torrents of another instance, as the cross-seed filter does", () => {
    const rows = [makeTorrent({ hash: hashA }), { ...makeTorrent({ hash: hashB }), instanceId: 4 }]
    expect(transferShareOffer(rows, 4, [3], true)).toEqual({ transfer: false, share: false })
  })

  it("offers no Transfer in Select all mode when a loaded row is a helper torrent", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA, qui_helper: "share" })], 5000, [3], true)).toEqual({ transfer: false, share: false })
  })

  it("offers Transfer for Select all when it selects one torrent", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 1, [3], true)).toEqual({ transfer: true, share: true })
  })

  it("offers neither for torrents on several instances", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA }), makeTorrent({ hash: hashB })], 2, [3, 4], false)).toEqual({ transfer: false, share: false })
  })

  it("offers neither when the menu cannot name each torrent of the selection", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 40, [3], false)).toEqual({ transfer: false, share: false })
  })

  it("offers neither for a helper torrent of a Transfer or a Share", () => {
    expect(transferShareOffer([makeTorrent({ hash: hashA, qui_helper: "transfer" })], 1, [3], false)).toEqual({ transfer: false, share: false })
  })

  it("offers Share for at most 100 torrents, the most that one Share request takes, and Transfer with no limit", () => {
    const torrents = (count: number) => Array.from({ length: count }, (_, i) => makeTorrent({ hash: i.toString(16).padStart(40, "0") }))
    expect(transferShareOffer(torrents(100), 100, [3], false)).toEqual({ transfer: true, share: true })
    expect(transferShareOffer(torrents(101), 101, [3], false)).toEqual({ transfer: true, share: false })
    expect(transferShareOffer(torrents(500), 500, [3], false)).toEqual({ transfer: true, share: false })
  })

  it("offers neither in the demo, which serves no Transfer or Share request", () => {
    demo.isDemo = true
    expect(transferShareOffer([makeTorrent({ hash: hashA })], 1, [3], false)).toEqual({ transfer: false, share: false })
  })
})

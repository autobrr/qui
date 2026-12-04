/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import i18n from "@/i18n"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useCrossSeedInstanceState", () => ({ useCrossSeedInstanceState: vi.fn() }))
vi.mock("@/hooks/useTransferQueue", () => ({ useTransferQueue: vi.fn() }))

import { navStatuses } from "./nav-status"

const t = i18n.getFixedT(null, "common")

describe("navStatuses", () => {
  it("shows nothing while nothing runs or waits", () => {
    expect(navStatuses({ transferQueue: 0, crossSeed: {}, t })).toEqual({})
  })

  it("counts the transfers that run or wait", () => {
    expect(navStatuses({ transferQueue: 3, crossSeed: {}, t }).transfers).toEqual({ kind: "count", count: 3, label: "3 items running or waiting" })
  })

  it("marks Cross-seed running, and names a search scan before an RSS run", () => {
    expect(navStatuses({ transferQueue: 0, crossSeed: { 1: { rssEnabled: true, rssRunning: true } }, t })["cross-seed"]).toEqual({ kind: "running", label: "Cross-seed RSS running" })
    expect(navStatuses({ transferQueue: 0, crossSeed: { 1: { rssRunning: true }, 2: { searchRunning: true } }, t })["cross-seed"]).toEqual({ kind: "running", label: "Scan running" })
  })

  it("marks Search when an enabled indexer failed its last test, and counts only enabled ones", () => {
    const indexers = [
      { enabled: true, last_test_status: "error" },
      { enabled: true, last_test_status: "error" },
      { enabled: false, last_test_status: "error" },
      { enabled: true, last_test_status: "ok" },
    ]
    expect(navStatuses({ transferQueue: 0, crossSeed: {}, indexers, t }).search).toEqual({ kind: "problem", label: "2 indexers failed their last test" })
  })

  it("leaves Search unmarked while every enabled indexer works", () => {
    const indexers = [{ enabled: true, last_test_status: "ok" }, { enabled: false, last_test_status: "error" }, { enabled: true, last_test_status: "" }]
    expect(navStatuses({ transferQueue: 0, crossSeed: {}, indexers, t }).search).toBeUndefined()
  })

  it("leaves Cross-seed unmarked while RSS is only enabled", () => {
    expect(navStatuses({ transferQueue: 0, crossSeed: { 1: { rssEnabled: true } }, t })["cross-seed"]).toBeUndefined()
  })
})

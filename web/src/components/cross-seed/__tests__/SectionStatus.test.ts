/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { crossSeedSectionStates, type SectionStateInput } from "@/components/cross-seed/SectionStatus"
import { sameForm } from "@/components/cross-seed/unsaved"

const idle: SectionStateInput = {
  settings: { enabled: false, seasonPackEnabled: false, seasonPackAutomationEnabled: false },
  rssRunning: false,
  rssLastRunFailed: false,
  libraryRunning: false,
  libraryScheduled: false,
  dirScanRunning: false,
  dirScanEnabled: false,
}

describe("crossSeedSectionStates", () => {
  it("marks each section off while its switch is off", () => {
    expect(crossSeedSectionStates(idle)).toEqual({ rss: "off", library: "off", directories: "off", "season-packs": "off" })
  })

  it("marks a section on when its switch is on", () => {
    const states = crossSeedSectionStates({
      ...idle,
      settings: { enabled: true, seasonPackEnabled: false, seasonPackAutomationEnabled: true },
      libraryScheduled: true,
      dirScanEnabled: true,
    })
    expect(states).toEqual({ rss: "on", library: "on", directories: "on", "season-packs": "on" })
  })

  it("puts a running run before a failed last run, and a failed run before the switch", () => {
    expect(crossSeedSectionStates({ ...idle, rssRunning: true, rssLastRunFailed: true }).rss).toBe("running")
    expect(crossSeedSectionStates({ ...idle, rssLastRunFailed: true }).rss).toBe("failed")
    expect(crossSeedSectionStates({ ...idle, libraryRunning: true, libraryScheduled: true }).library).toBe("running")
  })

  it("marks Directories running while a directory scan runs, before its switch", () => {
    expect(crossSeedSectionStates({ ...idle, dirScanRunning: true, dirScanEnabled: true }).directories).toBe("running")
    expect(crossSeedSectionStates({ ...idle, dirScanRunning: true, dirScanEnabled: undefined }).directories).toBe("running")
  })

  it("shows no mark while the data is still loading", () => {
    const states = crossSeedSectionStates({ ...idle, settings: undefined, libraryScheduled: undefined, dirScanEnabled: undefined })
    expect(states).toEqual({ rss: undefined, library: undefined, directories: undefined, "season-packs": undefined })
  })
})

describe("sameForm", () => {
  it("compares forms by value", () => {
    expect(sameForm({ tags: ["a"], on: true }, { tags: ["a"], on: true })).toBe(true)
    expect(sameForm({ tags: ["a"], on: true }, { tags: ["a", "b"], on: true })).toBe(false)
  })
})

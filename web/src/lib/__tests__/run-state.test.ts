/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { dirScanRunState, libraryRunState, rssRunState, type DirScanRunInput, type LibraryRunInput, type RssRunInput } from "../run-state"

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key)

const readyRss: RssRunInput = {
  hasEnabledIndexers: true,
  hasTargets: true,
  targetsSaved: true,
  running: false,
  cancelPending: false,
  startPending: false,
  cooldown: { active: false, minutes: 120, remaining: "" },
}

describe("rssRunState", () => {
  it("is ready when nothing blocks a run", () => {
    expect(rssRunState(readyRss, t)).toEqual({ kind: "ready" })
  })

  it.each([
    [{ hasEnabledIndexers: false }, "automation.requiresTorznabIndexer"],
    [{ hasTargets: false }, "toast.selectAtLeastOneInstance"],
    [{ targetsSaved: false }, "toast.saveSettingsFirst"],
    [{ cooldown: { active: true, minutes: 120, remaining: "5m" } }, "automation.runDisabledCooldown {\"minutes\":120,\"remaining\":\"5m\"}"],
    [{ startPending: true }, "run.starting"],
  ] satisfies [Partial<RssRunInput>, string][])("blocks with a reason for %j", (change, reason) => {
    expect(rssRunState({ ...readyRss, ...change }, t)).toEqual({ kind: "blocked", reason })
  })

  it("gives the first reason when two apply", () => {
    expect(rssRunState({ ...readyRss, hasEnabledIndexers: false, hasTargets: false }, t)).toEqual({ kind: "blocked", reason: "automation.requiresTorznabIndexer" })
    expect(rssRunState({ ...readyRss, hasTargets: false, cooldown: { active: true, minutes: 120, remaining: "5m" } }, t)).toEqual({ kind: "blocked", reason: "toast.selectAtLeastOneInstance" })
  })

  it("is running while a run is in progress, even when a reason applies", () => {
    expect(rssRunState({ ...readyRss, running: true, hasEnabledIndexers: false }, t)).toEqual({ kind: "running" })
  })

  it("is cancelling while a cancel request is pending", () => {
    expect(rssRunState({ ...readyRss, running: true, cancelPending: true }, t)).toEqual({ kind: "cancelling" })
  })

  it("names the start time of a run that has not counted its feed yet", () => {
    const progress = { since: "14:02", feedItems: 0, added: 0 }
    expect(rssRunState({ ...readyRss, running: true, progress }, t)).toEqual({ kind: "running", note: "run.rssSince {\"time\":\"14:02\"}" })
  })

  it("names the start time and the counts of a run that has read its feed", () => {
    const progress = { since: "14:02", feedItems: 120, added: 3 }
    expect(rssRunState({ ...readyRss, running: true, progress }, t)).toEqual({ kind: "running", note: "run.rssProgress {\"time\":\"14:02\",\"items\":120,\"added\":3}" })
  })
})

const readyLibrary: LibraryRunInput = {
  hasInstance: true,
  startPending: false,
  running: false,
  cancelPending: false,
  needsGazelle: false,
  hasSearchSource: true,
  scheduledRun: false,
}

describe("libraryRunState", () => {
  it("is ready when nothing blocks a scan", () => {
    expect(libraryRunState(readyLibrary, t)).toEqual({ kind: "ready" })
  })

  it.each([
    [{ hasInstance: false }, "toast.selectInstanceToRun"],
    [{ startPending: true }, "run.starting"],
    [{ needsGazelle: true }, "toast.enableGazelleDescription"],
    [{ hasSearchSource: false }, "toast.configureTorznabOrGazelle"],
  ] satisfies [Partial<LibraryRunInput>, string][])("blocks with a reason for %j", (change, reason) => {
    expect(libraryRunState({ ...readyLibrary, ...change }, t)).toEqual({ kind: "blocked", reason })
  })

  it("gives the first reason when two apply", () => {
    expect(libraryRunState({ ...readyLibrary, hasInstance: false, needsGazelle: true }, t)).toEqual({ kind: "blocked", reason: "toast.selectInstanceToRun" })
    expect(libraryRunState({ ...readyLibrary, needsGazelle: true, hasSearchSource: false }, t)).toEqual({ kind: "blocked", reason: "toast.enableGazelleDescription" })
  })

  it("is running while a scan is in progress, even when a reason applies", () => {
    expect(libraryRunState({ ...readyLibrary, running: true, hasInstance: false }, t)).toEqual({ kind: "running" })
  })

  it("says that the active scan is a scheduled run", () => {
    expect(libraryRunState({ ...readyLibrary, running: true, scheduledRun: true }, t)).toEqual({ kind: "running", note: "scan.schedule.scheduledRunActive" })
  })

  it("is cancelling while a cancel request is pending", () => {
    expect(libraryRunState({ ...readyLibrary, running: true, cancelPending: true }, t)).toEqual({ kind: "cancelling" })
  })
})

describe("libraryRunState progress", () => {
  const running: LibraryRunInput = { ...readyLibrary, running: true }

  it("shows the processed and total torrents of a run", () => {
    expect(libraryRunState({ ...running, progress: { processed: 4, total: 10 } }, t)).toEqual({ kind: "running", note: "scan.torrentsProgress {\"processed\":4,\"total\":10}" })
  })

  it("adds the estimated end of a run", () => {
    const state = libraryRunState({ ...running, progress: { processed: 4, total: 0, eta: "15:00" } }, t)
    expect(state).toEqual({ kind: "running", note: "run.progressWithEta {\"progress\":\"scan.torrentsProgress {\\\"processed\\\":4,\\\"total\\\":\\\"?\\\"}\",\"eta\":\"15:00\"}" })
  })

  it("keeps the scheduled run note beside the progress", () => {
    const state = libraryRunState({ ...running, scheduledRun: true, progress: { processed: 1, total: 2 } }, t)
    expect(state.kind === "running" && state.note?.startsWith("run.noteWithProgress")).toBe(true)
  })
})

const readyDirScan: DirScanRunInput = { directoryEnabled: true, fullScanRunning: false, startPending: false }

describe("dirScanRunState", () => {
  it("is ready when nothing blocks a scan", () => {
    expect(dirScanRunState(readyDirScan, t)).toEqual({ kind: "ready" })
  })

  it("says why a scan of a disabled directory cannot start", () => {
    expect(dirScanRunState({ ...readyDirScan, directoryEnabled: false }, t)).toEqual({ kind: "blocked", reason: "dirScan.runBlocked.disabled" })
  })

  it("is blocked while a start is pending", () => {
    expect(dirScanRunState({ ...readyDirScan, startPending: true }, t)).toEqual({ kind: "blocked", reason: "run.starting" })
  })

  it("is running while a full scan runs", () => {
    expect(dirScanRunState({ ...readyDirScan, fullScanRunning: true, directoryEnabled: false }, t)).toEqual({ kind: "running" })
  })
})

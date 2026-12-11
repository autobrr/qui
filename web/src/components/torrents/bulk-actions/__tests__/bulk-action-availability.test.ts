/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { canRunBulkAction, type BulkActionCanRunContext } from "../bulk-action-availability"
import { BULK_ACTION_IDS, type BulkActionAvailability, type BulkActionId } from "@/lib/bulk-actions"
import { EMPTY_ACTION_TARGET, type ActionTarget } from "@/lib/torrent-selection"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import type { InstanceCapabilities, Torrent } from "@/types"

describe("canRunBulkAction", () => {
  const fullCaps = { supportsRenameTorrent: true, supportsSetComment: true, supportsTorrentExport: true } as InstanceCapabilities
  const schedule = { seeding_time_seconds: 604800, ratio: 1, delete_files: false }
  const one = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef01" })
  const scheduledOne = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef01", scheduled_delete: schedule })
  const two = [one, makeTorrent({ hash: "1234567890abcdef1234567890abcdef12345678" })]
  const oneTick: ActionTarget = { kind: "ticks", hashes: [one.hash], count: 1, previewTorrents: [one] }
  const scheduledOneTick: ActionTarget = { kind: "ticks", hashes: [scheduledOne.hash], count: 1, previewTorrents: [scheduledOne] }
  const twoTicks: ActionTarget = { kind: "ticks", hashes: two.map(t => t.hash), count: 2, previewTorrents: two }
  const unifiedOne: ActionTarget = { kind: "ticks", hashes: [], targets: [{ instanceId: 7, hash: one.hash }], count: 1, previewTorrents: [{ ...one, instanceId: 7 } as Torrent] }
  const unifiedTwo: ActionTarget = {
    kind: "ticks",
    hashes: [],
    targets: [{ instanceId: 7, hash: two[0].hash }, { instanceId: 8, hash: two[1].hash }],
    count: 2,
    previewTorrents: [{ ...two[0], instanceId: 7 } as Torrent, { ...two[1], instanceId: 8 } as Torrent],
  }
  const selectAllTarget = (count: number): ActionTarget => ({ kind: "selectAll", selectAll: { filters: makeFilters(), search: "" }, count, previewTorrents: [one] })

  const ctx = (overrides: Partial<BulkActionCanRunContext> = {}): BulkActionCanRunContext => ({
    instanceId: 7,
    isSwitching: false,
    capabilitiesByInstance: { 7: fullCaps },
    pending: { setLocation: false, export: false },
    ...overrides,
  })

  it("allows every Bulk action id for 1 ticked torrent on a capable instance, except a switch to its current state", () => {
    for (const id of BULK_ACTION_IDS.filter(id => id !== "torrent.sequential-download-off")) {
      expect(canRunBulkAction(id, scheduledOneTick, ctx()), id).toEqual({ canRun: true })
    }
  })

  it("answers switching for every Bulk action id during a switch, even when empty or not offered", () => {
    for (const id of BULK_ACTION_IDS) {
      expect(canRunBulkAction(id, EMPTY_ACTION_TARGET, ctx({ isSwitching: true, instanceId: 0, capabilitiesByInstance: {} })), id).toEqual({ canRun: false, reason: "switching" })
      expect(canRunBulkAction(id, oneTick, ctx({ isSwitching: true })), id).toEqual({ canRun: false, reason: "switching" })
    }
  })

  it("answers empty for every Bulk action id when nothing is ticked", () => {
    for (const id of BULK_ACTION_IDS) {
      expect(canRunBulkAction(id, EMPTY_ACTION_TARGET, ctx()), id).toEqual({ canRun: false, reason: "empty" })
    }
  })

  const cases: Array<[string, BulkActionId, ActionTarget, Partial<BulkActionCanRunContext>, BulkActionAvailability]> = [
    ["Rename needs 1 torrent when supported", "torrent.rename", twoTicks, {}, { canRun: false, reason: "single-only" }],
    ["Rename is not offered when unsupported, even with 2 torrents", "torrent.rename", twoTicks, { capabilitiesByInstance: { 7: { ...fullCaps, supportsRenameTorrent: false } } }, { canRun: false, reason: "not-offered" }],
    ["Rename stays offered while single-instance capabilities load", "torrent.rename", oneTick, { capabilitiesByInstance: {} }, { canRun: true }],
    ["Rename is not offered on Unified", "torrent.rename", unifiedOne, { instanceId: 0 }, { canRun: false, reason: "not-offered" }],
    ["Set comment is not offered when unsupported", "torrent.set-comment", oneTick, { capabilitiesByInstance: { 7: { ...fullCaps, supportsSetComment: false } } }, { canRun: false, reason: "not-offered" }],
    ["Set comment checks activeInstanceIds for Unified Select all", "torrent.set-comment", selectAllTarget(10), { instanceId: 0, activeInstanceIds: [7, 8], capabilitiesByInstance: { 7: fullCaps, 8: fullCaps } }, { canRun: true }],
    ["Set comment is not offered for Unified Select all with no active instances", "torrent.set-comment", selectAllTarget(10), { instanceId: 0, activeInstanceIds: [], capabilitiesByInstance: {} }, { canRun: false, reason: "not-offered" }],
    ["Export is not offered when unsupported, even while exporting", "torrent.export", oneTick, { capabilitiesByInstance: { 7: { ...fullCaps, supportsTorrentExport: false } }, pending: { setLocation: false, export: true } }, { canRun: false, reason: "not-offered" }],
    ["Export is pending while exporting", "torrent.export", oneTick, { pending: { setLocation: false, export: true } }, { canRun: false, reason: "pending" }],
    ["Set location is pending while setLocation runs", "torrent.set-location", oneTick, { pending: { setLocation: true, export: false } }, { canRun: false, reason: "pending" }],
    ["Pause stays runnable while setLocation and export are pending", "torrent.pause", oneTick, { pending: { setLocation: true, export: true } }, { canRun: true }],
    ["Transfer is not offered across two instances on Unified", "torrent.transfer", unifiedTwo, { instanceId: 0 }, { canRun: false, reason: "not-offered" }],
    ["Transfer is offered on Unified when all ticked torrents share one instance", "torrent.transfer", unifiedOne, { instanceId: 0 }, { canRun: true }],
    ["Share is not offered for >100 torrents", "torrent.share", selectAllTarget(101), {}, { canRun: false, reason: "not-offered" }],
    ["Transfer stays offered for Select all >100 on one instance", "torrent.transfer", selectAllTarget(101), {}, { canRun: true }],
    ["Transfer is not offered for a qui helper torrent", "torrent.transfer", { kind: "ticks", hashes: [one.hash], count: 1, previewTorrents: [makeTorrent({ hash: one.hash, qui_helper: "transfer" })] }, {}, { canRun: false, reason: "not-offered" }],
    ["Cancel scheduled delete is not offered when no loaded torrent has a schedule", "torrent.cancel-scheduled-delete", oneTick, {}, { canRun: false, reason: "not-offered" }],
    ["Sequential download on is not offered when every ticked torrent has it", "torrent.sequential-download-on", { kind: "ticks", hashes: [one.hash], count: 1, previewTorrents: [makeTorrent({ hash: one.hash, seq_dl: true })] }, {}, { canRun: false, reason: "not-offered" }],
    ["Sequential download on and off are offered on a mixed selection", "torrent.sequential-download-off", { kind: "ticks", hashes: two.map(t => t.hash), count: 2, previewTorrents: [two[0], { ...two[1], seq_dl: true }] }, {}, { canRun: true }],
    ["Sequential download off stays offered in Select all while some torrents are not loaded", "torrent.sequential-download-off", selectAllTarget(10), {}, { canRun: true }],
    ["Missing instance scope offers no Bulk action", "torrent.pause", oneTick, { instanceId: -1 }, { canRun: false, reason: "not-offered" }],
  ]

  it.each(cases)("%s", (_name, id, target, overrides, expected) => {
    expect(canRunBulkAction(id, target, ctx(overrides))).toEqual(expected)
  })
})

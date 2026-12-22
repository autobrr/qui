/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { BulkActionAvailability, BulkActionBlockedReason, BulkActionId } from "@/lib/bulk-actions"
import { hasScheduledDelete } from "@/lib/scheduled-delete"
import { actionTargetInstanceIds, type ActionTarget } from "@/lib/torrent-selection"
import type { InstanceCapabilities } from "@/types"
import { transferShareOffer } from "../transfer-share-offer"

export interface BulkActionCanRunContext {
  instanceId: number
  isSwitching: boolean
  capabilitiesByInstance?: Readonly<Record<number, InstanceCapabilities | undefined>>
  activeInstanceIds?: readonly number[]
  pending: {
    setLocation: boolean
    export: boolean
  }
}

const CAN_RUN_BULK_ACTION: BulkActionAvailability = { canRun: true }

function blocked(reason: BulkActionBlockedReason): BulkActionAvailability {
  return { canRun: false, reason }
}

function targetSupportsCapability(
  target: ActionTarget,
  context: BulkActionCanRunContext,
  capability: "supportsSetComment" | "supportsTorrentExport"
): boolean {
  const targetIds = actionTargetInstanceIds(target, context.instanceId)
  const ids = targetIds ?? context.activeInstanceIds ?? []
  if (ids.length === 0) {
    return false
  }
  return ids.every(id => context.capabilitiesByInstance?.[id]?.[capability] === true)
}

function everyKnownTorrentHas(target: ActionTarget, seqDl: boolean): boolean {
  return target.previewTorrents.length >= target.count && target.previewTorrents.every(torrent => torrent.seq_dl === seqDl)
}

export function canRunBulkAction(
  id: BulkActionId,
  target: ActionTarget,
  context: BulkActionCanRunContext
): BulkActionAvailability {
  if (context.isSwitching) {
    return blocked("switching")
  }
  if (target.count <= 0) {
    return blocked("empty")
  }
  if (context.instanceId < 0) {
    return blocked("not-offered")
  }

  switch (id) {
    case "torrent.pause":
    case "torrent.resume":
    case "torrent.recheck":
    case "torrent.reannounce":
    case "torrent.delete":
    case "torrent.top-priority":
    case "torrent.increase-priority":
    case "torrent.decrease-priority":
    case "torrent.bottom-priority":
    case "torrent.force-start-on":
    case "torrent.force-start-off":
    case "torrent.auto-tmm-on":
    case "torrent.auto-tmm-off":
    case "torrent.set-category":
    case "torrent.set-tags":
    case "torrent.set-share-limits":
    case "torrent.set-speed-limits":
      return CAN_RUN_BULK_ACTION
    case "torrent.sequential-download-on":
    case "torrent.sequential-download-off":
      return everyKnownTorrentHas(target, id === "torrent.sequential-download-on")
        ? blocked("not-offered")
        : CAN_RUN_BULK_ACTION
    case "torrent.set-location":
      return context.pending.setLocation ? blocked("pending") : CAN_RUN_BULK_ACTION
    case "torrent.set-comment":
      return targetSupportsCapability(target, context, "supportsSetComment")
        ? CAN_RUN_BULK_ACTION
        : blocked("not-offered")
    case "torrent.rename": {
      if (context.instanceId <= 0 || context.capabilitiesByInstance?.[context.instanceId]?.supportsRenameTorrent === false) {
        return blocked("not-offered")
      }
      if (target.count !== 1) {
        return blocked("single-only")
      }
      return CAN_RUN_BULK_ACTION
    }
    case "torrent.export":
      if (!targetSupportsCapability(target, context, "supportsTorrentExport")) {
        return blocked("not-offered")
      }
      return context.pending.export ? blocked("pending") : CAN_RUN_BULK_ACTION
    case "torrent.transfer": {
      const targetIds = actionTargetInstanceIds(target, context.instanceId)
      const offer = transferShareOffer(target.previewTorrents, target.count, targetIds, target.kind === "selectAll")
      return offer.transfer ? CAN_RUN_BULK_ACTION : blocked("not-offered")
    }
    case "torrent.share": {
      const targetIds = actionTargetInstanceIds(target, context.instanceId)
      const offer = transferShareOffer(target.previewTorrents, target.count, targetIds, target.kind === "selectAll")
      return offer.share ? CAN_RUN_BULK_ACTION : blocked("not-offered")
    }
    case "torrent.cancel-scheduled-delete":
      return target.previewTorrents.some(hasScheduledDelete)
        ? CAN_RUN_BULK_ACTION
        : blocked("not-offered")
  }
}

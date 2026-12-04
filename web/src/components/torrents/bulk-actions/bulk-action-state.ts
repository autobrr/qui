/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ListFacts, TorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import type { InstanceMetadata } from "@/hooks/useInstanceMetadata"
import type { TorrentAction } from "./bulk-action-requests"
import type { api } from "@/lib/api"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { buildTorrentActionTargets, type TorrentActionTarget } from "@/lib/torrent-action-targets"
import { actionTargetRequest } from "@/lib/torrent-selection"
import { getTotalSize } from "@/lib/torrent-utils"
import type { Category } from "@/types"

type QueueAction = "topPriority" | "increasePriority" | "decreasePriority" | "bottomPriority"
type ValueDialogAction = "setTags" | "setShareLimit" | "setSpeedLimits" | "setComment" | "renameTorrent" | "transfer" | "share"

export type RequestPick =
  | { action: "pause" | "resume" | "recheck" | "reannounce" | QueueAction }
  | { action: "forceStart" | "toggleSequentialDownload" | "toggleAutoTMM"; enable: boolean }
  | { action: "setCategory"; category: string }

export type BulkActionPick =
  | RequestPick
  | { action: "delete" | "setLocation" | "export" | ValueDialogAction }
  | { action: "setCategory"; category?: undefined }

export type BulkWarmAction = "delete" | "setTags"

export type BulkDialog =
  | { name: "closed" }
  | { name: "recheck" }
  | { name: "reannounce" }
  | { name: "toggleAutoTMM"; enable: boolean }
  | { name: "delete"; deleteCrossSeeds: boolean }
  | { name: "setLocation" | "setCategory" | ValueDialogAction }

type OpenBulkDialog = Exclude<BulkDialog, { name: "closed" }>
const CONFIRMATION_DIALOGS = ["recheck", "reannounce", "toggleAutoTMM"] as const
type ConfirmationDialog = Extract<OpenBulkDialog, { name: (typeof CONFIRMATION_DIALOGS)[number] }>

export function isConfirmationDialog(dialog: BulkDialog): dialog is ConfirmationDialog {
  return (CONFIRMATION_DIALOGS as readonly string[]).includes(dialog.name)
}

export type BulkDialogEvent =
  | { type: "open"; dialog: OpenBulkDialog }
  | { type: "close" }
  | { type: "requestSent"; action: BulkActionPick["action"] | TorrentAction }
  | { type: "requestSucceeded"; action: BulkActionPick["action"] | TorrentAction }
  | { type: "deleteCrossSeeds"; checked: boolean }

export const CLOSED_DIALOG: BulkDialog = { name: "closed" }

export function bulkDialogReducer(state: BulkDialog, event: BulkDialogEvent): BulkDialog {
  switch (event.type) {
    case "open":
      return event.dialog
    case "close":
      return CLOSED_DIALOG
    case "requestSent":
      return state.name === event.action && event.action !== "setLocation" ? CLOSED_DIALOG : state
    case "requestSucceeded":
      return state.name === "setLocation" && event.action === "setLocation" ? CLOSED_DIALOG : state
    case "deleteCrossSeeds":
      return state.name === "delete" ? { ...state, deleteCrossSeeds: event.checked } : state
  }
}

export type PickOutcome = { kind: "run"; pick: RequestPick } | { kind: "open"; dialog: OpenBulkDialog } | { kind: "export" }

export function resolvePick(pick: BulkActionPick, count: number): PickOutcome {
  switch (pick.action) {
    case "recheck":
    case "reannounce":
      return count > 1 ? { kind: "open", dialog: { name: pick.action } } : { kind: "run", pick }
    case "toggleAutoTMM":
      return { kind: "open", dialog: { name: pick.action, enable: pick.enable } }
    case "delete":
      return { kind: "open", dialog: { name: pick.action, deleteCrossSeeds: false } }
    case "setCategory":
      return pick.category === undefined ? { kind: "open", dialog: { name: pick.action } } : { kind: "run", pick }
    case "setLocation":
    case "setTags":
    case "setShareLimit":
    case "setSpeedLimits":
    case "setComment":
    case "renameTorrent":
    case "transfer":
    case "share":
      return { kind: "open", dialog: { name: pick.action } }
    case "export":
      return { kind: "export" }
    default:
      return { kind: "run", pick }
  }
}

export function dialogPick(dialog: ConfirmationDialog): RequestPick {
  return dialog.name === "toggleAutoTMM" ? { action: dialog.name, enable: dialog.enable } : { action: dialog.name }
}

export function requestInstanceId(published: TorrentSelectionSummary, targets: TorrentActionTarget[] = []): number {
  return targets.some(target => target.instanceId !== published.instanceId) ? ALL_INSTANCES_ID : published.instanceId
}

export type BulkRequestValues = Omit<Parameters<typeof api.bulkAction>[1], "action" | "hashes" | "targets" | "selectAll" | "filters" | "search" | "excludeHashes" | "excludeTargets" | "instanceIds"> & { action: TorrentAction }

export function editTargets({ actionTarget, instanceId }: Pick<TorrentSelectionSummary, "actionTarget" | "instanceId">): TorrentActionTarget[] {
  if (actionTarget.kind === "selectAll") return buildTorrentActionTargets(actionTarget.previewTorrents, instanceId)
  return actionTarget.targets ?? actionTarget.hashes.map(hash => ({ instanceId, hash }))
}

export function bulkRequest(values: BulkRequestValues, published: TorrentSelectionSummary) {
  const { actionTarget, instanceIds } = published
  return {
    scope: requestInstanceId(published),
    count: actionTarget.count,
    editTargets: editTargets(published),
    body: { ...values, instanceIds, ...actionTargetRequest(actionTarget) },
  }
}

export interface DeleteRequest {
  scope: number
  count: number
  clientHashes: string[]
  editTargets: TorrentActionTarget[]
  body: Parameters<typeof api.bulkAction>[1]
}

export function deleteRequests(published: TorrentSelectionSummary, crossSeedTargets: TorrentActionTarget[], deleteFiles: boolean): DeleteRequest[] {
  const { actionTarget, instanceIds } = published
  const crossSeedScope = requestInstanceId(published, crossSeedTargets)
  const merged = actionTarget.kind === "selectAll" || crossSeedScope !== published.instanceId ? [] : crossSeedTargets
  const mergedHashes = merged.map(target => target.hash)
  const request = actionTargetRequest(actionTarget)
  const targetHashes = actionTarget.kind === "selectAll" ? actionTarget.previewTorrents.map(torrent => torrent.hash) : actionTarget.targets?.map(target => target.hash) ?? actionTarget.hashes
  const requests: DeleteRequest[] = [{
    scope: requestInstanceId(published),
    count: actionTarget.count + mergedHashes.length,
    clientHashes: [...targetHashes, ...mergedHashes],
    editTargets: [...editTargets(published), ...merged],
    body: {
      action: "delete",
      deleteFiles,
      instanceIds,
      ...request,
      hashes: request.targets ? request.hashes : [...request.hashes, ...mergedHashes],
      targets: request.targets && [...request.targets, ...merged],
    },
  }]
  if (merged.length === 0 && crossSeedTargets.length > 0) {
    requests.push({
      scope: crossSeedScope,
      count: crossSeedTargets.length,
      clientHashes: crossSeedTargets.map(target => target.hash),
      editTargets: crossSeedTargets,
      body: { action: "delete", deleteFiles, instanceIds, hashes: [], targets: crossSeedTargets },
    })
  }
  return requests
}

export function deleteSize({ actionTarget, totalSize, excludedSize }: TorrentSelectionSummary): number {
  const size = actionTarget.kind === "selectAll" ? Math.max(totalSize - excludedSize, 0) : getTotalSize(actionTarget.previewTorrents)
  return size > 0 ? size : getTotalSize(actionTarget.previewTorrents)
}

export interface DialogLists {
  tags: string[]
  categories: Record<string, Category>
  isLoadingTags: boolean
  isLoadingCategories: boolean
}

export function dialogLists(facts: ListFacts | undefined, metadata: InstanceMetadata | undefined, isMetadataLoading: boolean): DialogLists {
  const metadataTags = metadata?.tags ?? []
  const metadataCategories = metadata?.categories ?? {}
  const tags = facts?.isCrossInstance ? (facts.tags ?? metadataTags) : metadataTags
  const categories = facts?.isCrossInstance ? (facts.categories ?? metadataCategories) : metadataCategories
  return {
    tags,
    categories,
    isLoadingTags: isMetadataLoading && tags.length === 0,
    isLoadingCategories: isMetadataLoading && Object.keys(categories).length === 0,
  }
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ColumnFilter } from "@/lib/column-filter-utils"
import type { TorrentActionTarget } from "@/lib/torrent-action-targets"
import { combineFilterExpr } from "@/lib/torrent-filters"
import type { CrossInstanceTorrent, Torrent, TorrentFilters } from "@/types"

export interface SelectionRangeRun {
  base: ReadonlySet<string>
  startKey: string
  cursorKey: string
}

export interface TorrentSelectionState {
  isAllSelected: boolean
  selected: ReadonlySet<string>
  excluded: ReadonlySet<string>
  absentExclusions: ReadonlySet<string>
  verifiedCount?: { total: number | null; count: number }
  scope: string
  rangeRun: SelectionRangeRun | null
}

export type ExtendRangeInput =
  | { startKey: string; cursorKey: string; rangeKeys: string[]; reset?: boolean }
  | { startKey: string; cursorKey: string; step: { kind: "add" | "remove"; key: string } }

export type TorrentSelectionEvent =
  | { type: "tick"; keys: string[]; checked: boolean }
  | { type: "selectOnly"; key: string }
  | ({ type: "extendRange" } & ExtendRangeInput)
  | { type: "endRange" }
  | { type: "selectAll" }
  | { type: "clear" }
  | { type: "restore"; selection: TorrentSelectionState }
  | { type: "scope"; scope: string }
  | { type: "verified"; selection: TorrentSelectionState; result?: TorrentSelectionState["verifiedCount"] }
  | { type: "membership"; selection: TorrentSelectionState; absent: ReadonlySet<string> }

export const EMPTY_SELECTION: TorrentSelectionState = {
  isAllSelected: false,
  selected: new Set(),
  excluded: new Set(),
  absentExclusions: new Set(),
  scope: "",
  rangeRun: null,
}

function withKeys(set: ReadonlySet<string>, keys: string[], add: boolean): Set<string> {
  const next = new Set(set)
  for (const key of keys) {
    if (add) {
      next.add(key)
    } else {
      next.delete(key)
    }
  }
  return next
}

export function selectionReducer(state: TorrentSelectionState, event: TorrentSelectionEvent): TorrentSelectionState {
  switch (event.type) {
    case "tick":
      if (state.isAllSelected) {
        return {
          ...state,
          verifiedCount: undefined,
          excluded: withKeys(state.excluded, event.keys, !event.checked),
          absentExclusions: withKeys(state.absentExclusions, event.keys, false),
          rangeRun: null,
        }
      }
      return { ...state, selected: withKeys(state.selected, event.keys, event.checked), rangeRun: null }
    case "selectOnly":
      return { ...EMPTY_SELECTION, scope: state.scope, selected: new Set([event.key]) }
    case "extendRange": {
      if (state.isAllSelected) {
        return state
      }
      const existing = state.rangeRun && !("reset" in event && event.reset) ? state.rangeRun : null
      const base = existing ? existing.base : state.selected
      let selected: Set<string>
      if ("step" in event && existing) {
        selected = new Set(state.selected)
        if (event.step.kind === "add") {
          selected.add(event.step.key)
        } else if (!base.has(event.step.key)) {
          selected.delete(event.step.key)
        }
      } else {
        selected = new Set(base)
        const keys = "rangeKeys" in event ? event.rangeKeys : [event.startKey, event.cursorKey]
        for (const key of keys) {
          selected.add(key)
        }
      }
      return {
        ...state,
        selected,
        rangeRun: { base, startKey: event.startKey, cursorKey: event.cursorKey },
      }
    }
    case "endRange":
      return state.rangeRun ? { ...state, rangeRun: null } : state
    case "selectAll":
      return { ...EMPTY_SELECTION, scope: state.scope, isAllSelected: true }
    case "clear":
      return hasSelection(state) || state.rangeRun ? { ...EMPTY_SELECTION, scope: state.scope } : state
    case "restore":
      return event.selection.scope === state.scope && !hasSelection(state)
        ? { ...event.selection, rangeRun: null }
        : state
    case "verified":
      if (state !== event.selection || !state.isAllSelected) return state
      return { ...state, verifiedCount: event.result }
    case "membership": {
      const { absent } = event
      if (state.isAllSelected) {
        if (!event.selection.isAllSelected || event.selection.scope !== state.scope || event.selection.excluded !== state.excluded) return state
        if (absent.size === state.absentExclusions.size && [...absent].every(key => state.absentExclusions.has(key))) return state
        return { ...state, absentExclusions: absent, verifiedCount: state.verifiedCount?.total === null ? state.verifiedCount : undefined }
      }
      if (event.selection !== state || !absent.size) return state
      return { ...state, selected: withKeys(state.selected, [...absent], false), rangeRun: null }
    }
    case "scope":
      return event.scope === state.scope ? state : { ...EMPTY_SELECTION, scope: event.scope }
  }
}

export function selectionScope(
  instanceId: number,
  instanceIds: number[] | undefined,
  filters: TorrentFilters | undefined,
  search: string,
  columnFilters: ColumnFilter[],
  isMobile: boolean
): string {
  return JSON.stringify([instanceId, instanceIds ?? null, filters ?? null, search, columnFilters, isMobile])
}

export function hasSelection(state: Pick<TorrentSelectionState, "isAllSelected" | "selected">): boolean {
  return state.isAllSelected || state.selected.size > 0
}

export function isKeySelected(state: Pick<TorrentSelectionState, "isAllSelected" | "selected" | "excluded">, key: string): boolean {
  return state.isAllSelected ? !state.excluded.has(key) : state.selected.has(key)
}

export function selectionCount(state: TorrentSelectionState, totalCount: number): number {
  if (state.verifiedCount?.total === totalCount) return state.verifiedCount.count
  return state.isAllSelected ? Math.max(0, totalCount - state.excluded.size + state.absentExclusions.size) : state.selected.size
}

export function selectAllCheckboxFlags(state: TorrentSelectionState, rowKeys: string[]) {
  if (state.isAllSelected) {
    const checked = state.excluded.size === state.absentExclusions.size
    return { checked, indeterminate: !checked }
  }
  const checked = state.selected.size > 0 && rowKeys.length > 0 && rowKeys.every(key => state.selected.has(key))
  return { checked, indeterminate: state.selected.size > 0 && !checked }
}

export function headerCheckboxEvent(state: Pick<TorrentSelectionState, "isAllSelected" | "selected">): TorrentSelectionEvent {
  return hasSelection(state) ? { type: "clear" } : { type: "selectAll" }
}

export function selectAllButtonEvent(state: TorrentSelectionState, totalCount: number): TorrentSelectionEvent {
  return selectionCount(state, totalCount) === totalCount ? { type: "clear" } : { type: "selectAll" }
}

export function getSelectionIdentity(torrent: Torrent, isCrossInstance: boolean, instanceId: number): string {
  if (!isCrossInstance) {
    return torrent.hash
  }

  const crossInstanceId = (torrent as Partial<CrossInstanceTorrent>).instanceId
  const resolvedInstanceId = typeof crossInstanceId === "number" && crossInstanceId > 0 ? crossInstanceId : instanceId
  return `${resolvedInstanceId}:${torrent.hash}`
}

export function rememberTickedTorrents(
  cache: Map<string, Torrent>,
  selectedKeys: ReadonlySet<string>,
  rows: Torrent[],
  getKey: (torrent: Torrent) => string
): Torrent[] {
  for (const key of cache.keys()) {
    if (!selectedKeys.has(key)) {
      cache.delete(key)
    }
  }
  for (const row of rows) {
    const key = getKey(row)
    if (selectedKeys.has(key)) {
      cache.set(key, row)
    }
  }
  return [...cache.values()]
}

function selectionKeyTargets(keys: Iterable<string>, isCrossInstance: boolean, instanceId: number): TorrentActionTarget[] {
  const targets: TorrentActionTarget[] = []
  for (const key of keys) {
    if (!isCrossInstance) {
      targets.push({ instanceId, hash: key })
      continue
    }
    const separator = key.indexOf(":")
    const targetInstanceId = Number.parseInt(key.slice(0, separator), 10)
    const hash = key.slice(separator + 1)
    if (targetInstanceId > 0 && hash !== "") {
      targets.push({ instanceId: targetInstanceId, hash })
    }
  }
  return targets
}

export function selectionHashesByInstance(keys: Iterable<string>, isCrossInstance: boolean, instanceId: number) {
  const batches = new Map<number, string[]>()
  for (const target of selectionKeyTargets(keys, isCrossInstance, instanceId)) {
    const hashes = batches.get(target.instanceId)
    if (hashes) hashes.push(target.hash)
    else batches.set(target.instanceId, [target.hash])
  }
  return batches
}

export interface ActionTargetScope {
  instanceId: number
  instanceIds?: number[]
  filters: TorrentFilters
  columnFilters: { expr: string | null; inBrowser: boolean } | null
  search: string
  isCrossInstance: boolean
}

export interface SelectAllTarget {
  filters: TorrentFilters
  search: string
  instanceIds?: number[]
  excludeHashes?: string[]
  excludeTargets?: TorrentActionTarget[]
}

export type ActionTarget = { count: number; previewTorrents: Torrent[] } & (
  | { kind: "ticks"; hashes: string[]; targets?: TorrentActionTarget[] }
  | { kind: "selectAll"; selectAll: SelectAllTarget }
)

export const EMPTY_ACTION_TARGET: ActionTarget = { kind: "ticks", hashes: [], count: 0, previewTorrents: [] }

export function buildActionTarget(
  selection: TorrentSelectionState,
  scope: ActionTargetScope,
  rows: { loaded: Torrent[]; ticked: Torrent[]; totalCount: number }
): ActionTarget {
  const { instanceId, isCrossInstance, columnFilters } = scope
  if (!selection.isAllSelected) {
    const targets = selectionKeyTargets(selection.selected, isCrossInstance, instanceId)
    return {
      kind: "ticks",
      ...(isCrossInstance ? { hashes: [], targets } : { hashes: targets.map(target => target.hash) }),
      count: selection.selected.size,
      previewTorrents: rows.ticked,
    }
  }

  const previewTorrents = rows.loaded.filter(torrent => !selection.excluded.has(getSelectionIdentity(torrent, isCrossInstance, instanceId)))
  const excluded = selectionKeyTargets(selection.excluded, isCrossInstance, instanceId)
  const selectedCount = columnFilters?.inBrowser ? selection.verifiedCount?.count ?? 0 : selectionCount(selection, rows.totalCount)
  return {
    kind: "selectAll",
    selectAll: {
      filters: columnFilters ? { ...scope.filters, expr: combineFilterExpr(columnFilters.expr, scope.filters.expr) ?? "" } : scope.filters,
      search: scope.search,
      ...(isCrossInstance ? { instanceIds: scope.instanceIds, excludeTargets: excluded } : { excludeHashes: excluded.map(target => target.hash) }),
    },
    count: Math.max(previewTorrents.length, selectedCount),
    previewTorrents,
  }
}

export function actionTargetInstanceIds(target: ActionTarget, instanceId: number): number[] | undefined {
  if (target.kind === "ticks" && target.targets?.length) {
    return [...new Set(target.targets.map(t => t.instanceId))]
  }
  if (instanceId > 0) {
    return [instanceId]
  }
  if (target.kind === "selectAll") {
    return target.selectAll.instanceIds
  }
  return []
}

export type ActionTargetRequest = ReturnType<typeof actionTargetRequest>

export function actionTargetRequest(target: ActionTarget) {
  if (target.kind === "selectAll") {
    return { hashes: [], selectAll: true, ...target.selectAll }
  }
  return { hashes: target.hashes, targets: target.targets, selectAll: false }
}

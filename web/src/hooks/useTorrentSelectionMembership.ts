/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import type { TorrentListView } from "@/hooks/useTorrentsListQuery"
import { api } from "@/lib/api"
import { EMPTY_SIDEBAR_FILTERS, hasSidebarFilters } from "@/lib/filter-views"
import { actionTargetRequest, getSelectionIdentity, selectionHashesByInstance, type ActionTarget, type TorrentSelectionState } from "@/lib/torrent-selection"
import { isCrossSeedExpr } from "@/lib/torrent-filters"
import type { TorrentResponse } from "@/types"
import { useCallback, useRef } from "react"

const HASH_BATCH_SIZE = 64
const BATCH_TIMEOUT_MS = 10000
const RETRY_DELAY_MS = 30000
const RECHECK_INTERVAL_MS = 60000
const CHANGE_COOLDOWN_MS = 10000

function isUnavailable(snapshot: TorrentResponse) {
  return snapshot.partialResults || snapshot.instanceMeta?.connected === false || snapshot.exprError
}

function isIncomplete(snapshot: TorrentResponse) {
  return isUnavailable(snapshot) || snapshot.cacheMetadata?.isStale
}

function missingKeys(snapshot: TorrentResponse, keys: ReadonlySet<string>, crossInstance: boolean, instanceId: number) {
  const rows = snapshot.crossInstanceTorrents ?? snapshot.cross_instance_torrents ?? snapshot.torrents ?? []
  const missing = new Set(keys)
  for (const row of rows) missing.delete(getSelectionIdentity(row, crossInstance, instanceId))
  const complete = !snapshot.windowPageCount && !snapshot.hasMore && rows.length === snapshot.total
  return { rows, missing, complete }
}

async function checkMissing(
  missing: Set<string>, view: TorrentListView, crossInstance: boolean, selectAll: boolean, controller: AbortController
) {
  const absent = new Set(missing)
  const batches = selectionHashesByInstance(missing, crossInstance, view.instanceId)
  for (const [instanceId, hashes] of batches) {
    for (let i = 0; i < hashes.length; i += HASH_BATCH_SIZE) {
      const timeout = setTimeout(() => controller.abort(), BATCH_TIMEOUT_MS)
      const result = await api.getTorrents(instanceId, {
        preferCached: true,
        limit: HASH_BATCH_SIZE,
        search: selectAll ? view.search : undefined,
        filters: {
          ...(selectAll && view.filters ? view.filters : EMPTY_SIDEBAR_FILTERS),
          hashes: hashes.slice(i, i + HASH_BATCH_SIZE),
        },
      }, controller.signal).catch((error: unknown) => {
        if (!controller.signal.aborted) console.warn("Could not check torrent selection", error)
      }).finally(() => clearTimeout(timeout))
      if (!result) return
      const rows = result.torrents ?? []
      if (controller.signal.aborted || isIncomplete(result) || result.hasMore || rows.length !== result.total) return
      for (const row of rows) {
        absent.delete(getSelectionIdentity(row, crossInstance, instanceId))
      }
    }
  }
  return absent
}

function sameKeys(left: Set<string>, right: Set<string>) {
  if (left.size !== right.size) return false
  for (const key of left) if (!right.has(key)) return false
  return true
}

interface MembershipCheck {
  selection: TorrentSelectionState
  total: number
  page: Set<string>
  missing: Set<string>
  controller: AbortController
  result: { expiresAt: number; refreshAfter: number } | null
}

function canReuse(previous: MembershipCheck, selection: TorrentSelectionState, total: number, page: Set<string>, missing: Set<string>) {
  if (previous.selection.scope !== selection.scope || previous.selection.isAllSelected !== selection.isAllSelected) return false
  if (!sameKeys(previous.missing, missing)) return false
  if (!previous.result) return previous.selection === selection || (selection.isAllSelected && previous.selection.excluded === selection.excluded)
  if (previous.result.expiresAt <= Date.now() || previous.selection.excluded !== selection.excluded) return false
  return previous.result.refreshAfter > Date.now() || (previous.total === total && sameKeys(previous.page, page))
}

export function useTorrentSelectionMembership(view: TorrentListView, crossInstance: boolean) {
  const { selection, dispatch } = useTorrentSelectionContext()
  const lookup = useRef<MembershipCheck | null>(null)
  const latest = useRef<TorrentResponse | null>(null)

  const cancel = useCallback(() => {
    lookup.current?.controller.abort()
    lookup.current = null
  }, [])

  const reconcileSelection = useCallback((snapshot: TorrentResponse) => {
    latest.current = snapshot
    const keys = selection.isAllSelected ? selection.excluded : selection.selected
    if (!keys.size && !selection.verifiedCount) {
      cancel()
      return
    }

    const { rows, missing, complete } = missingKeys(snapshot, keys, crossInstance, view.instanceId)
    const incomplete = isIncomplete(snapshot)
    if (selection.verifiedCount && !incomplete && (complete || (selection.verifiedCount.total !== null && selection.verifiedCount.total !== snapshot.total))) {
      dispatch({ type: "verified", selection })
    }
    if (selection.absentExclusions.size && (!complete || incomplete)) {
      const absent = new Set([...selection.absentExclusions].filter(key => missing.has(key)))
      if (absent.size !== selection.absentExclusions.size) dispatch({ type: "membership", selection, absent })
    }
    if (incomplete) {
      cancel()
      return
    }

    const previous = lookup.current
    const filtered = view.search || view.filters?.hashes?.length || hasSidebarFilters(view.filters ?? {})
    if (!missing.size || (complete && (selection.isAllSelected || !filtered))) {
      if (!snapshot.windowPageCount || !previous?.result || selection.absentExclusions.size) cancel()
      if (missing.size || selection.absentExclusions.size) dispatch({ type: "membership", selection, absent: missing })
      return
    }

    const page = new Set(rows.map(row => getSelectionIdentity(row, crossInstance, view.instanceId)))
    if (previous && canReuse(previous, selection, snapshot.total, page, missing)) return

    cancel()
    const controller = new AbortController()
    const check = { selection, total: snapshot.total, missing, page, controller, result: null }
    lookup.current = check
    void checkMissing(missing, view, crossInstance, selection.isAllSelected, controller).then(absent => {
      if (lookup.current !== check) return
      if (!absent) {
        const expiresAt = Date.now() + RETRY_DELAY_MS
        lookup.current = { ...check, result: { expiresAt, refreshAfter: expiresAt } }
        return
      }
      const remaining = selection.isAllSelected ? missing : new Set([...missing].filter(key => !absent.has(key)))
      const refreshAfter = previous?.result ? Date.now() + CHANGE_COOLDOWN_MS : 0
      lookup.current = { ...check, missing: remaining, result: { refreshAfter, expiresAt: Date.now() + RECHECK_INTERVAL_MS } }
      dispatch({ type: "membership", selection, absent })
    })
  }, [selection, dispatch, view, crossInstance, cancel])

  const verifySingle = useCallback(async (controller: AbortController, target: Extract<ActionTarget, { kind: "selectAll" }>) => {
    const snapshot = latest.current
    if (!snapshot || !selection.isAllSelected || isUnavailable(snapshot)) return
    const { missing, complete } = missingKeys(snapshot, selection.excluded, crossInstance, view.instanceId)
    if (!snapshot.cacheMetadata?.isStale && (complete || (!missing.size && !isCrossSeedExpr(view.filters?.expr)))) {
      return target.count
    }

    if (!lookup.current?.result) cancel()
    const timeout = setTimeout(() => controller.abort(), BATCH_TIMEOUT_MS)
    try {
      const { total } = await api.getTorrentField(view.instanceId, "count", actionTargetRequest(target), controller.signal)
      const current = latest.current
      if (controller.signal.aborted || !current || isUnavailable(current) || current.total !== snapshot.total) return
      if (current !== snapshot && !sameKeys(missing, missingKeys(current, selection.excluded, crossInstance, view.instanceId).missing)) return
      if (!Number.isSafeInteger(total) || total < 1) return
      if (total !== target.count) {
        const listTotal = isCrossSeedExpr(view.filters?.expr) ? null : snapshot.total
        dispatch({ type: "verified", selection, result: { total: listTotal, count: total } })
      }
      return total
    } catch (error) {
      if (!controller.signal.aborted) console.warn("Could not verify torrent selection", error)
      return
    } finally {
      clearTimeout(timeout)
    }
  }, [selection, dispatch, view, crossInstance, cancel])

  const reset = useCallback(() => {
    latest.current = null
    cancel()
  }, [cancel])

  return { reconcileSelection, cancel: reset, verifySingle }
}

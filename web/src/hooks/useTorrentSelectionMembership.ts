/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import type { TorrentListView } from "@/hooks/useTorrentsListQuery"
import { api } from "@/lib/api"
import { EMPTY_SIDEBAR_FILTERS, hasSidebarFilters } from "@/lib/filter-views"
import { getSelectionIdentity, selectionHashesByInstance, type TorrentSelectionState } from "@/lib/torrent-selection"
import type { TorrentResponse } from "@/types"
import { useCallback, useRef } from "react"

const HASH_BATCH_SIZE = 64
const BATCH_TIMEOUT_MS = 10000
const RETRY_DELAY_MS = 30000
const RECHECK_INTERVAL_MS = 60000

function isIncomplete(snapshot: TorrentResponse) {
  return snapshot.partialResults || snapshot.cacheMetadata?.isStale || snapshot.instanceMeta?.connected === false || snapshot.exprError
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
      }, controller.signal).finally(() => clearTimeout(timeout))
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
  result: { status: "failed" | "verified"; expiresAt: number } | null
}

function canReuse(previous: MembershipCheck, selection: TorrentSelectionState, total: number, page: Set<string>, missing: Set<string>) {
  if (previous.selection.scope !== selection.scope || previous.selection.isAllSelected !== selection.isAllSelected) return false
  if (previous.total !== total || !sameKeys(previous.missing, missing)) return false
  if (!previous.result) return previous.selection === selection
  if (previous.result.expiresAt <= Date.now() || previous.selection.excluded !== selection.excluded) return false
  return previous.result.status === "failed" || sameKeys(previous.page, page)
}

export function useTorrentSelectionMembership(view: TorrentListView, crossInstance: boolean) {
  const { selection, dispatch } = useTorrentSelectionContext()
  const lookup = useRef<MembershipCheck | null>(null)

  const cancel = useCallback(() => {
    lookup.current?.controller.abort()
    lookup.current = null
  }, [])

  const reconcileSelection = useCallback((snapshot: TorrentResponse) => {
    const keys = selection.isAllSelected ? selection.excluded : selection.selected
    if (!keys.size || isIncomplete(snapshot)) {
      cancel()
      return
    }

    const rows = snapshot.crossInstanceTorrents ?? snapshot.cross_instance_torrents ?? snapshot.torrents ?? []
    const missing = new Set(keys)
    for (const row of rows) missing.delete(getSelectionIdentity(row, crossInstance, view.instanceId))

    const previous = lookup.current
    const filtered = view.search || view.filters?.hashes?.length || hasSidebarFilters(view.filters ?? {})
    const complete = !snapshot.windowPageCount && !snapshot.hasMore && rows.length === snapshot.total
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
    void checkMissing(missing, view, crossInstance, selection.isAllSelected, controller).catch(() => undefined).then(absent => {
      if (lookup.current !== check) return
      if (!absent) {
        lookup.current = { ...check, result: { status: "failed", expiresAt: Date.now() + RETRY_DELAY_MS } }
        return
      }
      const remaining = selection.isAllSelected ? missing : new Set([...missing].filter(key => !absent.has(key)))
      lookup.current = { ...check, missing: remaining, result: { status: "verified", expiresAt: Date.now() + RECHECK_INTERVAL_MS } }
      dispatch({ type: "membership", selection, absent })
    })
  }, [selection, dispatch, view, crossInstance, cancel])

  return { reconcileSelection, cancel }
}

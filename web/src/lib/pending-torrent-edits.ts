/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getTorrentTargetInstanceId, type TorrentActionTarget } from "@/lib/torrent-action-targets"
import type { Torrent } from "@/types"

export type RowEdit =
  | { kind: "patch"; patch: (row: Torrent) => Partial<Torrent> }
  | { kind: "remove" }
  | { kind: "busy" }

export interface PendingTorrentEdit {
  id: number
  keys: ReadonlySet<string>
  edit: RowEdit
  settled: boolean
}

export const UNSETTLED_EDIT_LIFETIME_MS = 60_000
export const SETTLED_PATCH_GRACE_MS = 3_000
export const SETTLED_REMOVE_GRACE_MS = 8_000

const NO_EDITS: readonly PendingTorrentEdit[] = []

let edits: readonly PendingTorrentEdit[] = NO_EDITS
let nextId = 1
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()

export const torrentEditKey = (instanceId: number, hash: string) => `${instanceId}:${hash.toLowerCase()}`

function publish(next: readonly PendingTorrentEdit[]) {
  edits = next.length === 0 ? NO_EDITS : next
  listeners.forEach(listener => listener())
}

function expireAfter(id: number, delayMs: number) {
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => dropTorrentEdit(id), delayMs))
}

export function subscribeToTorrentEdits(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getTorrentEdits(): readonly PendingTorrentEdit[] {
  return edits
}

export function beginTorrentEdit(targets: readonly TorrentActionTarget[], edit: RowEdit): number {
  const id = nextId++
  const keys = new Set(targets.map(target => torrentEditKey(target.instanceId, target.hash)))
  publish([...edits, { id, keys, edit, settled: false }])
  expireAfter(id, UNSETTLED_EDIT_LIFETIME_MS)
  return id
}

export function settleTorrentEdit(id: number, settledAs?: RowEdit): void {
  const current = edits.find(entry => entry.id === id)
  if (!current) return
  const edit = settledAs ?? current.edit
  if (edit.kind === "busy") {
    dropTorrentEdit(id)
    return
  }
  publish(edits.map(entry => entry.id === id ? { ...entry, edit, settled: true } : entry))
  expireAfter(id, edit.kind === "remove" ? SETTLED_REMOVE_GRACE_MS : SETTLED_PATCH_GRACE_MS)
}

export function dropTorrentEdit(id: number): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
  if (edits.some(entry => entry.id === id)) publish(edits.filter(entry => entry.id !== id))
}

export function resetTorrentEditsForTests(): void {
  timers.forEach(timer => clearTimeout(timer))
  timers.clear()
  edits = NO_EDITS
  nextId = 1
}

export interface AppliedTorrentEdits<T extends Torrent> {
  rows: T[]
  removed: number
}

export function applyTorrentEdits<T extends Torrent>(rows: T[], pending: readonly PendingTorrentEdit[], viewInstanceId: number): AppliedTorrentEdits<T> {
  if (pending.length === 0 || rows.length === 0) return { rows, removed: 0 }

  let changed = false
  let removed = 0
  const next: T[] = []
  for (const row of rows) {
    const key = torrentEditKey(getTorrentTargetInstanceId(row, viewInstanceId), row.hash)
    let current: T | null = row
    for (const entry of pending) {
      if (!entry.keys.has(key)) continue
      if (entry.edit.kind === "remove") {
        current = null
        break
      }
      if (entry.edit.kind === "patch") {
        const patch = entry.edit.patch(current)
        if (differs(current, patch)) current = { ...current, ...patch }
      }
    }
    if (current === null) {
      removed++
      changed = true
      continue
    }
    if (current !== row) changed = true
    next.push(current)
  }
  return changed ? { rows: next, removed } : { rows, removed: 0 }
}

function differs(row: Torrent, patch: Partial<Torrent>): boolean {
  return Object.entries(patch).some(([field, value]) => Reflect.get(row, field) !== value)
}

export function busyTorrentKeys(pending: readonly PendingTorrentEdit[]): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const entry of pending) {
    if (entry.settled) continue
    entry.keys.forEach(key => keys.add(key))
  }
  return keys
}

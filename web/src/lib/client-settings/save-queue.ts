/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import i18n from "i18next"
import { toast } from "sonner"

import { getApiBaseUrl } from "@/lib/base-url"
import { getStored, readRaw, removeStored, SERVER_COPY_PREFIX, setStored, writeLocal, writeLocalTogether } from "./local-store"

const FLUSH_DELAY_MS = 800

export function writeRaw(key: string, raw: string): void {
  if (readRaw(key) === raw) return
  if (writeLocal(key, raw)) enqueuePush(key, raw)
}

export function writeRawTogether(values: Readonly<Record<string, string>>): void {
  const changed = Object.entries(values).filter(([key, raw]) => readRaw(key) !== raw)
  if (changed.length === 0 || !writeLocalTogether(changed)) return
  for (const [key, raw] of changed) queue(key, raw)
  joinGroup(Object.keys(values).filter((key) => pending.has(key)))
  persistPending()
  scheduleFlush()
}

const pending = new Map<string, string>()
const queuedGeneration = new Map<string, number>()
const groupOf = new Map<string, Set<string>>()
let generation = 0

function joinGroup(keys: readonly string[]): void {
  if (keys.length < 2) return
  const members = new Set<string>()
  for (const key of keys) {
    members.add(key)
    for (const member of groupOf.get(key) ?? []) members.add(member)
  }
  for (const member of members) groupOf.set(member, members)
}

export function queue(key: string, raw: string): void {
  pending.set(key, raw)
  queuedGeneration.set(key, ++generation)
}

function unqueue(key: string): void {
  pending.delete(key)
  queuedGeneration.delete(key)
  groupOf.get(key)?.delete(key)
  groupOf.delete(key)
}

function pendingUnits(): [string, string][][] {
  const units: [string, string][][] = []
  const placed = new Set<string>()
  for (const key of pending.keys()) {
    if (placed.has(key)) continue
    const unit: [string, string][] = []
    for (const member of groupOf.get(key) ?? [key]) {
      const raw = pending.get(member)
      if (raw === undefined || placed.has(member)) continue
      placed.add(member)
      unit.push([member, raw])
    }
    units.push(unit)
  }
  return units
}

export function isPending(key: string): boolean {
  return pending.has(key)
}

let flushTimer: ReturnType<typeof setTimeout> | null = null
let syncReady = false
const syncReadyListeners = new Set<() => void>()

function setSyncReady(ready: boolean): void {
  if (syncReady === ready) return
  syncReady = ready
  for (const listener of syncReadyListeners) listener()
}

export function subscribeSyncReady(callback: () => void): () => void {
  syncReadyListeners.add(callback)
  return () => syncReadyListeners.delete(callback)
}

export function isSyncReady(): boolean {
  return syncReady
}

let snapshotFailed = false

export function markClientSettingsUnavailable(): void {
  if (snapshotFailed) return
  snapshotFailed = true
  for (const listener of syncReadyListeners) listener()
}

export function isSyncSettled(): boolean {
  return syncReady || snapshotFailed
}

const OUTBOX_KEY = "qui-client-settings-outbox"
const OUTBOX_GROUPS_KEY = "qui-client-settings-outbox-groups"

function persistPending(): void {
  try {
    if (pending.size === 0) removeStored(OUTBOX_KEY)
    else setStored(OUTBOX_KEY, JSON.stringify([...pending.keys()]))
    const groups = pendingUnits().filter((unit) => unit.length > 1).map((unit) => unit.map(([key]) => key))
    if (groups.length === 0) removeStored(OUTBOX_GROUPS_KEY)
    else setStored(OUTBOX_GROUPS_KEY, JSON.stringify(groups))
  } catch {
    return
  }
}

function loadPersistedPending(): void {
  try {
    const raw = getStored(OUTBOX_KEY)
    if (!raw) return
    for (const key of JSON.parse(raw) as string[]) {
      const value = readRaw(key)
      if (value !== null) queue(key, value)
    }
    const groups: unknown = JSON.parse(getStored(OUTBOX_GROUPS_KEY) ?? "[]")
    if (!Array.isArray(groups)) return
    for (const group of groups) {
      if (Array.isArray(group)) joinGroup(group.filter((key): key is string => typeof key === "string" && pending.has(key)))
    }
  } catch {
    return
  }
}

loadPersistedPending()

function enqueuePush(key: string, raw: string): void {
  queue(key, raw)
  persistPending()
  scheduleFlush()
}

export function dropPending(matches: (key: string) => boolean): void {
  let dropped = false
  for (const key of pending.keys()) {
    if (!matches(key)) continue
    unqueue(key)
    dropped = true
  }
  if (!dropped) return
  persistPending()
  if (pending.size === 0) pushSucceeded()
}

function scheduleFlush(): void {
  if (!syncReady || pending.size === 0) return
  if (flushTimer !== null) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushPending()
  }, FLUSH_DELAY_MS)
}

export function startSync(): void {
  setSyncReady(true)
  scheduleFlush()
}

let flushInFlight = false
let keepaliveInFlight = false
let flushRequestedInFlight = false
let putsInFlight = 0

const MAX_PUT_BODY_BYTES = 64 * 1024
const utf8 = new TextEncoder()

function splitIntoBodies(units: [string, string][][]): [string, string][][] {
  const chunks: [string, string][][] = []
  let chunk: [string, string][] = []
  let bytes = 2
  for (const unit of units) {
    let unitBytes = unit.length - 1
    for (const [key, raw] of unit) unitBytes += utf8.encode(`${JSON.stringify(key)}:${JSON.stringify(raw)}`).length
    if (chunk.length > 0 && bytes + 1 + unitBytes > MAX_PUT_BODY_BYTES) {
      chunks.push(chunk)
      chunk = []
      bytes = 2
    }
    bytes += (chunk.length > 0 ? 1 : 0) + unitBytes
    chunk.push(...unit)
  }
  if (chunk.length > 0) chunks.push(chunk)
  return chunks
}

async function putPending(keepalive: boolean): Promise<void> {
  if (keepalive) keepaliveInFlight = true
  putsInFlight++
  try {
    const sentGeneration = new Map(queuedGeneration)
    for (const chunk of splitIntoBodies(pendingUnits())) {
      const response = await fetch(`${getApiBaseUrl()}/client-settings`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify(Object.fromEntries(chunk)),
        keepalive,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      for (const [key, raw] of chunk) {
        const latest = readRaw(key)
        if (latest !== null && latest !== raw && readRaw(SERVER_COPY_PREFIX + key) === null) {
          queue(key, latest)
          flushRequestedInFlight = true
        } else if (pending.get(key) === raw && queuedGeneration.get(key) === sentGeneration.get(key)) {
          if (putsInFlight > 1) flushRequestedInFlight = true
          else unqueue(key)
        }
      }
      persistPending()
    }
  } finally {
    putsInFlight--
    if (keepalive) keepaliveInFlight = false
  }
}

function logPushError(error: unknown): void {
  console.error("Failed to push client settings:", error)
}

const RETRY_DELAYS_MS = [2_000, 10_000, 60_000]
const TOAST_AFTER_FAILURES = 2
const SYNC_FAILED_TOAST_ID = "client-settings-sync-failed"
let failedPushes = 0
let retriedByUser = false
let retryTimer: ReturnType<typeof setTimeout> | null = null

function clearRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer)
  retryTimer = null
}

function retryNow(): void {
  clearRetry()
  retriedByUser = true
  void flushPending()
}

function pushFailed(error: unknown): void {
  logPushError(error)
  failedPushes++
  if (failedPushes === TOAST_AFTER_FAILURES || (retriedByUser && failedPushes > TOAST_AFTER_FAILURES)) {
    toast.warning(i18n.t("clientSettings.syncFailed", { ns: "common" }), {
      id: SYNC_FAILED_TOAST_ID,
      duration: Infinity,
      action: { label: i18n.t("clientSettings.tryAgain", { ns: "common" }), onClick: retryNow },
    })
  }
  retriedByUser = false
  const delay = RETRY_DELAYS_MS[failedPushes - 1]
  clearRetry()
  if (delay !== undefined) {
    retryTimer = setTimeout(() => {
      retryTimer = null
      void flushPending()
    }, delay)
  }
}

function pushSucceeded(): void {
  retriedByUser = false
  if (failedPushes === 0) return
  failedPushes = 0
  clearRetry()
  toast.dismiss(SYNC_FAILED_TOAST_ID)
}

async function flushPending(atPageHide = false): Promise<void> {
  if (flushInFlight) {
    flushRequestedInFlight = true
    if (atPageHide && !keepaliveInFlight) void putPending(true).catch(logPushError).finally(flushIfRequested)
    return
  }
  if (!syncReady || pending.size === 0) return
  flushInFlight = true
  try {
    await putPending(atPageHide)
    pushSucceeded()
  } catch (error) {
    if (atPageHide) logPushError(error)
    else pushFailed(error)
  } finally {
    flushInFlight = false
    flushIfRequested()
  }
}

function flushIfRequested(): void {
  if (flushInFlight || !flushRequestedInFlight) return
  flushRequestedInFlight = false
  scheduleFlush()
}

function flushAtPageHide(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  void flushPending(true)
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAtPageHide()
  })
  window.addEventListener("pagehide", flushAtPageHide)
}

export function resetSaveQueueForTests(): void {
  pending.clear()
  queuedGeneration.clear()
  groupOf.clear()
  if (flushTimer !== null) clearTimeout(flushTimer)
  flushTimer = null
  flushInFlight = false
  keepaliveInFlight = false
  flushRequestedInFlight = false
  putsInFlight = 0
  failedPushes = 0
  retriedByUser = false
  clearRetry()
  snapshotFailed = false
  setSyncReady(false)
  loadPersistedPending()
}

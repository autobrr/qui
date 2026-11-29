/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getApiBaseUrl } from "@/lib/base-url"
import { getStored, readRaw, removeStored, SERVER_COPY_PREFIX, setStored, writeLocal } from "./local-store"

const FLUSH_DELAY_MS = 800

export function writeRaw(key: string, raw: string): void {
  if (readRaw(key) === raw) return
  if (writeLocal(key, raw)) enqueuePush(key, raw)
}

const pending = new Map<string, string>()
const queuedGeneration = new Map<string, number>()
let generation = 0

export function queue(key: string, raw: string): void {
  pending.set(key, raw)
  queuedGeneration.set(key, ++generation)
}

function unqueue(key: string): void {
  pending.delete(key)
  queuedGeneration.delete(key)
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

function persistPending(): void {
  try {
    if (pending.size === 0) removeStored(OUTBOX_KEY)
    else setStored(OUTBOX_KEY, JSON.stringify([...pending.keys()]))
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
  if (dropped) persistPending()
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

function splitIntoBodies(entries: [string, string][]): [string, string][][] {
  const chunks: [string, string][][] = []
  let chunk: [string, string][] = []
  let bytes = 2
  for (const entry of entries) {
    const entryBytes = utf8.encode(`${JSON.stringify(entry[0])}:${JSON.stringify(entry[1])}`).length
    if (chunk.length > 0 && bytes + 1 + entryBytes > MAX_PUT_BODY_BYTES) {
      chunks.push(chunk)
      chunk = []
      bytes = 2
    }
    bytes += (chunk.length > 0 ? 1 : 0) + entryBytes
    chunk.push(entry)
  }
  if (chunk.length > 0) chunks.push(chunk)
  return chunks
}

async function putPending(keepalive: boolean): Promise<void> {
  if (keepalive) keepaliveInFlight = true
  putsInFlight++
  try {
    const sentGeneration = new Map(queuedGeneration)
    for (const chunk of splitIntoBodies([...pending])) {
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
  } catch (error) {
    logPushError(error)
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
  if (flushTimer !== null) clearTimeout(flushTimer)
  flushTimer = null
  flushInFlight = false
  keepaliveInFlight = false
  flushRequestedInFlight = false
  putsInFlight = 0
  snapshotFailed = false
  setSyncReady(false)
  loadPersistedPending()
}

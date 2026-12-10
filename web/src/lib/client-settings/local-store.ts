/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const CHANGE_EVENT = "qui-client-setting-changed"

export const SERVER_COPY_PREFIX = "qui-client-settings-server-copy:"

export function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function getStored(key: string): string | null {
  return localStorage.getItem(key)
}

export function setStored(key: string, raw: string): void {
  localStorage.setItem(key, raw)
}

export function removeStored(key: string): void {
  localStorage.removeItem(key)
}

export function storedKeys(): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key !== null) keys.push(key)
    }
  } catch (error) {
    console.error("Failed to read the keys of localStorage:", error)
  }
  return keys
}

const writeListeners = new Set<(key: string) => void>()

export function onLocalWrite(listener: (key: string) => void): void {
  writeListeners.add(listener)
}

function storeLocal(key: string, raw: string, fromServer: boolean): void {
  if (fromServer) localStorage.setItem(SERVER_COPY_PREFIX + key, "1")
  else localStorage.removeItem(SERVER_COPY_PREFIX + key)
  localStorage.setItem(key, raw)
}

function notifyLocalWrites(keys: readonly string[]): void {
  if (keys.length === 0) return
  for (const key of keys) {
    for (const listener of writeListeners) listener(key)
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { keys } }))
}

export function writeLocal(key: string, raw: string, fromServer = false): boolean {
  try {
    storeLocal(key, raw, fromServer)
  } catch (error) {
    console.error("Failed to write client setting to localStorage:", error)
    return false
  }
  notifyLocalWrites([key])
  return true
}

export function writeLocalTogether(entries: readonly (readonly [string, string])[]): boolean {
  const before = entries.map(([key]) => [key, readRaw(key), readRaw(SERVER_COPY_PREFIX + key)] as const)
  try {
    for (const [key, raw] of entries) storeLocal(key, raw, false)
  } catch (error) {
    console.error("Failed to write client settings to localStorage:", error)
    for (const [key, raw, serverCopy] of before) {
      try {
        if (raw === null) localStorage.removeItem(key)
        else localStorage.setItem(key, raw)
        if (serverCopy !== null) localStorage.setItem(SERVER_COPY_PREFIX + key, serverCopy)
      } catch (restoreError) {
        console.error("Failed to restore a client setting in localStorage:", restoreError)
      }
    }
    return false
  }
  notifyLocalWrites(entries.map(([key]) => key))
  return true
}

export function writeServerCopies(settings: Readonly<Record<string, string>>, skip: (key: string) => boolean): string[] {
  const changed: string[] = []
  for (const [key, raw] of Object.entries(settings)) {
    if (skip(key) || readRaw(key) === raw) continue
    try {
      storeLocal(key, raw, true)
    } catch (error) {
      console.error("Failed to write client setting to localStorage:", error)
      continue
    }
    changed.push(key)
  }
  notifyLocalWrites(changed)
  return changed
}

export function subscribeToKeys(callback: () => void, matches: (key: string) => boolean): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key == null || matches(event.key)) callback()
  }
  const onChange = (event: Event) => {
    const keys = (event as CustomEvent<{ keys?: readonly string[] }>).detail?.keys
    if (keys?.some(matches)) callback()
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

export function subscribeClientSettingsPrefix(prefix: string, callback: () => void): () => void {
  return subscribeToKeys(callback, (key) => key.startsWith(prefix))
}

export function subscribeClientSettings(callback: () => void): () => void {
  window.addEventListener("storage", callback)
  window.addEventListener(CHANGE_EVENT, callback)
  return () => {
    window.removeEventListener("storage", callback)
    window.removeEventListener(CHANGE_EVENT, callback)
  }
}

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

export function writeLocal(key: string, raw: string, fromServer = false): boolean {
  try {
    if (fromServer) localStorage.setItem(SERVER_COPY_PREFIX + key, "1")
    else localStorage.removeItem(SERVER_COPY_PREFIX + key)
    localStorage.setItem(key, raw)
  } catch (error) {
    console.error("Failed to write client setting to localStorage:", error)
    return false
  }
  for (const listener of writeListeners) listener(key)
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { key } }))
  return true
}

export function subscribeToKeys(callback: () => void, matches: (key: string) => boolean): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key == null || matches(event.key)) callback()
  }
  const onChange = (event: Event) => {
    const key = (event as CustomEvent<{ key?: string }>).detail?.key
    if (key && matches(key)) callback()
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

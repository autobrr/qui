/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react"
import type { DisplayProfileColor } from "@/lib/display-profiles"
import { readRaw, removeStored, subscribeClientSettings, subscribeToKeys } from "./local-store"
import {
  createDisplayProfile,
  deleteDisplayProfile,
  findDisplayProfile,
  getDisplayProfiles,
  pickDisplayProfile,
  readLastInstance,
  renameDisplayProfile,
  resolveKey,
  resolveReadKey,
  setDisplayProfileColor,
  setDisplayProfileIcon,
  setDisplayProfileOwnSortAndFilters,
  setDisplayProfileSameColumns,
  subscribeDisplayProfiles,
  subscribeLastInstance,
  type DisplayProfileLook,
  type DisplayProfilesState
} from "./profile-mapping"
import { isSyncReady, isSyncSettled, subscribeSyncReady, writeRaw, writeRawTogether } from "./save-queue"

export function useClientSettingsLoaded(): boolean {
  return useSyncExternalStore(subscribeSyncReady, isSyncReady)
}

export function useClientSettingsSettled(): boolean {
  return useSyncExternalStore(subscribeSyncReady, isSyncSettled)
}

export function useLastColumnSetupInstance(): number | null {
  return useSyncExternalStore(subscribeLastInstance, readLastInstance)
}

export interface DisplayProfilesApi extends DisplayProfilesState {
  settled: boolean
  pick: (profileId: string) => void
  create: (name: string, look?: DisplayProfileLook) => string
  rename: (profileId: string, name: string) => void
  delete: (profileId: string) => () => string
  setIcon: (profileId: string, icon: string) => void
  setColor: (profileId: string, color: DisplayProfileColor | null) => void
  setSameColumns: (profileId: string, on: boolean, instanceId?: number | null) => void
  setOwnSortAndFilters: (profileId: string, on: boolean) => void
}

export function useDisplayProfiles(): DisplayProfilesApi {
  const state = useSyncExternalStore(subscribeDisplayProfiles, getDisplayProfiles)
  const settled = useClientSettingsSettled()
  return useMemo(() => ({
    ...state,
    settled,
    pick: pickDisplayProfile,
    create: createDisplayProfile,
    rename: renameDisplayProfile,
    delete: deleteDisplayProfile,
    setIcon: setDisplayProfileIcon,
    setColor: setDisplayProfileColor,
    setSameColumns: setDisplayProfileSameColumns,
    setOwnSortAndFilters: setDisplayProfileOwnSortAndFilters,
  }), [state, settled])
}

export function parseJsonBoolean(raw: string): boolean {
  const parsed = JSON.parse(raw)
  if (typeof parsed !== "boolean") throw new Error("not a boolean")
  return parsed
}

export function parseJsonNumber(raw: string): number {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== "number") throw new Error("not a number")
  return parsed
}

const defaultSerialize = (value: unknown): string => JSON.stringify(value)

export function useDropLegacyKey(baseKey: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    try {
      removeStored(baseKey)
    } catch (error) {
      console.error("Failed to clear legacy state key:", baseKey, error)
    }
  }, [baseKey, enabled])
}

interface ClientSettingOptions<T> {
  defaultValue: T
  parse: (raw: string) => T
  serialize?: (value: T) => string
}

function decode<T>(raw: string | null, { defaultValue, parse }: ClientSettingOptions<T>): T {
  if (raw == null || raw === "") return defaultValue
  try {
    return parse(raw)
  } catch {
    return defaultValue
  }
}

export function readClientSetting<T>(key: string, options: ClientSettingOptions<T>): T {
  return decode(readRaw(resolveReadKey(key)), options)
}

export function writeClientSetting<T>(key: string, value: T, serialize: (value: T) => string = defaultSerialize): void {
  writeRaw(resolveKey(key), serialize(value))
}

export function writeClientSettingsTogether(values: Readonly<Record<string, string>>): void {
  writeRawTogether(Object.fromEntries(Object.entries(values).map(([key, raw]) => [resolveKey(key), raw])))
}

export function useDisplayProfileSetting<T>(profileId: string, key: string, { defaultValue, parse }: ClientSettingOptions<T>): T {
  const raw = useSyncExternalStore(subscribeClientSettings, () => {
    const profile = findDisplayProfile(profileId)
    return profile ? readRaw(resolveReadKey(key, profile)) : null
  })
  return useMemo(() => decode(raw, { defaultValue, parse }), [raw, parse, defaultValue])
}

export function useClientSetting<T>(
  key: string,
  { defaultValue, parse, serialize = defaultSerialize }: ClientSettingOptions<T>
): [T, (value: T | ((prev: T) => T)) => void] {
  const subscribe = useCallback(
    (callback: () => void) => {
      const unsubscribeKey = subscribeToKeys(callback, (changed) => changed === resolveKey(key) || changed === resolveReadKey(key))
      const unsubscribeProfiles = subscribeDisplayProfiles(callback)
      return () => {
        unsubscribeKey()
        unsubscribeProfiles()
      }
    },
    [key]
  )

  const raw = useSyncExternalStore(subscribe, () => readRaw(resolveReadKey(key)))

  const value = useMemo(() => decode(raw, { defaultValue, parse }), [raw, parse, defaultValue])

  const valueRef = useRef(value)
  valueRef.current = value

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(valueRef.current) : next
      writeClientSetting(key, resolved, serialize)
    },
    [key, serialize]
  )

  return [value, set]
}

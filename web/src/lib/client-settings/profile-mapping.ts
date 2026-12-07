/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  DEFAULT_DISPLAY_PROFILE_ENTRY,
  DEFAULT_DISPLAY_PROFILE_ID,
  DISPLAY_PROFILE_NAME_MAX_LENGTH,
  newDisplayProfileEntry,
  parseDisplayProfileEntry,
  validateDisplayProfileName,
  type DisplayProfile,
  type DisplayProfileColor,
  type DisplayProfileEntry
} from "@/lib/display-profiles"
import { getStored, onLocalWrite, readRaw, removeStored, SERVER_COPY_PREFIX, storedKeys, subscribeToKeys, writeLocal } from "./local-store"
import { writeRaw } from "./save-queue"

export const TORRENT_VIEW_MODE_KEYS = {
  legacy: "qui-torrent-view-mode",
  mobile: "qui-torrent-mobile-view-mode",
  desktop: "qui-torrent-desktop-view-mode",
} as const

export const FILTER_SIDEBAR_COLLAPSED_KEY = "qui-filter-sidebar-collapsed"
export const FILTER_SIDEBAR_RAIL_KEY = "qui-filter-sidebar-rail"
export const FILTER_SIDEBAR_WIDTH_KEY = "qui-filter-sidebar-width"

const COLUMN_SETUP_PREFIXES = ["qui-column-visibility:", "qui-column-order:", "qui-column-sizing:", "qui-stretch-name-column:"]
const SHARED_COLUMN_SETUP = "every-instance"

export type SettingGroup = "display" | "sortAndFilters" | "shared"

const SETTING_GROUPS: Record<Exclude<SettingGroup, "shared">, { keys: readonly string[]; prefixes: readonly string[] }> = {
  display: {
    keys: [
      TORRENT_VIEW_MODE_KEYS.mobile,
      TORRENT_VIEW_MODE_KEYS.desktop,
      "qui-sidebar-icon-only",
      "qui-sidebar-hidden",
      FILTER_SIDEBAR_COLLAPSED_KEY,
      FILTER_SIDEBAR_RAIL_KEY,
      FILTER_SIDEBAR_WIDTH_KEY,
      "qui-accordion",
      "qui-accordion-views-seeded",
      "qui-dashboard-layout",
      "qui-dashboard-open-instances",
    ],
    prefixes: [...COLUMN_SETUP_PREFIXES, "qui-collapsed-categories-", "qui-show-empty-"],
  },
  sortAndFilters: {
    keys: ["qui-unified-instance-filter", "qui-group-copies", "torrent-details-last-tab"],
    prefixes: [
      "qui-column-sorting:",
      "qui:torrent-mobile-sort:",
      "qui-column-filters-",
      "qui-filters-",
      "qui-selected-instance-",
    ],
  },
}

function instanceColumnSetupPrefix(key: string): string | undefined {
  const prefix = COLUMN_SETUP_PREFIXES.find((candidate) => key.startsWith(candidate))
  if (prefix === undefined || key.length === prefix.length || key.slice(prefix.length) === SHARED_COLUMN_SETUP) return undefined
  return prefix
}

const settingGroups = new Map<string, SettingGroup>()

export function settingGroup(key: string): SettingGroup {
  let group = settingGroups.get(key)
  if (group === undefined) {
    group = (Object.keys(SETTING_GROUPS) as Exclude<SettingGroup, "shared">[]).find((candidate) => {
      const { keys, prefixes } = SETTING_GROUPS[candidate]
      return keys.includes(key) || prefixes.some((prefix) => key.startsWith(prefix))
    }) ?? "shared"
    settingGroups.set(key, group)
  }
  return group
}

const PROFILE_VALUE_PREFIX = "qui-display-profile:"
const PROFILE_ENTRY_PREFIX = "qui-display-profile-entry:"
const PROFILE_TOMBSTONE_PREFIX = "qui-display-profile-deleted:"
const ACTIVE_PROFILE_KEY = "qui-display-profile-active"
const LAST_INSTANCE_KEY = "qui-display-profile-last-instance"

function isProfileStateKey(key: string): boolean {
  return key === ACTIVE_PROFILE_KEY || key.startsWith(PROFILE_ENTRY_PREFIX) || key.startsWith(PROFILE_TOMBSTONE_PREFIX)
}

function profileValueKey(profileId: string, key: string): string {
  return `${PROFILE_VALUE_PREFIX}${profileId}:${key}`
}

function profileEntryKey(profileId: string): string {
  return PROFILE_ENTRY_PREFIX + profileId
}

function profileTombstoneKey(profileId: string): string {
  return PROFILE_TOMBSTONE_PREFIX + profileId
}

function profileStorageKey(profile: DisplayProfile, key: string): string {
  return profile.isDefault ? key : profileValueKey(profile.id, key)
}

function instanceColumnSetupOwner(storageKey: string): { profileId: string; prefix: string } | null {
  let profileId = DEFAULT_DISPLAY_PROFILE_ID
  let key = storageKey
  if (storageKey.startsWith(PROFILE_VALUE_PREFIX)) {
    const rest = storageKey.slice(PROFILE_VALUE_PREFIX.length)
    const separator = rest.indexOf(":")
    if (separator <= 0) return null
    profileId = rest.slice(0, separator)
    key = rest.slice(separator + 1)
  }
  const prefix = instanceColumnSetupPrefix(key)
  return prefix === undefined ? null : { profileId, prefix }
}


export interface DisplayProfilesState {
  profiles: readonly DisplayProfile[]
  active: DisplayProfile
}

let profilesState: DisplayProfilesState | null = null
let lastActiveProfile: DisplayProfile | null = null
const displayProfileListeners = new Set<() => void>()

function invalidateDisplayProfiles(): void {
  profilesState = null
}

function displayProfilesChanged(): void {
  invalidateDisplayProfiles()
  for (const listener of displayProfileListeners) listener()
}

function changesDisplayProfiles(key: string): boolean {
  if (isProfileStateKey(key)) return true
  const owner = instanceColumnSetupOwner(key)
  if (owner === null || profilesState === null) return false
  const profile = findDisplayProfile(owner.profileId, profilesState)
  return profile !== undefined && profile.sameColumns === null && profile.usesSameColumns
}

function loadDisplayProfiles(): DisplayProfilesState {
  let defaultEntry = DEFAULT_DISPLAY_PROFILE_ENTRY
  const others: (DisplayProfileEntry & { id: string })[] = []
  const withColumnSetup = new Set<string>()
  const deleted = new Set<string>()
  for (const key of storedKeys()) {
    if (key.startsWith(PROFILE_TOMBSTONE_PREFIX)) {
      deleted.add(key.slice(PROFILE_TOMBSTONE_PREFIX.length))
      continue
    }
    if (!key.startsWith(PROFILE_ENTRY_PREFIX)) {
      const owner = instanceColumnSetupOwner(key)
      if (owner !== null) withColumnSetup.add(owner.profileId)
      continue
    }
    const id = key.slice(PROFILE_ENTRY_PREFIX.length)
    const entry = parseDisplayProfileEntry(readRaw(key) ?? "")
    if (id === DEFAULT_DISPLAY_PROFILE_ID) defaultEntry = entry ?? DEFAULT_DISPLAY_PROFILE_ENTRY
    else if (entry) others.push({ ...entry, id })
  }
  const listed = others
    .filter((entry) => !deleted.has(entry.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id))
  const toProfile = (entry: DisplayProfileEntry, id: string, isDefault: boolean): DisplayProfile => ({
    ...entry,
    id,
    isDefault,
    usesSameColumns: entry.sameColumns ?? !withColumnSetup.has(id),
  })
  const profiles = [
    toProfile({ ...defaultEntry, ownSortAndFilters: false }, DEFAULT_DISPLAY_PROFILE_ID, true),
    ...listed.map((entry) => toProfile(entry, entry.id, false)),
  ]
  const activeId = readRaw(ACTIVE_PROFILE_KEY)
  return { profiles, active: profiles.find((profile) => profile.id === activeId) ?? profiles[0] }
}

export function getDisplayProfiles(): DisplayProfilesState {
  if (profilesState === null) {
    profilesState = loadDisplayProfiles()
    lastActiveProfile = profilesState.active
  }
  return profilesState
}

export function findDisplayProfile(profileId: string, { profiles } = getDisplayProfiles()): DisplayProfile | undefined {
  return profiles.find((profile) => profile.id === profileId)
}

function keepsOwnCopy(profile: DisplayProfile, key: string): boolean {
  const group = settingGroup(key)
  return group === "display" || (group === "sortAndFilters" && profile.ownSortAndFilters)
}

export function resolveKey(key: string, profile: DisplayProfile = getDisplayProfiles().active): string {
  if (!keepsOwnCopy(profile, key)) return key
  const prefix = profile.usesSameColumns ? instanceColumnSetupPrefix(key) : undefined
  return profileStorageKey(profile, prefix === undefined ? key : prefix + SHARED_COLUMN_SETUP)
}

export function resolveReadKey(key: string, profile: DisplayProfile = getDisplayProfiles().active): string {
  const storageKey = resolveKey(key, profile)
  const prefix = instanceColumnSetupPrefix(key)
  if (prefix === undefined || readRaw(storageKey) !== null) return storageKey
  return profileStorageKey(profile, prefix + SHARED_COLUMN_SETUP)
}

export function pickDisplayProfile(profileId: string): void {
  writeLocal(ACTIVE_PROFILE_KEY, profileId)
}

function randomProfileId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export type DisplayProfileLook = Partial<Pick<DisplayProfileEntry, "icon" | "color">>

export function createDisplayProfile(name: string, look: DisplayProfileLook = {}): string {
  const { profiles, active } = getDisplayProfiles()
  const error = validateDisplayProfileName(name, profiles)
  if (error) throw new Error(`invalid Display profile name: ${error}`)

  const sourcePrefix = active.isDefault ? "" : profileValueKey(active.id, "")
  const copies: [string, string][] = []
  for (const storageKey of storedKeys()) {
    if (!storageKey.startsWith(sourcePrefix)) continue
    const key = storageKey.slice(sourcePrefix.length)
    const raw = readRaw(storageKey)
    if (raw !== null && keepsOwnCopy(active, key)) copies.push([key, raw])
  }

  const id = randomProfileId()
  for (const [key, raw] of copies) writeRaw(profileValueKey(id, key), raw)
  writeRaw(profileEntryKey(id), JSON.stringify({
    ...newDisplayProfileEntry(name.trim()),
    ...look,
    sameColumns: active.sameColumns,
    ownSortAndFilters: active.ownSortAndFilters,
  }))
  pickDisplayProfile(id)
  return id
}

export function renameDisplayProfile(profileId: string, name: string): void {
  const { profiles } = getDisplayProfiles()
  const profile = findDisplayProfile(profileId)
  if (!profile) throw new Error(`unknown Display profile: ${profileId}`)
  const error = validateDisplayProfileName(name, profiles, profileId)
  if (error) throw new Error(`invalid Display profile name: ${error}`)
  updateDisplayProfileEntry(profile, { name: name.trim() })
}

export function deleteDisplayProfile(profileId: string): () => string {
  if (profileId === DEFAULT_DISPLAY_PROFILE_ID) throw new Error("the Default Display profile cannot be deleted")
  const wasActive = readRaw(ACTIVE_PROFILE_KEY) === profileId
  const entry = readRaw(profileEntryKey(profileId)) ?? ""
  const valuePrefix = profileValueKey(profileId, "")
  const values: [string, string][] = []
  for (const key of storedKeys()) {
    const raw = key.startsWith(valuePrefix) ? readRaw(key) : null
    if (raw) values.push([key.slice(valuePrefix.length), raw])
  }
  writeRaw(profileTombstoneKey(profileId), "1")
  writeRaw(profileEntryKey(profileId), "")
  for (const key of storedKeys()) if (key.startsWith(valuePrefix)) writeRaw(key, "")
  if (wasActive) pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)
  return () => restoreDisplayProfile(entry, values, wasActive)
}

function restoreDisplayProfile(entry: string, values: readonly [string, string][], pick: boolean): string {
  const id = randomProfileId()
  const named = withFreeName(entry)
  for (const [key, raw] of values) writeRaw(profileValueKey(id, key), raw)
  writeRaw(profileEntryKey(id), named)
  if (pick) pickDisplayProfile(id)
  return id
}

function withFreeName(raw: string): string {
  const entry = parseDisplayProfileEntry(raw)
  if (!entry) return raw
  const { profiles } = getDisplayProfiles()
  const base = entry.name.trim()
  let name = base
  for (let n = 2; validateDisplayProfileName(name, profiles) === "duplicate"; n++) {
    const suffix = ` ${n}`
    name = [...base].slice(0, DISPLAY_PROFILE_NAME_MAX_LENGTH - suffix.length).join("").trimEnd() + suffix
  }
  if (name === base) return raw
  const stored: object = JSON.parse(raw)
  return JSON.stringify({ ...stored, name })
}

function updateDisplayProfileEntry(profile: DisplayProfile, change: Partial<DisplayProfileEntry>): void {
  const key = profileEntryKey(profile.id)
  const raw = readRaw(key) ?? ""
  const stored: object = parseDisplayProfileEntry(raw) ? JSON.parse(raw) : DEFAULT_DISPLAY_PROFILE_ENTRY
  writeRaw(key, JSON.stringify({ ...stored, ...change }))
}

export function setDisplayProfileIcon(profileId: string, icon: string): void {
  const profile = findDisplayProfile(profileId)
  if (profile) updateDisplayProfileEntry(profile, { icon })
}

export function setDisplayProfileColor(profileId: string, color: DisplayProfileColor | null): void {
  const profile = findDisplayProfile(profileId)
  if (profile) updateDisplayProfileEntry(profile, { color })
}

export function readLastInstance(): number | null {
  const raw = readRaw(LAST_INSTANCE_KEY)
  const id = raw ? Number(raw) : Number.NaN
  return Number.isInteger(id) ? id : null
}

export function recordColumnSetupInstance(instanceId: number): void {
  if (readLastInstance() !== instanceId) writeLocal(LAST_INSTANCE_KEY, String(instanceId))
}

export function subscribeLastInstance(callback: () => void): () => void {
  return subscribeToKeys(callback, (key) => key === LAST_INSTANCE_KEY)
}

export function setDisplayProfileSameColumns(profileId: string, on: boolean, instanceId: number | null = readLastInstance()): void {
  const profile = findDisplayProfile(profileId)
  if (!profile) return
  if (on && !profile.usesSameColumns && instanceId !== null) {
    for (const prefix of COLUMN_SETUP_PREFIXES) {
      const own = readRaw(profileStorageKey(profile, prefix + instanceId))
      if (own !== null) writeRaw(profileStorageKey(profile, prefix + SHARED_COLUMN_SETUP), own)
    }
  }
  if (!on && profile.usesSameColumns) {
    for (const storageKey of storedKeys()) {
      const owner = instanceColumnSetupOwner(storageKey)
      if (owner?.profileId === profile.id) writeRaw(storageKey, readRaw(profileStorageKey(profile, owner.prefix + SHARED_COLUMN_SETUP)) ?? "")
    }
  }
  updateDisplayProfileEntry(profile, { sameColumns: on })
}

function storedSortAndFilters(prefix: string): [string, string][] {
  const values: [string, string][] = []
  for (const storageKey of storedKeys()) {
    if (!storageKey.startsWith(prefix)) continue
    const key = storageKey.slice(prefix.length)
    const raw = readRaw(storageKey)
    if (raw !== null && settingGroup(key) === "sortAndFilters") values.push([key, raw])
  }
  return values
}

export function setDisplayProfileOwnSortAndFilters(profileId: string, on: boolean): void {
  const profile = findDisplayProfile(profileId)
  if (!profile || profile.isDefault) throw new Error(`Display profile ${profileId} cannot keep its own sort and filters`)
  if (profile.ownSortAndFilters === on) return

  if (on) {
    for (const [key, raw] of storedSortAndFilters("")) writeRaw(profileValueKey(profileId, key), raw)
    updateDisplayProfileEntry(profile, { ownSortAndFilters: true })
  } else {
    updateDisplayProfileEntry(profile, { ownSortAndFilters: false })
    for (const [key] of storedSortAndFilters(profileValueKey(profileId, ""))) writeRaw(profileValueKey(profileId, key), "")
  }
}

export function subscribeDisplayProfiles(callback: () => void): () => void {
  displayProfileListeners.add(callback)
  return () => displayProfileListeners.delete(callback)
}

const activeProfileDeletedListeners = new Set<(profile: DisplayProfile) => void>()

export function onActiveDisplayProfileDeleted(listener: (profile: DisplayProfile) => void): () => void {
  activeProfileDeletedListeners.add(listener)
  return () => activeProfileDeletedListeners.delete(listener)
}

export function deletedProfileIds(settings: Record<string, string>): string[] {
  const ids = new Set<string>()
  for (const [key, raw] of Object.entries(settings)) {
    if (key.startsWith(PROFILE_TOMBSTONE_PREFIX)) ids.add(key.slice(PROFILE_TOMBSTONE_PREFIX.length))
    else if (raw === "" && key.startsWith(PROFILE_ENTRY_PREFIX)) ids.add(key.slice(PROFILE_ENTRY_PREFIX.length))
  }
  ids.delete(DEFAULT_DISPLAY_PROFILE_ID)
  return [...ids]
}

export function isKeyOfProfile(key: string, profileId: string): boolean {
  return key === profileEntryKey(profileId) || key.startsWith(profileValueKey(profileId, ""))
}

function isProfileDeleted(profileId: string): boolean {
  return readRaw(profileTombstoneKey(profileId)) !== null || readRaw(profileEntryKey(profileId)) === ""
}

export function isValueOfDeletedProfile(key: string): boolean {
  if (!key.startsWith(PROFILE_VALUE_PREFIX)) return false
  return isProfileDeleted(key.slice(PROFILE_VALUE_PREFIX.length).split(":", 1)[0])
}

export function notifyActiveProfileDeleted(profile: DisplayProfile): void {
  for (const listener of activeProfileDeletedListeners) listener(profile)
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key != null && !changesDisplayProfiles(event.key)) return
    const before = lastActiveProfile
    displayProfilesChanged()
    if (event.key === null || !before || before.isDefault || readRaw(SERVER_COPY_PREFIX + event.key) === null) return
    if (getDisplayProfiles().active.id !== before.id && isProfileDeleted(before.id)) notifyActiveProfileDeleted(before)
  })
}

onLocalWrite((key) => {
  if (changesDisplayProfiles(key)) displayProfilesChanged()
})

export function migrateLegacyLocalValue(legacyKey: string, key: string, isValid: (raw: string) => boolean): void {
  try {
    const legacy = getStored(legacyKey)
    if (legacy && readRaw(resolveReadKey(key)) == null && isValid(legacy)) {
      const target = resolveKey(key)
      writeRaw(target, legacy)
      if (readRaw(target) !== legacy) return
    }
    removeStored(legacyKey)
  } catch (error) {
    console.error("Failed to migrate legacy state key:", legacyKey, error)
  }
}

export function resetDisplayProfilesForTests(): void {
  invalidateDisplayProfiles()
  lastActiveProfile = null
}

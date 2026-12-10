/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DEFAULT_DISPLAY_PROFILE_ID } from "@/lib/display-profiles"
import { readRaw, storedKeys, writeLocal } from "./local-store"
import {
  deletedProfileIds,
  FILTER_SIDEBAR_COLLAPSED_KEY,
  FILTER_SIDEBAR_RAIL_KEY,
  FILTER_SIDEBAR_WIDTH_KEY,
  getDisplayProfiles,
  isKeyOfProfile,
  isValueOfDeletedProfile,
  notifyActiveProfileDeleted,
  pickDisplayProfile,
  resetDisplayProfilesForTests,
  TORRENT_VIEW_MODE_KEYS
} from "./profile-mapping"
import { dropPending, isPending, queue, resetSaveQueueForTests, startSync, writeRaw } from "./save-queue"

const LEGACY_TORRENT_VIEW_MODES = {
  normal: { mobile: "normal", desktop: "normal" },
  dense: { mobile: "compact", desktop: "dense" },
  compact: { mobile: "compact", desktop: "dense" },
  "ultra-compact": { mobile: "ultra-compact", desktop: "dense" },
} as const

const SYNCED_KEYS = new Set<string>([
  "qui-delete-files-default",
  "qui-delete-files-lock",
  "qui-delete-later-terms",
  "qui-speed-units",
  "qui-incognito-mode",
  "qui-datetime-preferences",
  "qui-titlebar-speeds-enabled",
  "qui.language",
  "qui-sidebar-icon-only",
  "qui-sidebar-hidden",
  FILTER_SIDEBAR_COLLAPSED_KEY,
  FILTER_SIDEBAR_RAIL_KEY,
  FILTER_SIDEBAR_WIDTH_KEY,
  "qui-accordion",
  "qui-accordion-views-seeded",
  TORRENT_VIEW_MODE_KEYS.legacy,
  TORRENT_VIEW_MODE_KEYS.mobile,
  TORRENT_VIEW_MODE_KEYS.desktop,
  "qui-unified-instance-filter",
  "torrent-details-last-tab",
  "qui-log-levels",
  "qui-theme-visibility",
  "qui-group-copies",
  "qui-statistics-series-colors",
  "qui-statistics-period",
  "qui-dashboard-chart-view",
  "qui-dashboard-layout",
  "qui-dashboard-open-instances",
  "qui-support-shortcut-hidden",
  "qui-support-reminder-off",
  "qui-support-reminder-due",
  "qui-problem-reports-seen-at",
  "qui-problem-report-sent",
  "qui-search-type",
  "qui-mobile-pinned-actions",
])
const SYNCED_PREFIXES = [
  "qui-cross-seed-blocklist-",
  "qui-column-visibility:",
  "qui-column-order:",
  "qui-column-sorting:",
  "qui-column-sizing:",
  "qui-stretch-name-column:",
  "qui-column-filters-",
  "qui-collapsed-categories-",
  "qui-filters-",
  "qui:torrent-mobile-sort:",
  "qui-show-empty-",
  "qui-selected-instance-",
  "qui-feature-notice-seen:",
  "qui-display-profile:",
  "qui-display-profile-entry:",
  "qui-display-profile-deleted:",
  "qui-shortcut:",
]

function isSyncedKey(key: string): boolean {
  return SYNCED_KEYS.has(key) || SYNCED_PREFIXES.some((prefix) => key.startsWith(prefix))
}

export function applyServerSettings(settings: Record<string, string>): string[] {
  const { active } = getDisplayProfiles()
  const deletedIds = deletedProfileIds(settings)
  for (const id of deletedIds) dropPending((key) => isKeyOfProfile(key, id))

  const changed: string[] = []
  for (const [key, raw] of Object.entries(settings)) {
    if (isPending(key)) continue
    if (readRaw(key) === raw) continue
    if (writeLocal(key, raw, true)) changed.push(key)
  }

  if (!active.isDefault && deletedIds.includes(active.id)) {
    pickDisplayProfile(DEFAULT_DISPLAY_PROFILE_ID)
    notifyActiveProfileDeleted(active)
  }
  return changed
}

export function seedAndMarkReady(serverSettings: Record<string, string>): void {
  const legacyMode = readRaw(TORRENT_VIEW_MODE_KEYS.legacy)
  const migratedModes = legacyMode
    ? LEGACY_TORRENT_VIEW_MODES[legacyMode as keyof typeof LEGACY_TORRENT_VIEW_MODES]
    : undefined
  if (migratedModes) {
    if (readRaw(TORRENT_VIEW_MODE_KEYS.mobile) === null) {
      writeRaw(TORRENT_VIEW_MODE_KEYS.mobile, migratedModes.mobile)
    }
    if (readRaw(TORRENT_VIEW_MODE_KEYS.desktop) === null) {
      writeRaw(TORRENT_VIEW_MODE_KEYS.desktop, migratedModes.desktop)
    }
  }

  for (const key of storedKeys()) {
    if (!isSyncedKey(key) || key in serverSettings || isPending(key) || isValueOfDeletedProfile(key)) continue
    const raw = readRaw(key)
    if (raw !== null) queue(key, raw)
  }
  startSync()
}

export function _resetClientSettingsForTests(): void {
  resetSaveQueueForTests()
  resetDisplayProfilesForTests()
}

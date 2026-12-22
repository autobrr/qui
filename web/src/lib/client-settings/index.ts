/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export { readRaw, subscribeClientSettings, subscribeClientSettingsPrefix } from "./local-store"
export {
  createDisplayProfile,
  deleteDisplayProfile,
  FILTER_SIDEBAR_COLLAPSED_KEY,
  FILTER_SIDEBAR_RAIL_KEY,
  FILTER_SIDEBAR_WIDTH_KEY,
  getDisplayProfiles,
  migrateLegacyLocalValue,
  onActiveDisplayProfileDeleted,
  pickDisplayProfile,
  recordColumnSetupInstance,
  renameDisplayProfile,
  setDisplayProfileColor,
  setDisplayProfileIcon,
  setDisplayProfileOwnSortAndFilters,
  setDisplayProfileSameColumns,
  settingGroup,
  TORRENT_VIEW_MODE_KEYS,
  type DisplayProfileLook,
  type DisplayProfilesState,
  type SettingGroup,
} from "./profile-mapping"
export {
  parseJsonBoolean,
  parseJsonNumber,
  readClientSetting,
  useClientSetting,
  useClientSettingsLoaded,
  useClientSettingsSettled,
  useDisplayProfiles,
  useDisplayProfileSetting,
  useDropLegacyKey,
  useLastColumnSetupInstance,
  writeClientSetting,
  writeClientSettingsTogether,
  type DisplayProfilesApi,
} from "./react-bindings"
export { isSyncReady as isClientSettingsLoaded, isSyncSettled as isClientSettingsSettled, markClientSettingsUnavailable, subscribeSyncReady as subscribeClientSettingsLoaded, writeRaw } from "./save-queue"
export { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "./server-snapshot"

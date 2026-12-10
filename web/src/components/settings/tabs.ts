/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: settings

export const SETTINGS_NAV_GROUPS = [
  {
    labelKey: "nav.general",
    tabs: [
      { tab: "application", labelKey: "tabs.application", hintKey: "nav.hints.application" },
      { tab: "datetime", labelKey: "tabs.dateTime", hintKey: "nav.hints.dateTime" },
      { tab: "display-profiles", labelKey: "tabs.displayProfiles", hintKey: "nav.hints.displayProfiles" },
      { tab: "keyboard-shortcuts", labelKey: "tabs.keyboardShortcuts", hintKey: "nav.hints.keyboardShortcuts" },
      { tab: "statistics", labelKey: "tabs.statistics", hintKey: "nav.hints.statistics" },
      { tab: "trackers", labelKey: "tabs.trackers", hintKey: "nav.hints.trackers" },
      { tab: "themes", labelKey: "tabs.premiumThemes", hintKey: "nav.hints.premiumThemes" },
    ],
  },
  {
    labelKey: "nav.connections",
    tabs: [
      { tab: "instances", labelKey: "tabs.instances", hintKey: "nav.hints.instances" },
      { tab: "indexers", labelKey: "tabs.indexers", hintKey: "nav.hints.indexers" },
      { tab: "search-cache", labelKey: "tabs.searchCache", hintKey: "nav.hints.searchCache" },
      { tab: "integrations", labelKey: "tabs.integrations", hintKey: "nav.hints.integrations" },
      { tab: "notifications", labelKey: "tabs.notifications", hintKey: "nav.hints.notifications" },
      { tab: "external-programs", labelKey: "tabs.externalPrograms", hintKey: "nav.hints.externalPrograms" },
      { tab: "shares", labelKey: "tabs.shares", hintKey: "nav.hints.shares" },
      { tab: "transfers", labelKey: "tabs.transfers", hintKey: "nav.hints.transfers" },
    ],
  },
  {
    labelKey: "nav.access",
    tabs: [
      { tab: "client-api", labelKey: "tabs.clientProxy", hintKey: "nav.hints.clientProxy" },
      { tab: "api", labelKey: "tabs.apiKeys", hintKey: "nav.hints.apiKeys" },
      { tab: "mcp", labelKey: "tabs.mcp", hintKey: "nav.hints.mcp" },
      { tab: "security", labelKey: "tabs.security", hintKey: "nav.hints.security" },
    ],
  },
  { tabs: [{ tab: "logs", labelKey: "tabs.logs", hintKey: "nav.hints.logs" }] },
] as const

export type SettingsTab = (typeof SETTINGS_NAV_GROUPS)[number]["tabs"][number]["tab"]

export const SETTINGS_TABS = SETTINGS_NAV_GROUPS.flatMap(group => group.tabs.map(entry => entry.tab)) as [SettingsTab, ...SettingsTab[]]

export const DEFAULT_SETTINGS_TAB: SettingsTab = "application"

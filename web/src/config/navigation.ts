/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

export interface NavItemData {
  readonly id: string
  readonly titleKey: string
  readonly labelKey: string
  readonly href: string
  readonly params?: Readonly<Record<string, string>>
  readonly search?: Readonly<Record<string, unknown>>
  readonly isActive?: (pathname: string, search: Record<string, unknown> | undefined) => boolean
}

export const NAV_ITEM_DEFINITIONS = [
  {
    id: "dashboard",
    titleKey: "nav.dashboard",
    labelKey: "shortcuts.commands.openDashboard",
    href: "/dashboard",
  },
  {
    id: "statistics",
    titleKey: "nav.statistics",
    labelKey: "shortcuts.commands.openStatistics",
    href: "/statistics",
  },
  {
    id: "search",
    titleKey: "nav.search",
    labelKey: "shortcuts.commands.openSearch",
    href: "/search",
  },
  {
    id: "cross-seed",
    titleKey: "nav.crossSeed",
    labelKey: "shortcuts.commands.openCrossSeed",
    href: "/cross-seed",
    params: {},
  },
  {
    id: "automations",
    titleKey: "nav.automations",
    labelKey: "shortcuts.commands.openAutomations",
    href: "/automations",
  },
  {
    id: "transfers",
    titleKey: "nav.transfers",
    labelKey: "shortcuts.commands.openTransfers",
    href: "/transfers",
  },
  {
    id: "backups",
    titleKey: "nav.backups",
    labelKey: "shortcuts.commands.openBackups",
    href: "/backups",
  },
  {
    id: "rss",
    titleKey: "nav.rss",
    labelKey: "shortcuts.commands.openRss",
    href: "/rss",
  },
  {
    id: "settings",
    titleKey: "nav.settings",
    labelKey: "shortcuts.commands.openSettings",
    href: "/settings",
    isActive: (pathname: string, search: Record<string, unknown> | undefined) => pathname === "/settings" && search?.tab !== "logs",
  },
  {
    id: "logs",
    titleKey: "nav.logs",
    labelKey: "shortcuts.commands.openLogs",
    href: "/settings",
    search: { tab: "logs" },
    isActive: (pathname: string, search: Record<string, unknown> | undefined) => pathname === "/settings" && search?.tab === "logs",
  },
] as const satisfies readonly NavItemData[]

export type NavItemId = (typeof NAV_ITEM_DEFINITIONS)[number]["id"]

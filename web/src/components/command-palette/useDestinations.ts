/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AUTOMATIONS_NAV_GROUPS, DEFAULT_AUTOMATIONS_TAB } from "@/components/automations/tabs"
import { CROSS_SEED_NAV_GROUPS, DEFAULT_CROSS_SEED_TAB } from "@/components/cross-seed/tabs"
import { NAV_ITEMS } from "@/components/layout/navigation"
import { openProblemReport } from "@/components/problem-reports/open"
import { DEFAULT_SETTINGS_TAB, SETTINGS_NAV_GROUPS } from "@/components/settings/tabs"
import { DEFAULT_TRANSFERS_TAB, TRANSFERS_NAV_GROUPS } from "@/components/transfers/tabs"
import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { useEffectiveShortcuts } from "@/hooks/useEffectiveShortcuts"
import { useInstances } from "@/hooks/useInstances"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { isDemo } from "@/lib/demo"
import { useIncognitoMode } from "@/lib/incognito"
import { isMac } from "@/lib/keyboard"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { navigateWithSearch } from "@/lib/router-search"
import { commandKeyHint } from "@/lib/shortcuts/label"
import { openRecentToasts } from "@/lib/toast-center"
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router"
import { ArrowRightLeft, EyeOff, GitBranch, HardDrive, History, MessageSquareWarning, Plus, Rss, Settings, Zap } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { PaletteEntry, PaletteGroup } from "./palette"
import { useThemeEntry } from "./useThemeEntry"

export function useDestinations(close: () => void): PaletteGroup[] {
  const { t } = useTranslation(["common", "settings", "crossseed", "rss", "dashboard", "search", "automations", "instances", "torrents", "transfers"])
  const navigate = useNavigate()
  const router = useRouter()
  const location = useLocation()
  const { instances } = useInstances()
  const { state: layoutRoute } = useLayoutRoute()
  const [incognito, setIncognito] = useIncognitoMode()
  const themeEntry = useThemeEntry(close)
  const problemReportsAvailable = useProblemReportsAvailable()
  const shortcuts = useEffectiveShortcuts()

  const pathname = location.pathname
  const routeSearch = location.search as Record<string, unknown>
  const tab = typeof routeSearch.tab === "string" ? routeSearch.tab : undefined
  const go = (action: () => void) => () => {
    close()
    action()
  }

  const listInstanceId = layoutRoute.showInstanceControls && layoutRoute.instanceId !== null && layoutRoute.instanceId > 0 ? layoutRoute.instanceId : null
  const addTorrent = (instanceId: number) => go(() => instanceId === listInstanceId
    ? navigateWithSearch({ navigate, search: { ...routeSearch, modal: "add-torrent" } })
    : navigate({ to: "/instances/$instanceId", params: { instanceId: String(instanceId) }, search: { modal: "add-torrent" } }))

  const activeInstances = (instances ?? []).filter(instance => instance.isActive)
  const instanceEntries: PaletteEntry[] = activeInstances.map((instance, index) => {
    const path = `/instances/${instance.id}`
    const params = { instanceId: String(instance.id) }
    const open = go(() => navigate({ to: "/instances/$instanceId", params }))
    const preload = () => {
      router.preloadRoute({ to: "/instances/$instanceId", params }).catch(() => undefined)
    }
    return {
      id: `instance.${instance.id}`,
      label: instance.name,
      icon: { instanceId: instance.id, problem: !instance.connected },
      note: instance.connected ? t("common:header.connected") : t("common:header.disconnected"),
      current: pathname === path || pathname.startsWith(`${path}/`),
      shortcut: index < 9 ? String(index + 1) : undefined,
      sections: [{
        id: `instance.${instance.id}.actions`,
        entries: [
          { id: `instance.${instance.id}.open`, label: t("torrents:page.routeTitle"), icon: HardDrive, trail: instance.name, ownListOnly: true, run: open, preload },
          {
            id: `instance.${instance.id}.add`,
            label: t("common:header.addTorrent"),
            icon: Plus,
            trail: instance.name,
            ownListOnly: instance.id === listInstanceId,
            run: addTorrent(instance.id),
          },
        ],
      }],
      run: open,
      preload,
    }
  })
  if (activeInstances.length > 1) {
    instanceEntries.unshift({
      id: "instance.unified",
      label: t("common:unifiedScope.unified"),
      icon: { instanceId: ALL_INSTANCES_ID },
      current: pathname === "/instances" || pathname === "/instances/",
      shortcut: "0",
      run: go(() => navigate({ to: "/instances" })),
      preload: () => {
        router.preloadRoute({ to: "/instances" }).catch(() => undefined)
      },
    })
  }

  const settingsSections: PaletteGroup[] = SETTINGS_NAV_GROUPS.map((group, index) => {
    const groupLabel = "labelKey" in group ? t(`settings:${group.labelKey}`) : undefined
    return {
      id: `settings.group.${index}`,
      label: groupLabel,
      entries: group.tabs.map(entry => ({
        id: `settings.${entry.tab}`,
        label: t(`settings:${entry.labelKey}`),
        icon: Settings,
        trail: [t("common:nav.settings"), groupLabel].filter(Boolean).join(" › "),
        current: pathname === "/settings" && (tab ?? DEFAULT_SETTINGS_TAB) === entry.tab,
        ownListOnly: entry.tab === "logs",
        run: go(() => navigate({ to: "/settings", search: { tab: entry.tab } })),
      })),
    }
  })

  const crossSeedSections: PaletteGroup[] = CROSS_SEED_NAV_GROUPS.map((group, index) => {
    const groupLabel = "labelKey" in group ? t(`crossseed:${group.labelKey}`) : undefined
    return {
      id: `cross-seed.group.${index}`,
      label: groupLabel,
      entries: group.tabs.map(section => ({
        id: `cross-seed.${section}`,
        label: t(`crossseed:tabs.${section}`),
        icon: GitBranch,
        trail: [t("common:nav.crossSeed"), groupLabel].filter(Boolean).join(" › "),
        current: pathname === "/cross-seed" && (tab ?? DEFAULT_CROSS_SEED_TAB) === section,
        run: go(() => navigate({ to: "/cross-seed", search: { tab: section } })),
      })),
    }
  })

  const automationsSections: PaletteGroup[] = AUTOMATIONS_NAV_GROUPS.map((group, index) => ({
    id: `automations.group.${index}`,
    entries: group.tabs.map(entry => ({
      id: `automations.${entry.tab}`,
      label: t(`automations:${entry.labelKey}`),
      icon: Zap,
      trail: t("common:nav.automations"),
      current: pathname === "/automations" && (tab ?? DEFAULT_AUTOMATIONS_TAB) === entry.tab,
      run: go(() => navigate({ to: "/automations", search: { tab: entry.tab } })),
    })),
  }))

  const transfersSections: PaletteGroup[] = TRANSFERS_NAV_GROUPS.map((group, index) => ({
    id: `transfers.group.${index}`,
    entries: group.tabs.map(entry => ({
      id: `transfers.${entry.tab}`,
      label: t(`transfers:${entry.labelKey}`),
      icon: ArrowRightLeft,
      trail: t("common:nav.transfers"),
      current: pathname === "/transfers" && (tab ?? DEFAULT_TRANSFERS_TAB) === entry.tab,
      ownListOnly: entry.tab === DEFAULT_TRANSFERS_TAB,
      run: go(() => navigate({ to: "/transfers", search: { tab: entry.tab } })),
    })),
  }))

  const rssSections: PaletteGroup[] = [{
    id: "rss.group",
    entries: (["feeds", "rules"] as const).map(section => ({
      id: `rss.${section}`,
      label: t(`rss:tabs.${section}`),
      icon: Rss,
      trail: t("common:nav.rss"),
      current: pathname === "/rss" && (tab ?? "feeds") === section,
      run: go(() => navigate({ to: "/rss", search: { tab: section } })),
    })),
  }]

  const pageNotes: Record<string, string> = {
    dashboard: t("dashboard:description"),
    statistics: t("common:commandPalette.statisticsNote"),
    search: t("common:pages.search.description"),
    "cross-seed": t("common:pages.crossSeed.description"),
    automations: t("common:pages.automations.description"),
    transfers: t("common:pages.transfers.description"),
    backups: t("common:pages.backups.description"),
    rss: t("common:pages.rss.description"),
    settings: t("common:pages.settings.description"),
    logs: t("settings:logs.description"),
  }
  const pageSections: Record<string, PaletteGroup[]> = {
    "cross-seed": crossSeedSections,
    automations: automationsSections,
    transfers: transfersSections,
    rss: rssSections,
    settings: settingsSections,
  }
  const pageEntries: PaletteEntry[] = isDemo ? [] : NAV_ITEMS.map(item => ({
    id: `page.${item.id}`,
    label: t(`common:${item.titleKey}`),
    icon: item.icon,
    note: pageNotes[item.id],
    current: item.isActive ? item.isActive(pathname, routeSearch) : pathname === item.href,
    keyHint: commandKeyHint(shortcuts, `nav.${item.id}`, isMac ? "mac" : "other", t),
    sections: pageSections[item.id],
    run: go(() => navigateWithSearch({ navigate, to: item.href, search: item.search ?? {} })),
    preload: () => {
      router.preloadRoute({ to: item.href, search: item.search ?? {} }).catch(() => undefined)
    },
  }))

  const actionEntries: PaletteEntry[] = []
  const listInstance = activeInstances.find(instance => instance.id === listInstanceId)
  if (listInstance) {
    actionEntries.push({
      id: "action.add-torrent",
      label: t("common:header.addTorrent"),
      icon: Plus,
      note: listInstance.name,
      run: addTorrent(listInstance.id),
    })
  }
  actionEntries.push(
    {
      id: "action.incognito",
      label: incognito ? t("common:incognito.turnOff") : t("common:incognito.turnOn"),
      icon: EyeOff,
      run: go(() => setIncognito(!incognito)),
    },
    themeEntry,
    {
      id: "action.recent-messages",
      label: t("common:toasts.recent.title"),
      icon: History,
      run: go(() => openRecentToasts()),
    }
  )
  if (problemReportsAvailable) {
    actionEntries.push({
      id: "action.report-problem",
      label: t("common:problemReports.reportProblem"),
      icon: MessageSquareWarning,
      run: go(() => openProblemReport()),
    })
  }

  return [
    { id: "instances", label: t("common:sidebar.instances"), entries: instanceEntries },
    { id: "pages", label: t("common:commandPalette.groups.pages"), entries: pageEntries },
    { id: "actions", label: t("common:commandPalette.groups.actions"), entries: actionEntries },
  ].filter(group => group.entries.length > 0)
}

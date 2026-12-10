/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: torrents

import type { FilterSidebarSectionKey } from "@/lib/filter-sidebar"
import { TRACKER_HEALTH_DISPLAY } from "@/lib/torrent-table/row-display"
import type { TorrentFilters } from "@/types"
import type { TFunction } from "i18next"
import type { ReactNode } from "react"
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Clock,
  Download,
  Folder,
  GitBranch,
  Globe,
  ListFilter,
  MoveRight,
  PlayCircle,
  RotateCw,
  StopCircle,
  Tag,
  Unlink,
  Upload,
  XCircle,
  type LucideIcon
} from "lucide-react"

export type TriState = "include" | "exclude" | "neutral"

export interface RenderSidebarOptions {
  embedded?: boolean
  headerActions?: ReactNode
  forcedSection?: FilterSidebarSectionKey
}

export type FilterSidebarFlyoutState =
  | { kind: "closed" }
  | { kind: "section"; section: FilterSidebarSectionKey; instanceId: number }
  | { kind: "hidden"; instanceId: number }

export interface FilterSectionMeta {
  key: FilterSidebarSectionKey
  labelKey: string
  icon: LucideIcon
  count: (filters: TorrentFilters) => number
  visible?: (filters: TorrentFilters) => boolean
}

export interface StatusShortcutMeta {
  value: string
  labelKey: string
  icon: LucideIcon
  alertToneClass?: string
  railPriority?: number
  requiresTrackerHealth?: boolean
}

export const FILTER_SECTIONS: readonly FilterSectionMeta[] = [
  {
    key: "views",
    labelKey: "filterSidebar.views.title",
    icon: Bookmark,
    count: () => 0,
  },
  {
    key: "status",
    labelKey: "filterSidebar.status",
    icon: ListFilter,
    count: (filters) => filters.status.length + filters.excludeStatus.length,
  },
  {
    key: "categories",
    labelKey: "filterSidebar.categories",
    icon: Folder,
    count: (filters) => filters.categories.length + filters.excludeCategories.length,
  },
  {
    key: "tags",
    labelKey: "filterSidebar.tags",
    icon: Tag,
    count: (filters) => filters.tags.length + filters.excludeTags.length,
  },
  {
    key: "trackers",
    labelKey: "filterSidebar.trackers",
    icon: Globe,
    count: (filters) => filters.trackers.length + filters.excludeTrackers.length,
  },
  {
    key: "custom",
    labelKey: "filterSidebar.customFilter",
    icon: GitBranch,
    count: (filters) => (filters.expr ? 1 : 0),
    visible: (filters) => Boolean(filters.expr),
  },
]

export const SCHEDULED_DELETE_STATUS = "scheduled_delete"

export const STATUS_SHORTCUTS: readonly StatusShortcutMeta[] = [
  { value: "downloading", labelKey: "filterSidebar.states.downloading", icon: Download, railPriority: 1 },
  { value: "uploading", labelKey: "filterSidebar.states.uploading", icon: Upload, railPriority: 2 },
  { value: "completed", labelKey: "filterSidebar.states.completed", icon: CheckCircle2 },
  { value: "stopped", labelKey: "filterSidebar.states.stopped", icon: StopCircle },
  { value: "active", labelKey: "filterSidebar.states.active", icon: PlayCircle, railPriority: 6 },
  { value: "inactive", labelKey: "filterSidebar.states.inactive", icon: StopCircle },
  { value: "running", labelKey: "filterSidebar.states.running", icon: PlayCircle },
  { value: "stalled", labelKey: "filterSidebar.states.stalled", icon: AlertCircle, railPriority: 3 },
  { value: "stalled_uploading", labelKey: "filterSidebar.states.stalledUp", icon: AlertCircle },
  { value: "stalled_downloading", labelKey: "filterSidebar.states.stalledDown", icon: AlertCircle },
  { value: "errored", labelKey: "filterSidebar.states.errored", icon: XCircle, alertToneClass: "text-destructive", railPriority: 4 },
  { value: "checking", labelKey: "filterSidebar.states.checking", icon: RotateCw },
  { value: "moving", labelKey: "filterSidebar.states.moving", icon: MoveRight },
  {
    value: "unregistered",
    labelKey: "filterSidebar.states.unregistered",
    icon: Unlink,
    alertToneClass: TRACKER_HEALTH_DISPLAY.unregistered.iconClass,
    railPriority: 5,
    requiresTrackerHealth: true,
  },
  {
    value: "tracker_down",
    labelKey: "filterSidebar.states.trackerDown",
    icon: TRACKER_HEALTH_DISPLAY.tracker_down.icon,
    alertToneClass: TRACKER_HEALTH_DISPLAY.tracker_down.iconClass,
    requiresTrackerHealth: true,
  },
  {
    value: "tracker_error",
    labelKey: "filterSidebar.states.trackerError",
    icon: TRACKER_HEALTH_DISPLAY.tracker_error.icon,
    alertToneClass: TRACKER_HEALTH_DISPLAY.tracker_error.iconClass,
    requiresTrackerHealth: true,
  },
  { value: SCHEDULED_DELETE_STATUS, labelKey: "filterSidebar.states.scheduledDelete", icon: Clock, railPriority: 7 },
  { value: "cross-seeds", labelKey: "filterSidebar.states.crossSeeds", icon: GitBranch },
]

export function getTriState(included: readonly string[], excluded: readonly string[], value: string): TriState {
  if (included.includes(value)) return "include"
  if (excluded.includes(value)) return "exclude"
  return "neutral"
}

export function toggleTriState(
  included: readonly string[],
  excluded: readonly string[],
  value: string,
  exclude: boolean
): { included: string[]; excluded: string[] } {
  const current = getTriState(included, excluded, value)
  const target: TriState = exclude
    ? (current === "exclude" ? "neutral" : "exclude")
    : (current === "neutral" ? "include" : "neutral")
  const nextIncluded = included.filter((item) => item !== value)
  const nextExcluded = excluded.filter((item) => item !== value)
  if (target === "include") nextIncluded.push(value)
  else if (target === "exclude") nextExcluded.push(value)
  return { included: nextIncluded, excluded: nextExcluded }
}

export function formatCompactCount(count: number): string {
  if (count >= 10_000) return `${Math.round(count / 1000)}k`
  if (count >= 1_000) return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`
  return String(count)
}

export function stateRowClassName(state: TriState): string {
  switch (state) {
    case "include":
      return "bg-primary/15 text-primary font-medium hover:bg-primary/20"
    case "exclude":
      return "bg-destructive/15 text-destructive font-medium hover:bg-destructive/20"
    case "neutral":
      return "text-foreground/85 hover:bg-muted/80"
    default:
      return state satisfies never
  }
}

export function compactRowAriaLabel(
  t: TFunction<"torrents">,
  name: string,
  state: TriState,
  total: number
): string {
  switch (state) {
    case "exclude":
      return t("filterSidebar.adaptive.rowExcluded", { name, total })
    case "include":
      return t("filterSidebar.adaptive.rowIncluded", { name, total })
    case "neutral":
      return t("filterSidebar.adaptive.rowNeutral", { name, total })
    default:
      return state satisfies never
  }
}

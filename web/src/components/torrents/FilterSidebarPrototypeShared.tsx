/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Category, TorrentFilters } from "@/types"
import {
  Activity,
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Download,
  Folder,
  GitBranch,
  MoveRight,
  PlayCircle,
  RadioTower,
  RotateCw,
  ServerCrash,
  StopCircle,
  Tag,
  Unlink,
  Upload,
  WifiOff,
  XCircle,
  type LucideIcon
} from "lucide-react"
import { useEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react"

export type SectionKey = "views" | "custom" | "status" | "categories" | "tags" | "trackers"
export type TriState = "include" | "exclude" | "neutral"

export interface SectionMeta {
  key: SectionKey
  labelKey: string
  icon: LucideIcon
  count: (filters: TorrentFilters) => number
  visible?: (filters: TorrentFilters) => boolean
}

export const SECTIONS: SectionMeta[] = [
  { key: "views", labelKey: "filterSidebar.views.title", icon: Bookmark, count: () => 0 },
  {
    key: "custom",
    labelKey: "filterSidebar.customFilter",
    icon: GitBranch,
    count: f => (f.expr ? 1 : 0),
    visible: f => Boolean(f.expr),
  },
  { key: "status", labelKey: "filterSidebar.status", icon: Activity, count: f => f.status.length + f.excludeStatus.length },
  { key: "categories", labelKey: "filterSidebar.categories", icon: Folder, count: f => f.categories.length + f.excludeCategories.length },
  { key: "tags", labelKey: "filterSidebar.tags", icon: Tag, count: f => f.tags.length + f.excludeTags.length },
  { key: "trackers", labelKey: "filterSidebar.trackers", icon: RadioTower, count: f => f.trackers.length + f.excludeTrackers.length },
]

export interface StatusMeta {
  value: string
  labelKey: string
  shortLabel: string
  chipLabel: string
  icon: LucideIcon
  toneClass?: string
  railPriority?: number
  requiresTrackerHealth?: boolean
}

export const STATUS_ITEMS: StatusMeta[] = [
  { value: "downloading", labelKey: "filterSidebar.states.downloading", shortLabel: "Downloading", chipLabel: "Down", icon: Download, railPriority: 1 },
  { value: "uploading", labelKey: "filterSidebar.states.uploading", shortLabel: "Seeding", chipLabel: "Seed", icon: Upload, railPriority: 2 },
  { value: "completed", labelKey: "filterSidebar.states.completed", shortLabel: "Completed", chipLabel: "Done", icon: CheckCircle2 },
  { value: "stopped", labelKey: "filterSidebar.states.stopped", shortLabel: "Stopped", chipLabel: "Stop", icon: StopCircle },
  { value: "active", labelKey: "filterSidebar.states.active", shortLabel: "Active", chipLabel: "Active", icon: PlayCircle },
  { value: "inactive", labelKey: "filterSidebar.states.inactive", shortLabel: "Inactive", chipLabel: "Idle", icon: StopCircle },
  { value: "running", labelKey: "filterSidebar.states.running", shortLabel: "Running", chipLabel: "Run", icon: PlayCircle },
  { value: "stalled", labelKey: "filterSidebar.states.stalled", shortLabel: "Stalled", chipLabel: "Stall", icon: AlertCircle, toneClass: "text-amber-500", railPriority: 3 },
  { value: "stalled_uploading", labelKey: "filterSidebar.states.stalledUp", shortLabel: "Stalled ↑", chipLabel: "Stl ↑", icon: AlertCircle, toneClass: "text-amber-500" },
  { value: "stalled_downloading", labelKey: "filterSidebar.states.stalledDown", shortLabel: "Stalled ↓", chipLabel: "Stl ↓", icon: AlertCircle, toneClass: "text-amber-500" },
  { value: "errored", labelKey: "filterSidebar.states.errored", shortLabel: "Error", chipLabel: "Error", icon: XCircle, toneClass: "text-destructive", railPriority: 4 },
  { value: "checking", labelKey: "filterSidebar.states.checking", shortLabel: "Checking", chipLabel: "Check", icon: RotateCw },
  { value: "moving", labelKey: "filterSidebar.states.moving", shortLabel: "Moving", chipLabel: "Move", icon: MoveRight },
  { value: "unregistered", labelKey: "filterSidebar.states.unregistered", shortLabel: "Unreg.", chipLabel: "Unreg", icon: Unlink, toneClass: "text-rose-500", railPriority: 5, requiresTrackerHealth: true },
  { value: "tracker_down", labelKey: "filterSidebar.states.trackerDown", shortLabel: "Tracker ↓", chipLabel: "Trk ↓", icon: WifiOff, toneClass: "text-amber-500", requiresTrackerHealth: true },
  { value: "tracker_error", labelKey: "filterSidebar.states.trackerError", shortLabel: "Tracker !", chipLabel: "Trk !", icon: ServerCrash, toneClass: "text-purple-500", requiresTrackerHealth: true },
]

export const UNCAPPED = "xl:max-w-none!"

export interface RenderSidebarOptions {
  className?: string
  headerActions?: ReactNode
  forcedSection?: SectionKey
}

export interface HybridSidebarProps {
  instanceId: number
  collapsed: boolean
  defaultWidth: number
  filters: TorrentFilters
  onFilterChange: (filters: TorrentFilters) => void
  torrentCounts?: Record<string, number>
  categorySizes?: Record<string, number>
  tagSizes?: Record<string, number>
  categories?: Record<string, Category>
  tags?: string[]
  useSubcategories?: boolean
  supportsTrackerHealth?: boolean
  isStaleData?: boolean
  renderSidebar: (options?: RenderSidebarOptions) => ReactNode
}

export function stateButtonClass(state: TriState): string {
  if (state === "include") return "bg-primary/15 text-primary ring-1 ring-inset ring-primary/35 hover:bg-primary/20"
  if (state === "exclude") return "bg-destructive/15 text-destructive ring-1 ring-inset ring-destructive/35 hover:bg-destructive/20"
  return "text-foreground/85 hover:bg-muted/80"
}

export function formatCompactCount(count: number): string {
  if (count >= 10000) return `${Math.round(count / 1000)}k`
  if (count >= 1000) {
    const k = Math.round(count / 100) / 10
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`
  }
  return String(count)
}

export function getTriState(included: string[], excluded: string[], value: string): TriState {
  if (excluded.includes(value)) return "exclude"
  if (included.includes(value)) return "include"
  return "neutral"
}

export function toggleTriState(
  included: string[],
  excluded: string[],
  value: string,
  excludeMode: boolean
): { included: string[]; excluded: string[] } {
  const current = getTriState(included, excluded, value)
  if (excludeMode) {
    if (current === "exclude") {
      return { included, excluded: excluded.filter(v => v !== value) }
    }
    return { included: included.filter(v => v !== value), excluded: [...excluded, value] }
  }
  if (current === "include") {
    return { included: included.filter(v => v !== value), excluded }
  }
  if (current === "exclude") {
    return { included, excluded: excluded.filter(v => v !== value) }
  }
  return { included: [...included, value], excluded }
}

export function readStorage(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

export function writeStorage(storage: Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, value)
  } catch {
    return
  }
}

let currentModeLabel = "full"
const modeListeners = new Set<(label: string) => void>()

export function publishModeLabel(label: string): void {
  if (currentModeLabel === label) return
  currentModeLabel = label
  modeListeners.forEach(listener => listener(label))
}

export function usePrototypeModeLabel(): string {
  const [label, setLabel] = useState(currentModeLabel)
  useEffect(() => {
    modeListeners.add(setLabel)
    return () => {
      modeListeners.delete(setLabel)
    }
  }, [])
  return label
}

let hiddenFlyoutOpen = false
const hiddenFlyoutListeners = new Set<() => void>()

export function publishHiddenFlyoutOpen(open: boolean): void {
  if (hiddenFlyoutOpen === open) return
  hiddenFlyoutOpen = open
  hiddenFlyoutListeners.forEach(listener => listener())
}

function subscribeHiddenFlyout(listener: () => void): () => void {
  hiddenFlyoutListeners.add(listener)
  return () => hiddenFlyoutListeners.delete(listener)
}

export function useHiddenFilterFlyoutOpen(): boolean {
  return useSyncExternalStore(subscribeHiddenFlyout, () => hiddenFlyoutOpen, () => false)
}

export function FilterHeaderButton({
  label,
  tooltipSide = "bottom",
  onClick,
  children,
}: {
  label: string
  tooltipSide?: "right" | "bottom"
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild onFocus={(event) => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault() }}>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          onClick={onClick}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} className="text-xs">{label}</TooltipContent>
    </Tooltip>
  )
}

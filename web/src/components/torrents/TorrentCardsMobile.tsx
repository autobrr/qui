/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DisplayProfileMenuItem, DisplayProfileSheet } from "@/components/display-profiles/DisplayProfileSheet"
import { PhoneDockRow } from "@/components/layout/PhoneDock"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Progress } from "@/components/ui/progress"
import { ScrollToTopButton } from "@/components/ui/scroll-to-top-button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useMobileScroll, useRegisterMobileScrollContainer } from "@/contexts/MobileScrollContext"
import { useActiveTaskCount } from "@/hooks/useActiveTaskCount"
import { useSwipeActions } from "@/hooks/useSwipeActions"
import { useCopyGroupRows, type CopyGroupRow } from "@/hooks/useCopyGroupRows"
import { useTorrentListController } from "@/hooks/useTorrentListController"
import { useTorrentListNarrowing, type Narrowing } from "@/hooks/useTorrentListNarrowing"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { instanceTrackersQueryOptions } from "@/hooks/useInstanceTrackers"
import { prefetchTorrentDetails } from "@/hooks/useTorrentDetailTab"
import { useQueryClient } from "@tanstack/react-query"
import type { BulkActionId } from "@/lib/bulk-actions"
import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { buildTrackerCustomizationLookup, extractTrackerHost, getTrackerCustomizationsCacheKey, resolveShownTracker, type TrackerCustomizationLookup } from "@/lib/tracker-customizations"
import { resolveTrackerHealthSupport } from "@/lib/tracker-health-support"
import { resolveTrackerIconSrc } from "@/lib/tracker-icons"
import { buildActionTarget, EMPTY_ACTION_TARGET, getSelectionIdentity as selectionIdentity, hasSelection, rememberTickedTorrents, selectAllButtonEvent, selectionReducer, type ActionTargetScope } from "@/lib/torrent-selection"
import { getTotalSize } from "@/lib/torrent-utils"
import { useTorrentEntryCommands } from "./useTorrentEntryCommands"
import { isAllInstancesScope } from "@/lib/instances"
import { loadAheadRowCount } from "@/lib/load-more-window"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { navigateWithSearch } from "@/lib/router-search"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  FileEdit,
  Filter,
  Hand,
  Folder,
  ListTodo,
  MoreVertical,
  Pause,
  Play,
  Plus,
  Search,
  Tag,
  Trash2,
  X
} from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { AddTorrentDialog } from "./AddTorrentDialog"
import { MobileTorrentActionsSheet } from "./mobile-actions/MobileTorrentActionsSheet"
import { useBulkActions } from "./bulk-actions/bulk-actions-context"
import { CopyGroupingNote } from "./CopyGroupingNote"
import { TorrentListEmptyState } from "./TorrentListEmptyState"
import { TorrentCardsSkeleton } from "./TorrentCardsSkeleton"
import { BusyMark } from "./table/BusyMark"
import { SEEN_SETTING, seenKey } from "@/components/feature-notice/due-notice"
import { isStreamStatusDegraded, useStreamStatus } from "@/hooks/torrent-table/useStreamStatus"
import { useBusyTorrentKeys } from "@/hooks/usePendingTorrentEdits"
import { torrentEditKey } from "@/lib/pending-torrent-edits"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import { useTorrentSelectionContext, type ListFacts } from "@/contexts/TorrentSelectionContext"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { usePersistedGroupCopies } from "@/hooks/usePersistedGroupCopies"
import { usePersistedCompactViewState, type ViewMode } from "@/hooks/usePersistedCompactViewState"
import { useSubcategoriesEnabled } from "@/hooks/usePreferenceValues"
import { withSortedField } from "@/lib/copy-groups"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { useNow } from "@/hooks/useNow"
import { type IncognitoView, useIncognito, useIncognitoMode } from "@/lib/incognito"
import { formatSpeedWithUnit, useSpeedUnits, type SpeedUnit } from "@/lib/speedUnits"
import { unitLabel } from "@/lib/unit-format"
import { getCopyGroupAccentClass, getStatusBadgeProps } from "@/lib/torrent-table/row-display"
import { themeArea } from "@/lib/theme-areas"
import { cn, formatBytes, getRatioColor } from "@/lib/utils"
import type { Category, Torrent, TorrentCounts, TorrentFilters } from "@/types"
import { CopyGroupMenuItems } from "./table/CopyGroupMenuItems"
import { CopyGroupPill } from "./table/CopyGroupPill"
import { LoadingTorrents } from "./table/LoadingTorrents"
import { ScheduledDeleteMark } from "./ScheduledDeleteMark"
import { DEFAULT_MOBILE_SORT_STATE, MOBILE_SORT_STORAGE_KEY, mobileListSort, parseMobileSortState, type MobileSortState } from "./torrent-list-warm"
import { getDefaultSortOrder, TORRENT_SORT_OPTIONS, type TorrentSortOptionValue } from "./torrentSortOptions"

interface TorrentCardsMobileProps {
  instanceId: number
  instanceIds?: number[]
  filters: TorrentFilters
  selectedTorrent?: Torrent | null
  onTorrentSelect?: (torrent: Torrent | null) => void
  addTorrentModalOpen?: boolean
  onAddTorrentModalChange?: (open: boolean) => void
  onFilteredDataUpdate?: (torrents: Torrent[], total: number, counts?: TorrentCounts, categories?: Record<string, Category>, tags?: string[], useSubcategories?: boolean, supportsTrackerHealth?: boolean) => void
  onFilterChange?: (filters: TorrentFilters) => void
  canCrossSeedSearch?: boolean
  onCrossSeedSearch?: (torrent: Torrent) => void
  isCrossSeedSearching?: boolean
  onManualCrossSeed?: (torrent: Torrent) => void
}

function formatEta(seconds: number): string {
  if (seconds === 8640000) return "∞"
  if (seconds < 0) return ""

  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)

  if (hours > 24) {
    const days = Math.floor(hours / 24)
    return `${days}d`
  }

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }

  return `${minutes}m`
}

function shallowEqualTrackerIcons(
  prev?: Record<string, string>,
  next?: Record<string, string>
): boolean {
  if (prev === next) {
    return true
  }

  if (!prev || !next) {
    return false
  }

  const prevKeys = Object.keys(prev)
  const nextKeys = Object.keys(next)

  if (prevKeys.length !== nextKeys.length) {
    return false
  }

  for (const key of prevKeys) {
    if (prev[key] !== next[key]) {
      return false
    }
  }

  return true
}

const MOBILE_NARROWINGS: readonly Narrowing[] = ["sidebar", "search"]
const GESTURE_HINT_ID = "mobile-card-gestures"

const trackerIconSizeClasses = {
  xs: "h-3 w-3 text-[8px]",
  sm: "h-[14px] w-[14px] text-[9px]",
  md: "h-4 w-4 text-10",
} as const

type TrackerIconSize = keyof typeof trackerIconSizeClasses

interface TrackerIconProps {
  title: string
  fallback: string
  src: string | null
  size?: TrackerIconSize
  className?: string
}

const TrackerIcon = ({ title, fallback, src, size = "md", className }: TrackerIconProps) => {
  const [hasError, setHasError] = useState(false)

  useEffect(() => {
    setHasError(false)
  }, [src])

  return (
    <div className={cn("flex items-center justify-center", className)} role={title ? "img" : undefined} aria-label={title || undefined}>
      <div
        className={cn(
          "flex items-center justify-center rounded-sm border border-border/40 bg-muted font-medium uppercase leading-none select-none",
          trackerIconSizeClasses[size]
        )}
      >
        {src && !hasError ? (
          <img
            src={src}
            alt=""
            className="h-full w-full rounded-[2px] object-cover"
            loading="lazy"
            draggable={false}
            onError={() => setHasError(true)}
          />
        ) : (
          <span aria-hidden="true">{fallback}</span>
        )}
      </div>
    </div>
  )
}

const getTrackerDisplayMeta = (tracker?: string) => {
  const host = extractTrackerHost(tracker)
  if (!host) {
    return {
      host: "",
      fallback: "#",
      title: "",
    }
  }

  const fallbackLetter = host.charAt(0).toUpperCase()

  return {
    host,
    fallback: fallbackLetter,
    title: host,
  }
}

interface SwipeableCardProps {
  torrent: Torrent
  selectionKey: string
  copyGroup: CopyGroupRow<Torrent>
  sortedField: string
  onToggleCopyGroup: (id: string) => void
  isSelected: boolean
  isBusy: boolean
  onSelect: (key: string, selected: boolean) => void
  onTorrentSelect?: (torrent: Torrent) => void
  onPrefetchDetails: (torrent: Torrent) => void
  onLongPress: (torrent: Torrent) => void
  swipeOpen: boolean
  onSwipeOpenChange: (key: string, open: boolean) => void
  onSwipeAction: (pick: BulkActionId) => void
  onSwipeDeleteIntent: () => void
  incognito: IncognitoView
  selectionMode: boolean
  speedUnit: SpeedUnit
  viewMode: ViewMode
  supportsTrackerHealth: boolean
  trackerIcons?: Record<string, string>
  trackerCustomizationLookup?: TrackerCustomizationLookup
  canHover: boolean
}

function areCopyGroupsEqual(prev: CopyGroupRow<Torrent>, next: CopyGroupRow<Torrent>): boolean {
  if (prev === next) return true
  return (
    prev.groupId === next.groupId &&
    prev.open === next.open &&
    prev.copies === next.copies &&
    prev.hiddenProblem === next.hiddenProblem &&
    prev.hiddenTicks === next.hiddenTicks &&
    prev.sortedTorrent === next.sortedTorrent &&
    prev.nestedCopy === next.nestedCopy
  )
}

function areSwipeableCardPropsEqual(prev: SwipeableCardProps, next: SwipeableCardProps): boolean {
  return (
    prev.torrent === next.torrent &&
    prev.selectionKey === next.selectionKey &&
    areCopyGroupsEqual(prev.copyGroup, next.copyGroup) &&
    prev.sortedField === next.sortedField &&
    prev.onToggleCopyGroup === next.onToggleCopyGroup &&
    prev.isSelected === next.isSelected &&
    prev.isBusy === next.isBusy &&
    prev.onSelect === next.onSelect &&
    prev.onTorrentSelect === next.onTorrentSelect &&
    prev.onPrefetchDetails === next.onPrefetchDetails &&
    prev.onLongPress === next.onLongPress &&
    prev.swipeOpen === next.swipeOpen &&
    prev.onSwipeOpenChange === next.onSwipeOpenChange &&
    prev.onSwipeAction === next.onSwipeAction &&
    prev.onSwipeDeleteIntent === next.onSwipeDeleteIntent &&
    prev.incognito === next.incognito &&
    prev.selectionMode === next.selectionMode &&
    prev.speedUnit === next.speedUnit &&
    prev.viewMode === next.viewMode &&
    prev.supportsTrackerHealth === next.supportsTrackerHealth &&
    prev.trackerIcons === next.trackerIcons &&
    prev.trackerCustomizationLookup === next.trackerCustomizationLookup &&
    prev.canHover === next.canHover
  )
}

function AddedAgo({ addedOn }: { addedOn: number }) {
  const { t } = useTranslation("torrents")
  useNow()
  return t("mobileCards.added", { time: formatRelativeTime(addedOn) })
}

const SwipeableCard = memo(function SwipeableCard({
  torrent: cardTorrent,
  selectionKey,
  copyGroup,
  sortedField,
  onToggleCopyGroup,
  isSelected,
  isBusy,
  onSelect,
  onTorrentSelect,
  onPrefetchDetails,
  onLongPress,
  swipeOpen,
  onSwipeOpenChange,
  onSwipeAction,
  onSwipeDeleteIntent,
  incognito,
  selectionMode,
  speedUnit,
  viewMode,
  supportsTrackerHealth,
  trackerIcons,
  trackerCustomizationLookup,
  canHover,
}: SwipeableCardProps) {
  const { t } = useTranslation("torrents")
  const torrent = useMemo(
    () => withSortedField(cardTorrent, copyGroup.sortedTorrent, sortedField),
    [cardTorrent, copyGroup.sortedTorrent, sortedField]
  )

  const [longPressTimer, setLongPressTimer] = useState<number | null>(null)
  const [touchStart, setTouchStart] = useState<{ x: number; y: number } | null>(null)
  const [hasMoved, setHasMoved] = useState(false)
  const handleSwipeOpenChange = useCallback(
    (open: boolean) => onSwipeOpenChange(selectionKey, open),
    [onSwipeOpenChange, selectionKey]
  )
  const handleCardSelect = useCallback(
    (checked: boolean) => onSelect(selectionKey, checked),
    [onSelect, selectionKey]
  )
  const { trackRef, actionsRef, actionsMounted, trackProps } = useSwipeActions({ open: swipeOpen, onOpenChange: handleSwipeOpenChange, disabled: selectionMode })

  const handleTouchStart = (e: React.TouchEvent) => {
    if (selectionMode) return

    const touch = e.touches[0]
    setTouchStart({ x: touch.clientX, y: touch.clientY })
    setHasMoved(false)

    const timer = window.setTimeout(() => {
      if (!hasMoved) {
        if ("vibrate" in navigator) {
          navigator.vibrate(50)
        }
        onLongPress(cardTorrent)
      }
    }, 600)
    setLongPressTimer(timer)
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStart || hasMoved) return

    const touch = e.touches[0]
    const deltaX = Math.abs(touch.clientX - touchStart.x)
    const deltaY = Math.abs(touch.clientY - touchStart.y)

    if (deltaX > 10 || deltaY > 10) {
      setHasMoved(true)
      if (longPressTimer !== null) {
        clearTimeout(longPressTimer)
        setLongPressTimer(null)
      }
    }
  }

  const handleCardPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return
    if (event.target instanceof Element && event.target.closest("button, a, input")) return
    onPrefetchDetails(cardTorrent)
  }

  const handleTouchEnd = () => {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer)
      setLongPressTimer(null)
    }
    setTouchStart(null)
    setHasMoved(false)
  }

  const displayName = incognito.torrentName(torrent)
  const displayCategory = incognito.category(torrent.category)
  const displayTags = incognito.tags(torrent.tags)
  const displayRatio = incognito.ratio(torrent)
  const { variant: statusBadgeVariant, label: statusBadgeLabel, className: statusBadgeClass } = useMemo(
    () => getStatusBadgeProps(torrent, supportsTrackerHealth, t),
    [torrent, supportsTrackerHealth, t]
  )
  const trackerDisplayInfo = useMemo(
    () => resolveShownTracker(torrent.tracker, trackerCustomizationLookup, incognito),
    [torrent.tracker, trackerCustomizationLookup, incognito]
  )
  const trackerMeta = getTrackerDisplayMeta(trackerDisplayInfo.host)
  const iconDomain = trackerDisplayInfo.primaryDomain || trackerMeta.host
  const trackerIconSrc = resolveTrackerIconSrc(trackerIcons, iconDomain, trackerMeta.host)
  const trackerDisplayName = trackerDisplayInfo.displayName || trackerMeta.title
  const groupPill = copyGroup.groupId !== undefined && (
    <CopyGroupPill
      id={copyGroup.groupId}
      open={copyGroup.open}
      copies={copyGroup.copies}
      hiddenProblem={copyGroup.hiddenProblem}
      hiddenTicks={copyGroup.hiddenTicks}
      name={displayName}
      size={viewMode === "normal" ? "normal" : "dense"}
      canHover={canHover}
      onToggle={onToggleCopyGroup}
    />
  )
  const scheduleMark = <ScheduledDeleteMark torrent={cardTorrent} className="ml-1" />
  const helperBadge = torrent.qui_helper && (
    <Tooltip>
      <TooltipTrigger asChild openOnTap="only">
        <Badge variant="outline" className="text-10 px-1 py-0 h-4 flex-shrink-0 ml-1">
          {torrent.qui_helper === "share" ? t("tableColumns.helperShare") : t("tableColumns.helperTransfer")}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{t("tableColumns.helperHint")}</TooltipContent>
    </Tooltip>
  )
  const isComplete = torrent.progress === 1
  const hasSpeeds = torrent.dlspeed > 0 || torrent.upspeed > 0
  const trackerTitle = trackerDisplayInfo.isCustomized ? `${trackerDisplayName} (${trackerMeta.host})` : trackerDisplayName

  const card = (
    <div
      {...themeArea("torrent-card")}
      className={cn(
        "bg-card rounded-lg border cursor-pointer transition-all relative overflow-hidden select-none",
        viewMode === "ultra-compact" ? "px-3 py-1" : viewMode === "compact" ? "p-2" : "p-4",
        (copyGroup.open || copyGroup.nestedCopy) && getCopyGroupAccentClass(copyGroup.open),
        isSelected && "bg-accent/50",
        !selectionMode && "[&:not(:has(button:active))]:active:scale-[0.98]",
        selectionMode && viewMode !== "normal" && "pr-10"
      )}
      onTouchStart={!selectionMode ? handleTouchStart : undefined}
      onTouchMove={!selectionMode ? handleTouchMove : undefined}
      onTouchEnd={!selectionMode ? handleTouchEnd : undefined}
      onTouchCancel={!selectionMode ? handleTouchEnd : undefined}
      onPointerDown={!selectionMode ? handleCardPointerDown : undefined}
      onClick={() => {
        if (selectionMode) {
          onSelect(selectionKey, !isSelected)
        } else {
          onTorrentSelect?.(cardTorrent)
        }
      }}
    >
      {isSelected && (
        <div className="absolute inset-0 rounded-lg ring-2 ring-primary ring-inset pointer-events-none" />
      )}
      {selectionMode && (
        <div
          className={cn(
            "absolute right-2 z-10",
            viewMode === "normal" ? "top-2" : "top-1/2 -translate-y-1/2"
          )}
        >
          <Checkbox
            checked={isSelected}
            onCheckedChange={handleCardSelect}
            className="h-5 w-5"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {viewMode === "ultra-compact" ? (
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0 overflow-hidden">
            <div className="w-full overflow-x-auto scrollbar-thin touch-pan-y">
              <div className="flex items-center gap-1 whitespace-nowrap">
                <TrackerIcon
                  title={trackerMeta.title}
                  fallback={trackerMeta.fallback}
                  src={trackerIconSrc}
                  size="xs"
                  className="flex-shrink-0"
                />
                <h3 className={cn(
                  "font-medium text-xs inline-block",
                  selectionMode && "pr-8"
                )}>
                  {displayName}
                </h3>
              </div>
            </div>
          </div>

          {(torrent.dlspeed > 0 || torrent.upspeed > 0) && (
            <div className="flex items-center gap-1 text-10 flex-shrink-0">
              {torrent.dlspeed > 0 && (
                <span className="text-chart-text-2 font-medium">
                  ↓{formatSpeedWithUnit(torrent.dlspeed, speedUnit)}
                </span>
              )}
              {torrent.upspeed > 0 && (
                <span className="text-chart-text-3 font-medium">
                  ↑{formatSpeedWithUnit(torrent.upspeed, speedUnit)}
                </span>
              )}
            </div>
          )}

          {groupPill}

          {scheduleMark}
          {helperBadge}

          {isBusy && <BusyMark />}
          <Badge variant={statusBadgeVariant} className={cn("text-10 px-1 py-0 h-4 flex-shrink-0", statusBadgeClass)}>
            {statusBadgeLabel}
          </Badge>

          {torrent.progress * 100 !== 100 && (
            <span className="text-10 text-muted-foreground flex-shrink-0">
              {torrent.progress >= 0.99 && torrent.progress < 1 ? (
                (Math.floor(torrent.progress * 1000) / 10).toFixed(1)
              ) : (
                Math.round(torrent.progress * 100)
              )}%
            </span>
          )}
        </div>
      ) : viewMode === "compact" ? (
        <>
          <div className="flex h-5 items-center mb-1.5">
            <div className="flex-1 min-w-0 overflow-hidden">
              <div className="w-full overflow-x-auto scrollbar-thin touch-pan-y">
                <h3 className={cn(
                  "font-medium text-sm inline-block whitespace-nowrap",
                  selectionMode && "pr-8"
                )}>
                  {displayName}
                </h3>
              </div>
            </div>
            {groupPill}
            {scheduleMark}
            {helperBadge}
          </div>

          <div className="flex h-[22px] items-center gap-2 text-xs">
            <div className="flex items-center gap-2 text-muted-foreground min-w-0">
              {trackerDisplayName && (
                <span className="flex items-center gap-1 min-w-0 shrink-[9999]">
                  <TrackerIcon
                    title={trackerTitle}
                    fallback={trackerMeta.fallback}
                    src={trackerIconSrc}
                    size="xs"
                    className="flex-shrink-0"
                  />
                  <span className="truncate">{trackerDisplayName}</span>
                </span>
              )}
              <span className="min-w-0 truncate">
                {isComplete ? formatBytes(torrent.size) : `${formatBytes(torrent.downloaded)} / ${formatBytes(torrent.size)}`}
              </span>
              <span className="flex items-center gap-1 flex-shrink-0">
                <span>{t("mobileCards.ratio")}</span>
                <span
                  className="font-medium"
                  style={{ color: getRatioColor(displayRatio) }}
                >
                  {displayRatio === -1 ? "∞" : displayRatio.toFixed(2)}
                </span>
              </span>
            </div>
            {isBusy && <BusyMark className="ml-auto" />}
            <Badge variant={statusBadgeVariant} className={cn("flex-shrink-0", !isBusy && "ml-auto", statusBadgeClass)}>
              {statusBadgeLabel}
            </Badge>
          </div>
        </>
      ) : (
        <>
          <div className={cn("mb-3 flex items-start", selectionMode && "pr-8")}>
            <h3 className="flex-1 min-w-0 font-medium text-sm line-clamp-2 break-all h-10">
              {displayName}
            </h3>
            {groupPill}
            {scheduleMark}
            {helperBadge}
          </div>

          <div className="mb-3">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-muted-foreground">
                {formatBytes(torrent.downloaded)} / {formatBytes(torrent.size)}
              </span>
              <div className="flex items-center gap-2">
                {torrent.eta > 0 && torrent.eta !== 8640000 && (
                  <div className="flex items-center gap-1">
                    <Clock className="h-3 w-3 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">{formatEta(torrent.eta)}</span>
                  </div>
                )}
                <span className="text-xs font-medium">
                  {torrent.progress >= 0.99 && torrent.progress < 1 ? (
                    (Math.floor(torrent.progress * 1000) / 10).toFixed(1)
                  ) : (
                    Math.round(torrent.progress * 100)
                  )}%
                </span>
              </div>
            </div>
            <Progress value={torrent.progress * 100} className="h-2" />
          </div>

          <div className="flex items-center justify-between text-xs mb-2">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">{t("mobileCards.ratio")}</span>
                <span
                  className="font-medium"
                  style={{ color: getRatioColor(displayRatio) }}
                >
                  {displayRatio === -1 ? "∞" : displayRatio.toFixed(2)}
                </span>
              </div>

              {torrent.dlspeed > 0 && (
                <div className="flex items-center gap-1">
                  <ChevronDown className="h-3 w-3 text-chart-text-2" />
                  <span className="font-medium">{formatSpeedWithUnit(torrent.dlspeed, speedUnit)}</span>
                </div>
              )}

              {torrent.upspeed > 0 && (
                <div className="flex items-center gap-1">
                  <ChevronUp className="h-3 w-3 text-chart-text-3" />
                  <span className="font-medium">{formatSpeedWithUnit(torrent.upspeed, speedUnit)}</span>
                </div>
              )}
            </div>

            <span className="flex items-center gap-1.5">
              {isBusy && <BusyMark />}
              <Badge variant={statusBadgeVariant} className={statusBadgeClass}>
                {statusBadgeLabel}
              </Badge>
            </span>
          </div>
        </>
      )}

      {viewMode === "compact" ? (
        <div className="flex h-4 items-center justify-between gap-2 text-xs mt-1">
          <div className="flex items-center gap-2 text-muted-foreground min-w-0 overflow-hidden">
            {displayCategory && (
              <span className="flex items-center gap-1 flex-shrink-0">
                <Folder className="h-3 w-3" />
                {displayCategory}
              </span>
            )}
            {displayTags && (
              <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                <Tag className="h-3 w-3 flex-shrink-0" />
                <span className="truncate">
                  {displayTags}
                </span>
              </div>
            )}
          </div>

          {isComplete && !hasSpeeds ? (
            <span className="text-muted-foreground flex-shrink-0">
              <AddedAgo addedOn={torrent.added_on} />
            </span>
          ) : (
            <div className="flex items-center gap-2 flex-shrink-0">
              {!isComplete && (
                <span className="text-muted-foreground">
                  {torrent.progress >= 0.99 && torrent.progress < 1 ? (
                    (Math.floor(torrent.progress * 1000) / 10).toFixed(1)
                  ) : (
                    Math.round(torrent.progress * 100)
                  )}%
                </span>
              )}
              {hasSpeeds && (
                <div className="flex items-center gap-1">
                  {torrent.dlspeed > 0 && (
                    <span className="text-chart-text-2 font-medium">
                      ↓{formatSpeedWithUnit(torrent.dlspeed, speedUnit)}
                    </span>
                  )}
                  {torrent.upspeed > 0 && (
                    <span className="text-chart-text-3 font-medium">
                      ↑{formatSpeedWithUnit(torrent.upspeed, speedUnit)}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : viewMode === "normal" ? (
        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          <div className="flex items-center gap-3 flex-shrink-0">
            {trackerDisplayName && (
              <div className="flex items-center gap-1">
                <TrackerIcon
                  title={trackerDisplayInfo.isCustomized ? `${trackerDisplayName} (${trackerMeta.host})` : trackerDisplayName}
                  fallback={trackerMeta.fallback}
                  src={trackerIconSrc}
                  size="xs"
                />
                <span className="text-xs text-muted-foreground">{trackerDisplayName}</span>
              </div>
            )}
            {displayCategory && (
              <div className="flex items-center gap-1">
                <Folder className="h-3 w-3 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">{displayCategory}</span>
              </div>
            )}
          </div>

          {displayTags && (
            <div className="flex items-center gap-1 flex-wrap justify-end ml-auto overflow-hidden max-h-4">
              <Tag className="h-3 w-3 text-muted-foreground flex-shrink-0" />
              {displayTags.split(",").map((tag, i) => (
                <Badge key={i} variant="secondary" className="text-10 px-1.5 py-0 h-4">
                  {tag.trim()}
                </Badge>
              ))}
            </div>
          )}
        </div>
      ) : null }
    </div>
  )

  return (
    <div ref={trackRef} className="relative touch-pan-y" data-swipe-open={swipeOpen || undefined} {...trackProps}>
      {card}
      {actionsMounted && !selectionMode && (
        <div ref={actionsRef} inert={!swipeOpen} className="absolute inset-y-0 left-full flex gap-1.5 pl-1.5">
          <SwipeActions
            stopped={/^(paused|stopped)(DL|UP)$/.test(cardTorrent.state)}
            dense={viewMode === "ultra-compact"}
            onAction={onSwipeAction}
            onDeleteIntent={onSwipeDeleteIntent}
          />
        </div>
      )}
    </div>
  )
}, areSwipeableCardPropsEqual)

function SwipeActions({ stopped, dense, onAction, onDeleteIntent }: {
  stopped: boolean
  dense: boolean
  onAction: (pick: BulkActionId) => void
  onDeleteIntent: () => void
}) {
  const { t } = useTranslation("torrents")
  const toggleLabel = stopped ? t("managementBar.resume") : t("managementBar.pause")
  const ToggleIcon = stopped ? Play : Pause
  const actionClass = cn(
    "flex flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium active:opacity-80",
    dense ? "w-12" : "w-16"
  )
  const iconClass = dense ? "h-4 w-4" : "h-5 w-5"

  return (
    <>
      <button
        type="button"
        aria-label={toggleLabel}
        onClick={() => onAction(stopped ? "torrent.resume" : "torrent.pause")}
        className={cn(actionClass, "bg-secondary text-secondary-foreground")}
      >
        <ToggleIcon className={iconClass} />
        {!dense && <span className="max-w-full truncate px-1">{toggleLabel}</span>}
      </button>
      <button
        type="button"
        aria-label={t("managementBar.delete")}
        onClick={() => onAction("torrent.delete")}
        onPointerDown={onDeleteIntent}
        onFocus={onDeleteIntent}
        className={cn(actionClass, "bg-destructive text-destructive-foreground")}
      >
        <Trash2 className={iconClass} />
        {!dense && <span className="max-w-full truncate px-1">{t("managementBar.delete")}</span>}
      </button>
    </>
  )
}

export function TorrentCardsMobile({
  instanceId,
  instanceIds,
  filters,
  onTorrentSelect,
  addTorrentModalOpen,
  onAddTorrentModalChange,
  onFilteredDataUpdate,
  onFilterChange,
  canCrossSeedSearch,
  onCrossSeedSearch,
  isCrossSeedSearching,
  onManualCrossSeed,
}: TorrentCardsMobileProps) {
  const { t } = useTranslation("torrents")
  const canHover = useMediaQuery("(hover: hover)")
  const isAllInstancesView = isAllInstancesScope(instanceId)
  const [sortState, setSortState] = useClientSetting<MobileSortState>(
    `${MOBILE_SORT_STORAGE_KEY}:${instanceId}`,
    { defaultValue: DEFAULT_MOBILE_SORT_STATE, parse: parseMobileSortState }
  )
  const { selection, dispatch: dispatchSelection, publishSummary } = useTorrentSelectionContext()
  const { isAllSelected, selected: selectedHashes, excluded: excludedFromSelectAll } = selection
  const selectionMode = hasSelection(selection)

  const parentRef = useRef<HTMLDivElement>(null)
  const { isFooterVisible } = useMobileScroll()
  useRegisterMobileScrollContainer(parentRef)

  const [showActionsSheet, setShowActionsSheet] = useState(false)
  const [showProfileSheet, setShowProfileSheet] = useState(false)
  const [swipedKey, setSwipedKey] = useState<string | null>(null)
  const setCardSwiped = useCallback((key: string, open: boolean) => {
    setSwipedKey(current => open ? key : current === key ? null : current)
  }, [])
  const swallowListClick = useRef(false)
  const sortButtonRef = useRef<HTMLButtonElement>(null)
  const sortField = sortState.field
  const sortOrder = sortState.order

  const backendSortField = mobileListSort(sortState).sort

  const currentSortOption = useMemo(() => {
    return TORRENT_SORT_OPTIONS.find(option => option.value === sortField) ?? TORRENT_SORT_OPTIONS[0]
  }, [sortField])

  const handleSortFieldChange = useCallback((value: TorrentSortOptionValue) => {
    setSortState(prev => {
      if (prev.field === value) {
        return prev
      }
      return {
        field: value,
        order: getDefaultSortOrder(value),
      }
    })
  }, [setSortState])

  const toggleSortOrder = useCallback(() => {
    setSortState(prev => ({
      field: prev.field,
      order: prev.order === "desc" ? "asc" : "desc",
    }))
  }, [setSortState])

  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const incognito = useIncognito()
  const [speedUnit, setSpeedUnit] = useSpeedUnits()
  const { viewMode } = usePersistedCompactViewState("mobile")
  const trackerIconsQuery = useTrackerIcons()
  const trackerIconsRef = useRef<Record<string, string> | undefined>(undefined)
  const trackerIcons = useMemo(() => {
    const latest = trackerIconsQuery.data
    if (!latest) {
      return trackerIconsRef.current
    }

    const previous = trackerIconsRef.current
    if (previous && shallowEqualTrackerIcons(previous, latest)) {
      return previous
    }

    trackerIconsRef.current = latest
    return latest
  }, [trackerIconsQuery.data])

  const trackerCustomizationsQuery = useTrackerCustomizations()
  const trackerCustomizationsRef = useRef<{ key: string; lookup: TrackerCustomizationLookup } | undefined>(undefined)
  const trackerCustomizationLookup = useMemo(() => {
    const latest = trackerCustomizationsQuery.data
    if (!latest) {
      return trackerCustomizationsRef.current?.lookup ?? new Map()
    }

    const newKey = getTrackerCustomizationsCacheKey(latest)

    const previous = trackerCustomizationsRef.current
    if (previous && previous.key === newKey) {
      return previous.lookup
    }

    const newLookup = buildTrackerCustomizationLookup(latest)
    trackerCustomizationsRef.current = { key: newKey, lookup: newLookup }
    return newLookup
  }, [trackerCustomizationsQuery.data])

  const { pick, warm, canRun: canRunBulkAction } = useBulkActions()

  const routeSearch = useSearch({ strict: false }) as { q?: string; modal?: string }
  const effectiveSearch = routeSearch?.q || ""
  const navigate = useNavigate()
  const activeTaskCount = useActiveTaskCount(instanceId, !isAllInstancesView)

  const [groupCopiesSetting, toggleGroupCopies] = usePersistedGroupCopies()

  const {
    torrents,
    totalCount,
    counts,
    categories,
    tags,
    stats,
    useSubcategories: subcategoriesFromData,
    trackerHealthSupported,

    isLoading,
    showsPreviousScope,
    isSwitching,
    isLoadingMore,
    hasLoadedAll,
    loadedRows,
    hasMoreRows,
    reportNearEnd,
    findUnloadedTorrent,
    verifySingle,
    listKey,
    isCrossInstanceEndpoint,
    visibleRows,
    groupExpansion,
    toggleGroup,
    copyGroupsReady,
    isCrossSeedFiltering,
    isStreaming,
    streamConnected,
    streamError,
    streamRetrying,
    streamNextRetryAt,
    streamRetryAttempt,
    streamMeta,
  } = useTorrentListController({
    instanceId,
    instanceIds,
    search: effectiveSearch,
    filters,
    sort: backendSortField,
    order: sortOrder,
    groupCopies: groupCopiesSetting,
  })

  const streamStatus = useStreamStatus({
    isCrossSeedFiltering,
    isStreaming,
    streamConnected,
    streamError,
    streamRetrying,
    streamNextRetryAt,
    streamRetryAttempt,
    streamMeta,
    hasRows: torrents.length > 0,
  })
  const busyKeys = useBusyTorrentKeys()
  const settingsSettled = useClientSettingsSettled()
  const [gestureHintSeen, setGestureHintSeen] = useClientSetting<boolean>(seenKey(GESTURE_HINT_ID), SEEN_SETTING)

  const { data: capabilities } = useInstanceCapabilities(instanceId, { enabled: instanceId > 0 })
  const supportsTrackerHealth = resolveTrackerHealthSupport({
    isUnifiedView: isAllInstancesView,
    capabilitySupport: capabilities?.supportsTrackerHealth,
    responseSupport: trackerHealthSupported,
  })
  const supportsTorrentCreation = isAllInstancesView ? false : (capabilities?.supportsTorrentCreation ?? true)
  const instanceSubcategoriesEnabled = useSubcategoriesEnabled(instanceId, capabilities, subcategoriesFromData)
  const allowSubcategories = isAllInstancesView? Boolean(subcategoriesFromData): instanceSubcategoriesEnabled

  const getSelectionIdentity = useCallback(
    (torrent: Torrent): string => selectionIdentity(torrent, isCrossInstanceEndpoint, instanceId),
    [isCrossInstanceEndpoint, instanceId]
  )

  useEffect(() => {
    if (onFilteredDataUpdate && torrents && totalCount !== undefined && !isLoading) {
      onFilteredDataUpdate(torrents, totalCount, counts, categories, tags, allowSubcategories, supportsTrackerHealth)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalCount, isLoading, torrents.length, counts, categories, tags, allowSubcategories, onFilteredDataUpdate, supportsTrackerHealth])

  const { describeRow: describeCopyGroupRow } = useCopyGroupRows({ rows: torrents, expansion: groupExpansion, selection, getSelectionIdentity })

  const actionSelection = useMemo(
    () => selectionMode || swipedKey === null ? selection : selectionReducer(selection, { type: "selectOnly", key: swipedKey }),
    [selectionMode, swipedKey, selection]
  )
  const tickedTorrentsRef = useRef(new Map<string, Torrent>())
  const actionTarget = useMemo(() => {
    if (!hasSelection(actionSelection)) {
      tickedTorrentsRef.current.clear()
      return EMPTY_ACTION_TARGET
    }
    const ticked = rememberTickedTorrents(tickedTorrentsRef.current, actionSelection.selected, torrents, getSelectionIdentity)
    const scope: ActionTargetScope = { instanceId, instanceIds, filters, columnFilters: null, search: effectiveSearch, isCrossInstance: isCrossInstanceEndpoint }
    return buildActionTarget(actionSelection, scope, { loaded: torrents, ticked, totalCount })
  }, [actionSelection, torrents, getSelectionIdentity, instanceId, instanceIds, filters, effectiveSearch, isCrossInstanceEndpoint, totalCount])
  const { count: effectiveSelectionCount, previewTorrents: selectedTorrents } = actionTarget

  const selectionBarVisible = selectionMode && effectiveSelectionCount > 0

  const totalSize = isAllSelected ? stats?.totalSize ?? 0 : 0
  const excludedSize = useMemo(() => {
    if (!isAllSelected || excludedFromSelectAll.size === 0) {
      return 0
    }
    return torrents.reduce((total, torrent) => excludedFromSelectAll.has(getSelectionIdentity(torrent)) ? total + (torrent.size || 0) : total, 0)
  }, [isAllSelected, excludedFromSelectAll, torrents, getSelectionIdentity])
  const selectedTotalSize = isAllSelected ? Math.max(totalSize - excludedSize, 0) : getTotalSize(selectedTorrents)
  const selectedFormattedSize = useMemo(() => formatBytes(selectedTotalSize), [selectedTotalSize])

  const listFacts = useMemo<ListFacts>(() => ({
    verifySingle,
    isCrossInstance: Boolean(isCrossInstanceEndpoint),
    isSwitching,
    categories,
    tags,
    allowSubcategories,
    capabilities,
    sortField: backendSortField,
    sortOrder,
  }), [verifySingle, isCrossInstanceEndpoint, isSwitching, categories, tags, allowSubcategories, capabilities, backendSortField, sortOrder])

  useEffect(() => {
    publishSummary({ actionTarget, totalSize, excludedSize, instanceId, instanceIds, listFacts })
  }, [publishSummary, actionTarget, totalSize, excludedSize, instanceId, instanceIds, listFacts])
  useEffect(() => () => publishSummary(null), [publishSummary])

  const estimatedRowHeight = viewMode === "ultra-compact" ? 32 : viewMode === "compact" ? 90 : 180
  const loadAheadRows = loadAheadRowCount(estimatedRowHeight)

  const virtualizer = useVirtualizer({
    count: loadedRows,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 5,
    getItemKey: useCallback((index: number) => {
      const torrent = visibleRows[index]
      return torrent ? getSelectionIdentity(torrent) : `loading-${index}`
    }, [visibleRows, getSelectionIdentity]),
    onChange: (instance) => {
      const lastVisibleIndex = instance.range?.endIndex
      const scrolledPastRows = (instance.scrollOffset ?? 0) > instance.getTotalSize()

      if (!scrolledPastRows && lastVisibleIndex !== undefined && lastVisibleIndex >= loadedRows - loadAheadRows && hasMoreRows) {
        reportNearEnd()
      }
    },
  })

  useEffect(() => {
    virtualizer.measure()
  }, [loadedRows, virtualizer])

  const virtualItems = virtualizer.getVirtualItems()

  useEffect(() => {
    if (parentRef.current) {
      parentRef.current.scrollTop = 0
    }
    virtualizer.scrollToOffset(0)
  }, [listKey, virtualizer])

  useEffect(() => {
    if (virtualizer) {
      setTimeout(() => {
        virtualizer.measure()
        setTimeout(() => virtualizer.measure(), 50)
        setTimeout(() => virtualizer.measure(), 150)
      }, 0)
    }
  }, [viewMode, virtualizer])



  const queryClient = useQueryClient()
  const prefetchDetails = useCallback((torrent: Torrent) => {
    prefetchTorrentDetails(queryClient, getTorrentTargetInstanceId(torrent, instanceId), torrent.hash)
  }, [queryClient, instanceId])
  const warmTorrentCreator = useCallback(() => {
    void queryClient.prefetchQuery(instanceTrackersQueryOptions(instanceId))
  }, [queryClient, instanceId])

  const handleLongPress = useCallback((torrent: Torrent) => {
    setSwipedKey(null)
    dispatchSelection({ type: "selectOnly", key: getSelectionIdentity(torrent) })
  }, [dispatchSelection, getSelectionIdentity])

  const warmDelete = useCallback(() => warm("delete"), [warm])

  const pickSwipeAction = useCallback((bulkPick: BulkActionId) => {
    pick(bulkPick)
    if (bulkPick !== "torrent.delete") {
      setSwipedKey(null)
    }
  }, [pick])

  const closeSwipedCard = (e: PointerEvent<HTMLElement>) => {
    swallowListClick.current = false
    if (swipedKey === null || (e.target as Element).closest("[data-swipe-open]")) return
    swallowListClick.current = parentRef.current?.contains(e.target as Node) ?? false
    setSwipedKey(null)
  }

  const handleSelect = useCallback((key: string, selected: boolean) => {
    dispatchSelection({ type: "tick", keys: [key], checked: selected })
  }, [dispatchSelection])

  const handleSelectAll = useCallback(() => {
    dispatchSelection(selectAllButtonEvent(selection, totalCount))
  }, [dispatchSelection, selection, totalCount])

  const pickBulkAction = useCallback((bulkPick: BulkActionId) => {
    pick(bulkPick)
    setShowActionsSheet(false)
  }, [pick])

  const commandsFor = useTorrentEntryCommands({
    lookup: { listKey, excluded: selection.excluded, findUnloadedTorrent },
    instanceId, actionTarget, listFacts, onTorrentSelect, onFilterChange, canCrossSeedSearch,
    onCrossSeedSearch, isCrossSeedSearching, onManualCrossSeed,
  })

  const stateUnknownForSelection = isAllSelected && selectedTorrents.length < effectiveSelectionCount

  const narrowing = useTorrentListNarrowing(instanceId, MOBILE_NARROWINGS)
  const showGestureHint = settingsSettled && !gestureHintSeen && !selectionMode && torrents.length > 0

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden" onPointerDownCapture={closeSwipedCard}>
      <div className="sticky top-0 z-40 bg-background">
        {selectionMode ? (
          <div className="bg-primary text-primary-foreground px-4 mb-3 flex min-h-7 items-center justify-between">
            <div className="flex items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => dispatchSelection({ type: "clear" })}
                    className="p-1"
                    aria-label={t("mobileCards.clearSelection")}
                  >
                    <X aria-hidden="true" className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{t("mobileCards.clearSelection")}</TooltipContent>
              </Tooltip>
              <span className="text-sm font-medium flex items-center gap-2">
                {isAllSelected? t("mobileCards.selection.allSelectedCount", { count: effectiveSelectionCount }): t("mobileCards.selection.selectedCount", { count: effectiveSelectionCount })}
                {selectedTotalSize > 0 && (
                  <span className="text-xs text-primary-foreground/80">
                    • {selectedFormattedSize}
                  </span>
                )}
              </span>
            </div>
            <button
              onClick={handleSelectAll}
              disabled={showsPreviousScope}
              className="text-sm font-medium"
            >
              {effectiveSelectionCount === totalCount ? t("detailsPanel.deselectAll") : t("detailsPanel.selectAll")}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs mb-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground">
              {torrents.length === 0 && isLoading ? (
                <LoadingTorrents />
              ) : totalCount === 0 ? (
                t("mobileCards.noTorrentsFound")
              ) : (
                <span>
                  {hasLoadedAll ? t("statusBar.torrentCount", { count: torrents.length }) : t("statusBar.torrentsLoaded", { loaded: torrents.length, total: totalCount })}
                  {showsPreviousScope && <BusyMark className="ml-1.5 align-middle" />}
                  {isLoadingMore && <span className="sr-only">{t("statusBar.loadingMore")}</span>}
                  {copyGroupsReady === false && (
                    <CopyGroupingNote className="ml-1.5 inline-flex align-middle" />
                  )}
                </span>
              )}
              {isStreamStatusDegraded(streamStatus) && (
                <span className={cn("truncate", streamStatus.tone === "error" ? "text-destructive" : "text-warning")}>
                  · {streamStatus.dataAge ? `${streamStatus.label} (${streamStatus.dataAge})` : streamStatus.label}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={sortButtonRef}
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs font-medium text-muted-foreground hover:text-foreground md:hidden"
                  >
                    {t("mobileCards.sort")}: {t(currentSortOption.labelKey)}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 max-h-100 overflow-y-auto">
                  <DisplayProfileMenuItem onSelect={() => setShowProfileSheet(true)} />
                  <CopyGroupMenuItems groupCopies={groupCopiesSetting} onToggleGroupCopies={toggleGroupCopies} />
                  <DropdownMenuLabel>{t("mobileCards.sortBy")}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={sortField}
                    onValueChange={(value) => handleSortFieldChange(value as TorrentSortOptionValue)}
                  >
                    {TORRENT_SORT_OPTIONS.map(option => (
                      <DropdownMenuRadioItem key={option.value} value={option.value} className="text-xs">
                        {t(option.labelKey)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={toggleSortOrder}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground md:hidden"
                    aria-label={`${t("sort.label")} ${sortOrder === "desc" ? t("sort.descending") : t("sort.ascending")}`}
                  >
                    {sortOrder === "desc" ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{`${t("sort.label")} ${sortOrder === "desc" ? t("sort.descending") : t("sort.ascending")}`}</TooltipContent>
              </Tooltip>
              <button
                onClick={() => setSpeedUnit(speedUnit === "bytes" ? "bits" : "bytes")}
                className="flex items-center gap-1 pl-1.5 py-0.5 rounded-sm transition-all hover:bg-muted/50"
              >
                <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">
                  {speedUnit === "bytes" ? unitLabel("MiB", true) : unitLabel("Mb", true)}
                </span>
              </button>
            </div>
          </div>
        )}

        {effectiveSearch && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
            <div className="flex min-w-0 items-center gap-2">
              <Search className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <TruncatedText className="text-sm text-foreground">
                {effectiveSearch}
              </TruncatedText>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => narrowing.clear(["search"])}
              className="h-7 px-2 text-xs font-medium text-primary hover:text-primary"
              aria-label={t("mobileCards.clearSearchFilter")}
            >
              {t("mobileCards.clear")}
              <X className="ml-1 h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      <div
        ref={parentRef}
        className="flex-1 overflow-y-auto overscroll-contain"
        onClickCapture={(e) => {
          if (swallowListClick.current) {
            swallowListClick.current = false
            e.stopPropagation()
          }
        }}
        style={{
          paddingBottom: selectionBarVisible? "calc(4rem + env(safe-area-inset-bottom))": isFooterVisible? "calc(8rem + env(safe-area-inset-bottom))": "env(safe-area-inset-bottom)",
        }}
      >
        {torrents.length === 0 && !isLoading && (
          <div className="flex h-full items-center justify-center px-4">
            <TorrentListEmptyState
              narrowing={narrowing}
              onAddTorrent={!isAllInstancesView && onAddTorrentModalChange ? () => onAddTorrentModalChange(true) : undefined}
            />
          </div>
        )}
        {torrents.length === 0 && isLoading && <TorrentCardsSkeleton viewMode={viewMode} />}
        {showGestureHint && (
          <div className="mb-2 flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <Hand aria-hidden="true" className="size-4 shrink-0" />
            <p className="min-w-0 flex-1">{t("mobileCards.gestureHint")}</p>
            <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={() => setGestureHintSeen(true)} aria-label={t("mobileCards.dismissHint")}>
              <X aria-hidden="true" />
            </Button>
          </div>
        )}
        <div
          aria-busy={showsPreviousScope || undefined}
          className={cn(showsPreviousScope && "pointer-events-none opacity-60 transition-opacity")}
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualItems.map(virtualItem => {
            const torrent = visibleRows[virtualItem.index]
            const selectionIdentity = getSelectionIdentity(torrent)
            const isSelected = isAllSelected ? !excludedFromSelectAll.has(selectionIdentity) : selectedHashes.has(selectionIdentity)

            return (
              <div
                key={virtualItem.key}
                data-index={virtualItem.index}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${virtualItem.size}px`,
                  transform: `translateY(${virtualItem.start}px)`,
                  paddingBottom: viewMode === "ultra-compact" ? "4px" : "8px",
                  overflow: "clip",
                }}
              >
                <SwipeableCard
                  torrent={torrent}
                  selectionKey={selectionIdentity}
                  copyGroup={describeCopyGroupRow(torrent)}
                  sortedField={backendSortField}
                  onToggleCopyGroup={toggleGroup}
                  isSelected={isSelected}
                  isBusy={busyKeys.size > 0 && busyKeys.has(torrentEditKey(getTorrentTargetInstanceId(torrent, instanceId), torrent.hash))}
                  onSelect={handleSelect}
                  onTorrentSelect={onTorrentSelect}
                  onPrefetchDetails={prefetchDetails}
                  onLongPress={handleLongPress}
                  swipeOpen={!selectionMode && swipedKey === selectionIdentity}
                  onSwipeOpenChange={setCardSwiped}
                  onSwipeAction={pickSwipeAction}
                  onSwipeDeleteIntent={warmDelete}
                  incognito={incognito}
                  selectionMode={selectionMode}
                  speedUnit={speedUnit}
                  viewMode={viewMode}
                  supportsTrackerHealth={supportsTrackerHealth}
                  trackerIcons={trackerIcons}
                  trackerCustomizationLookup={trackerCustomizationLookup}
                  canHover={canHover}
                />
              </div>
            )
          })}
        </div>

        {(hasMoreRows || isLoadingMore) && (
          <div className="p-4 text-center">
            <Button
              variant="ghost"
              pending={isLoadingMore}
              onClick={reportNearEnd}
              className="text-muted-foreground"
            >
              {t("mobileCards.loadMore")}
            </Button>
          </div>
        )}
      </div>

      {selectionBarVisible && (
        <div
          className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-background/80 backdrop-blur-md border-t border-border/50"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <div className="flex items-center justify-around h-16">
            <button
              onClick={() => pickBulkAction("torrent.resume")}
              disabled={!canRunBulkAction("torrent.resume", actionTarget).canRun}
              className="flex flex-col items-center justify-center gap-1 px-3 py-2 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <Play className="h-5 w-5" />
              <span className="truncate">{t("managementBar.resume")}</span>
            </button>

            <button
              onClick={() => pickBulkAction("torrent.pause")}
              disabled={!canRunBulkAction("torrent.pause", actionTarget).canRun}
              className="flex flex-col items-center justify-center gap-1 px-3 py-2 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <Pause className="h-5 w-5" />
              <span className="truncate">{t("managementBar.pause")}</span>
            </button>

            <button
              onClick={() => pickBulkAction("torrent.set-category")}
              disabled={!canRunBulkAction("torrent.set-category", actionTarget).canRun}
              className="flex flex-col items-center justify-center gap-1 px-3 py-2 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <Folder className="h-5 w-5" />
              <span className="truncate">{t("managementBar.setCategory")}</span>
            </button>

            <button
              onClick={() => pickBulkAction("torrent.set-tags")}
              onPointerDown={() => warm("setTags")}
              onFocus={() => warm("setTags")}
              disabled={!canRunBulkAction("torrent.set-tags", actionTarget).canRun}
              className="flex flex-col items-center justify-center gap-1 px-3 py-2 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <Tag className="h-5 w-5" />
              <span className="truncate">{t("managementBar.setTags")}</span>
            </button>

            <button
              onClick={() => {
                warmDelete()
                setShowActionsSheet(true)
              }}
              aria-label={t("mobileCards.moreActions")}
              className="flex flex-col items-center justify-center gap-1 px-3 py-2 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground"
            >
              <MoreVertical className="h-5 w-5" />
              <span className="truncate">{t("mobileCards.more")}</span>
            </button>
          </div>
        </div>
      )}

      <MobileTorrentActionsSheet
        open={showActionsSheet}
        onOpenChange={setShowActionsSheet}
        actionTarget={actionTarget}
        canRunBulkAction={canRunBulkAction}
        isAllSelected={isAllSelected}
        effectiveSelectionCount={effectiveSelectionCount}
        selectedTorrents={selectedTorrents}
        stateUnknownForSelection={stateUnknownForSelection}
        entries={commandsFor()}
        onPickBulkAction={pick}
        onWarmBulkAction={warm}
      />

      <DisplayProfileSheet open={showProfileSheet} onOpenChange={setShowProfileSheet} returnFocusRef={sortButtonRef} />

      {instanceId > 0 && addTorrentModalOpen !== false && (
        <AddTorrentDialog
          instanceId={instanceId}
          open={addTorrentModalOpen}
          onOpenChange={onAddTorrentModalChange}
        />
      )}

      {!selectionMode && (
        <PhoneDockRow>
          <div className="flex items-center justify-around h-14 px-2">
            <button
              onClick={() => setIncognitoMode(!incognitoMode)}
              className="flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground active:scale-95"
            >
              {incognitoMode ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              <span className="truncate text-10">{t("mobileCards.incognito")}</span>
            </button>

            <button
              onClick={() => window.dispatchEvent(new Event("qui-open-mobile-filters"))}
              aria-label={narrowing.sidebarCount > 0 ? t("mobileCards.filtersActive", { count: narrowing.sidebarCount }) : undefined}
              className="relative flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground active:scale-95"
            >
              <Filter className="h-5 w-5" />
              {narrowing.sidebarCount > 0 && (
                <Badge size="sm" className="absolute top-0.5 left-1/2 ml-1.5">{narrowing.sidebarCount}</Badge>
              )}
              <span className="truncate text-10">{t("filterSidebar.title")}</span>
            </button>

            {!isAllInstancesView && (
              <button
                onClick={() => onAddTorrentModalChange?.(true)}
                className="flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground active:scale-95"
              >
                <Plus className="h-5 w-5" />
                <span className="truncate text-10">{t("mobileCards.add")}</span>
              </button>
            )}

            {supportsTorrentCreation && (
              <button
                onPointerDown={warmTorrentCreator}
                onFocus={warmTorrentCreator}
                onClick={() => {
                  const next = { ...(routeSearch || {}), modal: "create-torrent" }
                  navigateWithSearch({ navigate, search: next, replace: true })
                }}
                className="flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground active:scale-95"
              >
                <FileEdit className="h-5 w-5" />
                <span className="truncate text-10">{t("common:actions.create")}</span>
              </button>
            )}

            {supportsTorrentCreation && (
              <button
                onClick={() => {
                  const next = { ...(routeSearch || {}), modal: "tasks" }
                  navigateWithSearch({ navigate, search: next, replace: true })
                }}
                className="flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-xs font-medium transition-colors min-w-0 flex-1 text-muted-foreground hover:text-foreground active:scale-95 relative"
              >
                <ListTodo className="h-5 w-5" />
                {activeTaskCount > 0 && (
                  <Badge variant="default" className="absolute top-0 right-1 h-4 min-w-4 flex items-center justify-center p-0 text-[9px]">
                    {activeTaskCount}
                  </Badge>
                )}
                <span className="truncate text-10">{t("mobileCards.tasks")}</span>
              </button>
            )}
          </div>
        </PhoneDockRow>
      )}

      <ScrollToTopButton
        scrollContainerRef={parentRef}
        extraBottomBarsRem={selectionBarVisible ? 4 : !selectionMode && isFooterVisible ? 3.5 : 0}
      />
    </div>
  )
}

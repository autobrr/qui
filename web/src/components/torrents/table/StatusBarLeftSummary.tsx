/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CopyGroupingNote } from "@/components/torrents/CopyGroupingNote"
import { LoadingNote } from "@/components/ui/loading-note"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import type { StreamStatus } from "@/hooks/torrent-table/useStreamStatus"
import { cn } from "@/lib/utils"
import { Loader2 } from "lucide-react"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { BusyMark } from "./BusyMark"
import { LoadingTorrents } from "./LoadingTorrents"
import type { StatusBarTier } from "./status-bar-tier"

export interface StatusBarLeftSummaryProps {
  tier: StatusBarTier
  streamStatus: StreamStatus
  effectiveSelectionCount: number
  isAllSelected: boolean
  excludedCount: number
  selectedTotalSize: number
  selectedFormattedSize: string
  isMac: boolean
  isLoading: boolean
  isCachedData: boolean
  isStaleData: boolean
  loadedCount: number
  totalCount: number
  hasLoadedAll: boolean
  safeLoadedRows: number
  rowCount: number
  emptyStateMessage: string
  showsPreviousScope: boolean
  isLoadingMore: boolean
  copyGroupsReady?: boolean
}

export function StatusBarLeftSummary({
  tier,
  streamStatus,
  effectiveSelectionCount,
  isAllSelected,
  excludedCount,
  selectedTotalSize,
  selectedFormattedSize,
  isMac,
  isLoading,
  isCachedData,
  isStaleData,
  loadedCount,
  totalCount,
  hasLoadedAll,
  safeLoadedRows,
  rowCount,
  emptyStateMessage,
  showsPreviousScope,
  isLoadingMore,
  copyGroupsReady,
}: StatusBarLeftSummaryProps) {
  const { t } = useTranslation("torrents")
  const isWide = tier === "wide"
  const isMedium = tier === "medium"
  const isNarrow = tier === "narrow"
  const isFloor = tier === "floor"

  const streamToneStyles = useMemo(() => {
    switch (streamStatus.tone) {
      case "success":
        return { dotClass: "bg-success shadow-[0_0_0_2px] shadow-success/25", textClass: "text-success" }
      case "error":
        return { dotClass: "bg-destructive shadow-[0_0_0_2px] shadow-destructive/20", textClass: "text-destructive" }
      case "warning":
        return { dotClass: "bg-warning shadow-[0_0_0_2px] shadow-warning/25", textClass: "text-warning" }
      default:
        return { dotClass: "bg-muted-foreground/60", textClass: "text-muted-foreground" }
    }
  }, [streamStatus.tone])

  const hasStreamStatusLabel = streamStatus.label.length > 0
  const hasStreamStatusDetails =
    hasStreamStatusLabel || Boolean(streamStatus.message) || Boolean(streamStatus.secondary)

  const selectionText = useMemo(() => {
    const base = isAllSelected && excludedCount === 0
      ? t("statusBar.allSelected")
      : t("statusBar.selected", { count: effectiveSelectionCount })
    return selectedTotalSize > 0 ? `${base} • ${selectedFormattedSize}` : base
  }, [effectiveSelectionCount, excludedCount, isAllSelected, selectedFormattedSize, selectedTotalSize, t])

  const fullCountText = useMemo(() => {
    const base = hasLoadedAll
      ? t("statusBar.torrentCount", { count: loadedCount })
      : t("statusBar.torrentsLoaded", { loaded: loadedCount, total: totalCount })
    if (isWide && hasLoadedAll && safeLoadedRows < rowCount) {
      return `${base} ${t("statusBar.scrollForMore")}`
    }
    return base
  }, [hasLoadedAll, isWide, loadedCount, rowCount, safeLoadedRows, t, totalCount])

  const useCompactCount = !hasLoadedAll && (isNarrow || isFloor)
  const displayCountText = useCompactCount
    ? t("statusBar.loadedRatio", { loaded: loadedCount, total: totalCount })
    : fullCountText

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-xs text-muted-foreground">
      {hasStreamStatusDetails ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              tabIndex={0}
              className="flex min-w-0 shrink items-center gap-1.5 rounded-sm cursor-default text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              role={streamStatus.dotOnly ? "img" : undefined}
              aria-label={streamStatus.dotOnly ? streamStatus.label : undefined}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full transition",
                  streamToneStyles.dotClass,
                  streamStatus.animate && "animate-pulse"
                )}
              />
              {hasStreamStatusLabel && !streamStatus.dotOnly && (
                <span className={cn("min-w-0 truncate opacity-80", streamToneStyles.textClass)}>
                  {streamStatus.label}
                </span>
              )}
              {isWide && streamStatus.dataAge && (
                <span className="shrink-0 opacity-70">· {streamStatus.dataAge}</span>
              )}
            </div>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-xs">
            <div className="space-y-1">
              {hasStreamStatusLabel && <p className="font-medium">{streamStatus.label}</p>}
              {streamStatus.message && <p>{streamStatus.message}</p>}
              {streamStatus.secondary && <p className="text-muted-foreground">{streamStatus.secondary}</p>}
            </div>
          </TooltipContent>
        </Tooltip>
      ) : (
        <div className="flex shrink-0 items-center cursor-default text-xs">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full transition",
              streamToneStyles.dotClass,
              streamStatus.animate && "animate-pulse"
            )}
          />
        </div>
      )}

      <div className="flex min-w-0 items-center gap-1.5">
        {effectiveSelectionCount > 0 ? (
          <>
            <TruncatedText className="min-w-0">{selectionText}</TruncatedText>
            {isWide && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className="shrink-0 text-xs opacity-70 cursor-help rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {t("statusBar.selectionShortcuts")}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  <div className="text-xs">
                    <div>{t("statusBar.shiftClick")}</div>
                    <div>{t("statusBar.ctrlClick", { modifier: isMac ? "Cmd" : "Ctrl" })}</div>
                  </div>
                </TooltipContent>
              </Tooltip>
            )}
          </>
        ) : isLoading && !isCachedData && !isStaleData && loadedCount === 0 ? (
          <LoadingTorrents spinner />
        ) : totalCount === 0 ? (
          <TruncatedText className="min-w-0">{emptyStateMessage}</TruncatedText>
        ) : (
          <>
            <TruncatedText className="min-w-0" tooltipContent={useCompactCount ? fullCountText : undefined}>
              {displayCountText}
            </TruncatedText>
            {(showsPreviousScope || isLoadingMore) && <BusyMark />}
            {isLoadingMore && <span className="sr-only">{t("statusBar.loadingMore")}</span>}
          </>
        )}
      </div>

      {copyGroupsReady === false && (
        isWide || isMedium ? (
          <CopyGroupingNote className="flex shrink-0" dim />
        ) : (
          <LoadingNote className="flex shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  tabIndex={0}
                  aria-label={t("copyGroups.grouping")}
                  className="inline-flex shrink-0 items-center opacity-70 rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
                  <span className="sr-only">{t("copyGroups.grouping")}</span>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("copyGroups.grouping")}</TooltipContent>
            </Tooltip>
          </LoadingNote>
        )
      )}
    </div>
  )
}

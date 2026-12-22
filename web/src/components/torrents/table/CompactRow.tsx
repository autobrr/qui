/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import type { IncognitoView } from "@/lib/incognito"
import { formatSpeedWithUnit } from "@/lib/speedUnits"
import { getRowBackgroundClass, getStatusBadgeProps } from "@/lib/torrent-table/row-display"
import { themeArea } from "@/lib/theme-areas"
import { resolveShownTracker, type TrackerCustomizationLookup } from "@/lib/tracker-customizations"
import { resolveTrackerIconSrc } from "@/lib/tracker-icons"
import { cn, formatBytes, getRatioColor } from "@/lib/utils"
import type { Torrent } from "@/types"
import { CheckIcon, Folder, Tag } from "lucide-react"
import { useMemo, type ReactNode, type Ref } from "react"
import { useTranslation } from "react-i18next"
import { ScheduledDeleteMark } from "../ScheduledDeleteMark"
import { BusyMark } from "./BusyMark"
import { CellText } from "./CellText"
import { TrackerIcon } from "./TrackerIcon"

const COMPACT_CHECKBOX_CLASS =
  "peer border-input dark:bg-input/30 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary data-[state=checked]:border-primary hover:border-muted-foreground/50 dark:hover:border-muted-foreground/50 focus-visible:border-ring focus-visible:ring-ring/50 h-4 w-4 shrink-0 rounded-sm border shadow-xs outline-none focus-visible:ring-2 cursor-pointer flex items-center justify-center"

interface CompactRowProps {
  ref?: Ref<HTMLDivElement>
  torrent: Torrent
  displayTorrent?: Torrent
  groupPill?: ReactNode
  groupAccentClass?: string
  rowId: string
  rowIndex: number
  isSelected: boolean
  isRowSelected: boolean
  isBusy?: boolean
  showCheckbox: boolean
  onClick: (e: React.MouseEvent) => void
  onContextMenu: () => void
  onPointerDown: (event: React.PointerEvent) => void
  onCheckboxPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  onCheckboxChange: (torrent: Torrent, rowId: string, checked: boolean) => void
  incognito: IncognitoView
  speedUnit: "bytes" | "bits"
  supportsTrackerHealth: boolean
  trackerIcons?: Record<string, string>
  trackerCustomizationLookup: TrackerCustomizationLookup
  style: React.CSSProperties
}

export function CompactRow({
  ref,
  torrent: rowTorrent,
  displayTorrent: torrent = rowTorrent,
  groupPill,
  groupAccentClass,
  rowId,
  rowIndex,
  isSelected,
  isRowSelected,
  isBusy = false,
  showCheckbox,
  onClick,
  onContextMenu,
  onPointerDown,
  onCheckboxPointerDown,
  onCheckboxChange,
  incognito,
  speedUnit,
  supportsTrackerHealth,
  trackerIcons,
  trackerCustomizationLookup,
  style,
}: CompactRowProps) {
  const { t } = useTranslation("torrents")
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
  const trackerHost = trackerDisplayInfo.host
  const trackerLabel = trackerDisplayInfo.displayName || ""
  const trackerIconSrc = resolveTrackerIconSrc(trackerIcons, trackerDisplayInfo.primaryDomain, trackerHost)
  const trackerTitle = trackerDisplayInfo.isCustomized ? `${trackerDisplayInfo.displayName} (${trackerHost})` : trackerHost

  return (
    <div
      ref={ref}
      {...themeArea("torrent-row")}
      className={cn(
        "relative flex flex-col gap-1 px-3 py-2 cursor-pointer hover:bg-accent/40 overflow-hidden",
        groupAccentClass,
        getRowBackgroundClass(isRowSelected, isSelected, rowIndex)
      )}
      style={style}
      aria-busy={isBusy || undefined}
      onClick={(e) => onClick(e)}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
    >
      {torrent.progress < 1 && (
        <div
          className="absolute inset-0 -z-10 origin-left bg-primary/10"
          style={{
            transform: `scaleX(${Math.min(1, Math.max(0, torrent.progress))})`,
          }}
          aria-hidden="true"
        />
      )}
      <div className="flex items-center gap-2">
        {showCheckbox && (
          <div
            className="flex items-center justify-center flex-shrink-0"
            data-slot="checkbox"
            onPointerDown={onCheckboxPointerDown}
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={isRowSelected}
              aria-label={t("tableColumns.selectAll")}
              data-state={isRowSelected ? "checked" : "unchecked"}
              data-slot="checkbox"
              className={COMPACT_CHECKBOX_CLASS}
              onClick={(e) => {
                e.stopPropagation()
                onCheckboxChange(rowTorrent, rowId, !isRowSelected)
              }}
            >
              {isRowSelected ? <CheckIcon className="size-3.5" aria-hidden="true" /> : null}
            </button>
          </div>
        )}
        <div className="flex items-center gap-1 flex-shrink-0">
          <TrackerIcon
            title={trackerTitle}
            fallback={trackerHost ? trackerHost.charAt(0).toUpperCase() : "?"}
            src={trackerIconSrc}
            size="sm"
          />
          {trackerLabel && (
            <span className="text-xs text-muted-foreground whitespace-nowrap">
              {trackerLabel}
            </span>
          )}
        </div>
        <ScheduledDeleteMark torrent={rowTorrent} />
        <h3 className="flex-1 font-medium text-sm min-w-0">
          <CellText className="block">{displayName}</CellText>
        </h3>
        {isBusy && <BusyMark />}
        {groupPill}
        <Badge variant={statusBadgeVariant} className={cn("flex-shrink-0", statusBadgeClass)}>
          {statusBadgeLabel}
        </Badge>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">
          {formatBytes(torrent.downloaded)} / {formatBytes(torrent.size)}
        </span>
        <div className="flex items-center gap-1">
          <span className="text-muted-foreground">{t("mobileCards.ratio")}</span>
          <span
            className="font-medium"
            style={{ color: getRatioColor(displayRatio) }}
          >
            {displayRatio === -1 ? "∞" : displayRatio.toFixed(2)}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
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

        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="text-muted-foreground">
            {torrent.progress >= 0.99 && torrent.progress < 1 ? (
              (Math.floor(torrent.progress * 1000) / 10).toFixed(1)
            ) : (
              Math.round(torrent.progress * 100)
            )}%
          </span>
          {(torrent.dlspeed > 0 || torrent.upspeed > 0) && (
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
      </div>
    </div>
  )
}

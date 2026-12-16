/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DisplayProfileChip } from "@/components/display-profiles/DisplayProfileChip"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { formatSpeedWithUnit, type SpeedUnit } from "@/lib/speedUnits"
import { keepToastsAbove } from "@/lib/toast-clearance"
import { unitLabel } from "@/lib/unit-format"
import { cn, formatBytes, formatBytesOrFallback } from "@/lib/utils"
import type { ServerState } from "@/types"
import {
  ArrowUpDown,
  Ban,
  BrickWallFire,
  ChevronDown,
  ChevronUp,
  EthernetPort,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  LayoutGrid,
  Loader2,
  Rabbit,
  RefreshCcw,
  Rows3,
  Table as TableIcon,
  Turtle
} from "lucide-react"
import { Fragment, memo, type ReactNode, useCallback, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { StatusBarLeftSummary, type StatusBarLeftSummaryProps } from "./StatusBarLeftSummary"
import { StatusBarOverflowPopover } from "./StatusBarOverflowPopover"
import { resolveStatusBarTier, STATUS_BAR_FALLBACK_WIDTH, type StatusBarTier } from "./status-bar-tier"

function useStatusBarTier(element: HTMLElement | null): StatusBarTier {
  const subscribe = useCallback((onChange: () => void) => {
    if (!element || typeof ResizeObserver === "undefined") return () => {}
    const observer = new ResizeObserver(onChange)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  const getSnapshot = useCallback(() => {
    if (!element) return resolveStatusBarTier(STATUS_BAR_FALLBACK_WIDTH)
    const width = Math.round(element.getBoundingClientRect().width)
    return resolveStatusBarTier(width > 0 ? width : STATUS_BAR_FALLBACK_WIDTH)
  }, [element])

  return useSyncExternalStore(subscribe, getSnapshot, () => resolveStatusBarTier(STATUS_BAR_FALLBACK_WIDTH))
}

const ExternalIPAddress = memo(
  ({ address, incognitoMode, label }: { address?: string | null; incognitoMode: boolean; label: string }) => {
    const { t } = useTranslation("torrents")
    if (!address) return null

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            variant="outline"
            size="sm"
            tabIndex={0}
            aria-label={`${t("statusBar.external")} ${label}`}
          >
            <EthernetPort className="text-muted-foreground" aria-hidden="true" />
            <span>{label}</span>
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          <p className="font-mono text-xs">
            <span {...(incognitoMode && { style: { filter: "blur(4px)" } })}>{address}</span>
          </p>
        </TooltipContent>
      </Tooltip>
    )
  },
  (prev, next) =>
    prev.address === next.address &&
    prev.incognitoMode === next.incognitoMode &&
    prev.label === next.label
)

export interface TorrentTableStatusBarProps extends Omit<StatusBarLeftSummaryProps, "tier"> {
  footerSpeeds: {
    downloadSpeed: number
    downloadData: number
    uploadSpeed: number
    uploadData: number
  }
  speedUnit: SpeedUnit
  onSpeedUnitChange: (unit: SpeedUnit) => void
  isAllInstancesView: boolean
  isAltSpeedKnown: boolean
  altSpeedEnabled: boolean
  isTogglingAltSpeed: boolean
  onToggleAltSpeedLimits: () => void
  reannounceEnabled: boolean
  onOpenReannounceSettings: () => void
  desktopViewMode: ViewMode
  onCycleViewMode: () => void
  onSelectViewMode: (mode: ViewMode) => void
  incognitoMode: boolean
  onIncognitoModeChange: (enabled: boolean) => void
  effectiveServerState: ServerState | null
  listenPort?: number | null
}

export function TorrentTableStatusBar({
  footerSpeeds,
  speedUnit,
  onSpeedUnitChange,
  isAllInstancesView,
  isAltSpeedKnown,
  altSpeedEnabled,
  isTogglingAltSpeed,
  onToggleAltSpeedLimits,
  reannounceEnabled,
  onOpenReannounceSettings,
  desktopViewMode,
  onCycleViewMode,
  onSelectViewMode,
  incognitoMode,
  onIncognitoModeChange,
  effectiveServerState,
  listenPort,
  ...leftProps
}: TorrentTableStatusBarProps) {
  const { t } = useTranslation("torrents")
  const [barElement, setBarElement] = useState<HTMLDivElement | null>(null)

  const barRef = useCallback((node: HTMLDivElement | null) => {
    setBarElement(node)
    return keepToastsAbove(node)
  }, [])

  const tier = useStatusBarTier(barElement)
  const isWide = tier === "wide"
  const isMedium = tier === "medium"
  const isNarrow = tier === "narrow"
  const isFloor = tier === "floor"
  const showOverflow = isNarrow || isFloor

  const AltSpeedIcon = altSpeedEnabled ? Turtle : Rabbit
  const altSpeedIconClass = isAltSpeedKnown
    ? altSpeedEnabled ? "text-destructive" : "text-success"
    : "text-muted-foreground"
  const altSpeedTooltip = isAltSpeedKnown
    ? altSpeedEnabled ? t("statusBar.altSpeedOn") : t("statusBar.altSpeedOff")
    : t("statusBar.altSpeedUnknown")
  const altSpeedAriaLabel = isAltSpeedKnown
    ? altSpeedEnabled ? t("statusBar.disableAltSpeed") : t("statusBar.enableAltSpeed")
    : t("statusBar.altSpeedUnknown")

  const normalizedConnection = (effectiveServerState?.connection_status ?? "").trim().toLowerCase()
  const formattedConnection = normalizedConnection.replace(/_/g, " ")
  const connectionDisplay = formattedConnection.replace(/\b\w/g, (char: string) => char.toUpperCase())
  const hasConnection = Boolean(formattedConnection)
  const isConnectable = normalizedConnection === "connected"
  const isFirewalled = normalizedConnection === "firewalled"
  const ConnectionIcon = isConnectable ? Globe : isFirewalled ? BrickWallFire : hasConnection ? Ban : Globe
  const connectionTooltip = hasConnection
    ? `${isConnectable ? t("statusBar.connectionConnectable") : connectionDisplay}${listenPort ? `. ${t("statusBar.connectionPort", { port: listenPort })}` : ""}`
    : t("statusBar.connectionUnknown")
  const connectionIconClass = hasConnection
    ? isConnectable ? "text-success" : isFirewalled ? "text-warning" : "text-destructive"
    : "text-muted-foreground"
  const connectionAriaLabel = hasConnection
    ? t("statusBar.connectionAriaLabel", { status: connectionDisplay || formattedConnection })
    : t("statusBar.connectionAriaLabelUnknown")

  const externalV4 = effectiveServerState?.last_external_address_v4
  const externalV6 = effectiveServerState?.last_external_address_v6
  const formattedFreeSpace = effectiveServerState?.free_space_on_disk !== undefined
    ? formatBytesOrFallback(effectiveServerState.free_space_on_disk, t("common:status.unknown"))
    : null

  const downloadSpeedText = formatSpeedWithUnit(footerSpeeds.downloadSpeed, speedUnit)
  const downloadDataText = formatBytes(footerSpeeds.downloadData)
  const uploadSpeedText = formatSpeedWithUnit(footerSpeeds.uploadSpeed, speedUnit)
  const uploadDataText = formatBytes(footerSpeeds.uploadData)
  const speedUnitDisplay = speedUnit === "bytes" ? unitLabel("MiB", true) : unitLabel("Mb", true)
  const speedUnitSwitchLabel = speedUnit === "bytes" ? t("statusBar.switchToBits") : t("statusBar.switchToBytes")

  const viewModeLabel = desktopViewMode === "normal"
    ? t("statusBar.viewModes.table")
    : desktopViewMode === "dense"
      ? t("statusBar.viewModes.dense")
      : t("statusBar.viewModes.stacked")
  const viewModeAriaLabel = t("statusBar.viewModeAriaLabel", { mode: viewModeLabel })
  const incognitoLabel = incognitoMode ? t("statusBar.incognitoOn") : t("statusBar.incognitoOff")

  const showSessionTotals = isWide
  const showInlineUnit = isWide || isMedium
  const showInlineReannounce = reannounceEnabled && (isWide || isMedium)
  const showInlineViewMode = isWide || isMedium
  const showInlineDisk = Boolean(formattedFreeSpace) && (isWide || isMedium)
  const showInlineIPBadges = isWide

  const speedReadout = (
    <span
      tabIndex={showSessionTotals ? undefined : 0}
      className={cn(
        "inline-flex items-center gap-2 rounded-sm",
        !showSessionTotals && "cursor-default focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      )}
    >
      <span className="inline-flex items-center gap-1">
        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className={cn("font-medium text-foreground tabular-nums", isNarrow ? "min-w-[7ch]" : "min-w-[8.5ch]")}>
          {downloadSpeedText}
        </span>
        {showSessionTotals && (
          <span className="font-medium text-muted-foreground tabular-nums">({downloadDataText})</span>
        )}
      </span>
      <span className="inline-flex items-center gap-1">
        <ChevronUp className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className={cn("font-medium text-foreground tabular-nums", isNarrow ? "min-w-[7ch]" : "min-w-[8.5ch]")}>
          {uploadSpeedText}
        </span>
        {showSessionTotals && (
          <span className="font-medium text-muted-foreground tabular-nums">({uploadDataText})</span>
        )}
      </span>
    </span>
  )

  const rightGroups: { key: string; content: ReactNode }[] = []

  if (!isFloor) {
    rightGroups.push({
      key: "speeds",
      content: (
        <div className="flex items-center gap-1.5">
          {showSessionTotals ? speedReadout : (
            <Tooltip>
              <TooltipTrigger asChild>{speedReadout}</TooltipTrigger>
              <TooltipContent className="text-xs">
                <div className="space-y-1 tabular-nums">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">{t("statusBar.sessionDownload")}</span>
                    <span className="font-medium">{downloadDataText}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">{t("statusBar.sessionUpload")}</span>
                    <span className="font-medium">{uploadDataText}</span>
                  </div>
                </div>
              </TooltipContent>
            </Tooltip>
          )}
          {showInlineUnit && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => onSpeedUnitChange(speedUnit === "bytes" ? "bits" : "bytes")}
                  aria-label={speedUnitSwitchLabel}
                  className="h-6 shrink-0"
                >
                  <ArrowUpDown className="size-3" aria-hidden="true" />
                  <span>{speedUnitDisplay}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{speedUnitSwitchLabel}</TooltipContent>
            </Tooltip>
          )}
          {!isAllInstancesView && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onToggleAltSpeedLimits}
                  disabled={isTogglingAltSpeed}
                  aria-pressed={isAltSpeedKnown ? altSpeedEnabled : undefined}
                  aria-label={altSpeedAriaLabel}
                  className="h-6 w-6 shrink-0"
                >
                  {isTogglingAltSpeed ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <AltSpeedIcon className={cn("size-3", altSpeedIconClass)} />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{altSpeedTooltip}</TooltipContent>
            </Tooltip>
          )}
          {showInlineReannounce && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("statusBar.reannounceEnabled")}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onOpenReannounceSettings()
                  }}
                  className="h-6 w-6 shrink-0"
                >
                  <RefreshCcw className="size-3 text-success" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("statusBar.reannounceEnabled")}</TooltipContent>
            </Tooltip>
          )}
        </div>
      ),
    })
  }

  rightGroups.push({
    key: "display",
    content: (
      <div className="flex items-center gap-1">
        <DisplayProfileChip compact={!isWide} />
        {showInlineViewMode && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={onCycleViewMode}
                aria-label={viewModeAriaLabel}
                className="h-6 w-6 shrink-0"
              >
                {desktopViewMode === "normal" ? (
                  <TableIcon className="size-3" />
                ) : desktopViewMode === "dense" ? (
                  <Rows3 className="size-3" />
                ) : (
                  <LayoutGrid className="size-3" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{viewModeAriaLabel}</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={incognitoMode ? "secondary" : "ghost"}
              size="icon"
              onClick={() => onIncognitoModeChange(!incognitoMode)}
              aria-label={incognitoLabel}
              aria-pressed={incognitoMode}
              className="h-6 w-6 shrink-0"
            >
              {incognitoMode ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{incognitoLabel}</TooltipContent>
        </Tooltip>
      </div>
    ),
  })

  if (showInlineDisk && formattedFreeSpace) {
    rightGroups.push({
      key: "disk",
      content: (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="flex h-6 shrink-0 items-center rounded-sm px-1 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <HardDrive aria-hidden="true" className="mr-1 h-3 w-3 shrink-0" />
              <span className="font-medium tabular-nums">{formattedFreeSpace}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent>{t("statusBar.freeSpace")}</TooltipContent>
        </Tooltip>
      ),
    })
  }

  rightGroups.push({
    key: "network",
    content: (
      <div className="flex items-center gap-1">
        {showInlineIPBadges && (
          <>
            <ExternalIPAddress address={externalV4} incognitoMode={incognitoMode} label="IPv4" />
            <ExternalIPAddress address={externalV6} incognitoMode={incognitoMode} label="IPv6" />
          </>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              aria-label={connectionAriaLabel}
              className={cn(
                "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent",
                "text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                connectionIconClass
              )}
            >
              <ConnectionIcon className="h-3 w-3" aria-hidden="true" />
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-[240px]">
            <div className="space-y-1 text-xs">
              <p>{connectionTooltip}</p>
              {!showInlineIPBadges && externalV4 && (
                <p className="font-mono text-muted-foreground">
                  {t("statusBar.external")} IPv4{" "}
                  <span {...(incognitoMode && { style: { filter: "blur(4px)" } })}>{externalV4}</span>
                </p>
              )}
              {!showInlineIPBadges && externalV6 && (
                <p className="font-mono text-muted-foreground">
                  {t("statusBar.external")} IPv6{" "}
                  <span {...(incognitoMode && { style: { filter: "blur(4px)" } })}>{externalV6}</span>
                </p>
              )}
            </div>
          </TooltipContent>
        </Tooltip>
        {showOverflow && (
          <StatusBarOverflowPopover
            isFloor={isFloor}
            downloadSpeedText={downloadSpeedText}
            downloadDataText={downloadDataText}
            uploadSpeedText={uploadSpeedText}
            uploadDataText={uploadDataText}
            formattedFreeSpace={formattedFreeSpace}
            externalV4={externalV4}
            externalV6={externalV6}
            incognitoMode={incognitoMode}
            effectiveSelectionCount={leftProps.effectiveSelectionCount}
            isMac={leftProps.isMac}
            speedUnit={speedUnit}
            speedUnitDisplay={speedUnitDisplay}
            speedUnitSwitchLabel={speedUnitSwitchLabel}
            onSpeedUnitChange={onSpeedUnitChange}
            isAllInstancesView={isAllInstancesView}
            isAltSpeedKnown={isAltSpeedKnown}
            altSpeedEnabled={altSpeedEnabled}
            altSpeedTooltip={altSpeedTooltip}
            altSpeedAriaLabel={altSpeedAriaLabel}
            altSpeedIconClass={altSpeedIconClass}
            isTogglingAltSpeed={isTogglingAltSpeed}
            onToggleAltSpeedLimits={onToggleAltSpeedLimits}
            desktopViewMode={desktopViewMode}
            onSelectViewMode={onSelectViewMode}
            reannounceEnabled={reannounceEnabled}
            onOpenReannounceSettings={onOpenReannounceSettings}
          />
        )}
      </div>
    ),
  })

  return (
    <div
      ref={barRef}
      data-status-bar-tier={tier}
      className="flex h-8 flex-shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-clip border-t px-2 whitespace-nowrap select-none"
    >
      <StatusBarLeftSummary tier={tier} {...leftProps} />
      <div className="flex shrink-0 flex-nowrap items-center gap-1 text-xs text-muted-foreground">
        {rightGroups.map((group, index) => (
          <Fragment key={group.key}>
            {index > 0 && <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border" />}
            {group.content}
          </Fragment>
        ))}
      </div>
    </div>
  )
}

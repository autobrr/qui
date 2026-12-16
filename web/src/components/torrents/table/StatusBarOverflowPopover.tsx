/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { ViewMode } from "@/hooks/usePersistedCompactViewState"
import { useClientSettingsSettled } from "@/lib/client-settings"
import type { SpeedUnit } from "@/lib/speedUnits"
import { cn } from "@/lib/utils"
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  EthernetPort,
  HardDrive,
  Loader2,
  Rabbit,
  RefreshCcw,
  Turtle
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import type { StatusBarTier } from "./status-bar-tier"

const DESKTOP_VIEW_MODE_OPTIONS = [
  { mode: "normal", labelKey: "statusBar.viewModes.table" },
  { mode: "dense", labelKey: "statusBar.viewModes.dense" },
  { mode: "compact", labelKey: "statusBar.viewModes.stacked" },
] as const satisfies readonly { mode: ViewMode; labelKey: string }[]

export interface StatusBarOverflowPopoverProps {
  tier: Exclude<StatusBarTier, "wide">
  downloadSpeedText: string
  downloadDataText: string
  uploadSpeedText: string
  uploadDataText: string
  formattedFreeSpace: string | null
  externalV4?: string | null
  externalV6?: string | null
  incognitoMode: boolean
  effectiveSelectionCount: number
  isMac: boolean
  speedUnit: SpeedUnit
  speedUnitDisplay: string
  speedUnitSwitchLabel: string
  onSpeedUnitChange: (unit: SpeedUnit) => void
  isAllInstancesView: boolean
  isAltSpeedKnown: boolean
  altSpeedEnabled: boolean
  altSpeedTooltip: string
  altSpeedAriaLabel: string
  altSpeedIconClass: string
  isTogglingAltSpeed: boolean
  onToggleAltSpeedLimits: () => void
  desktopViewMode: ViewMode
  onSelectViewMode: (mode: ViewMode) => void
  reannounceEnabled: boolean
  onOpenReannounceSettings: () => void
}

export function StatusBarOverflowPopover({
  tier,
  downloadSpeedText,
  downloadDataText,
  uploadSpeedText,
  uploadDataText,
  formattedFreeSpace,
  externalV4,
  externalV6,
  incognitoMode,
  effectiveSelectionCount,
  isMac,
  speedUnit,
  speedUnitDisplay,
  speedUnitSwitchLabel,
  onSpeedUnitChange,
  isAllInstancesView,
  isAltSpeedKnown,
  altSpeedEnabled,
  altSpeedTooltip,
  altSpeedAriaLabel,
  altSpeedIconClass,
  isTogglingAltSpeed,
  onToggleAltSpeedLimits,
  desktopViewMode,
  onSelectViewMode,
  reannounceEnabled,
  onOpenReannounceSettings,
}: StatusBarOverflowPopoverProps) {
  const { t } = useTranslation("torrents")
  const [open, setOpen] = useState(false)
  const settingsSettled = useClientSettingsSettled()
  const AltSpeedIcon = altSpeedEnabled ? Turtle : Rabbit
  const isFloor = tier === "floor"
  const showCollapsedControls = tier === "narrow" || tier === "floor"

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant={open ? "secondary" : "ghost"}
              size="icon"
              aria-label={t("statusBar.moreControls")}
              className="h-6 w-6 shrink-0"
            >
              <Ellipsis className="size-3.5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        {!open && <TooltipContent>{t("statusBar.moreControls")}</TooltipContent>}
      </Tooltip>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-64 p-2.5 text-xs">
        <div className="space-y-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t("statusBar.sessionDownload")}
              </span>
              <span className="font-medium">
                {isFloor ? (
                  <>
                    {downloadSpeedText} <span className="text-muted-foreground">({downloadDataText})</span>
                  </>
                ) : downloadDataText}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <ChevronUp className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t("statusBar.sessionUpload")}
              </span>
              <span className="font-medium">
                {isFloor ? (
                  <>
                    {uploadSpeedText} <span className="text-muted-foreground">({uploadDataText})</span>
                  </>
                ) : uploadDataText}
              </span>
            </div>
            {showCollapsedControls && formattedFreeSpace && (
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <HardDrive className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {t("statusBar.freeSpace")}
                </span>
                <span className="font-medium">{formattedFreeSpace}</span>
              </div>
            )}
            {externalV4 && (
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <EthernetPort className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {t("statusBar.external")} IPv4
                </span>
                <span className="font-mono" {...(incognitoMode && { style: { filter: "blur(4px)" } })}>
                  {externalV4}
                </span>
              </div>
            )}
            {externalV6 && (
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <EthernetPort className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {t("statusBar.external")} IPv6
                </span>
                <span className="truncate font-mono" {...(incognitoMode && { style: { filter: "blur(4px)" } })}>
                  {externalV6}
                </span>
              </div>
            )}
            {effectiveSelectionCount > 0 && (
              <div className="rounded-md bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground">
                <div>{t("statusBar.shiftClick")}</div>
                <div>{t("statusBar.ctrlClick", { modifier: isMac ? "Cmd" : "Ctrl" })}</div>
              </div>
            )}
          </div>

          {showCollapsedControls && (
            <div className="border-t pt-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <ArrowUpDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {t("statusBar.speedUnit")}
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onSpeedUnitChange(speedUnit === "bytes" ? "bits" : "bytes")}
                  aria-label={speedUnitSwitchLabel}
                  className="h-6"
                >
                  {speedUnitDisplay}
                </Button>
              </div>

              {isFloor && !isAllInstancesView && (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <AltSpeedIcon className={cn("h-3 w-3 shrink-0", altSpeedIconClass)} aria-hidden="true" />
                    {altSpeedTooltip}
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={isTogglingAltSpeed}
                    aria-pressed={isAltSpeedKnown ? altSpeedEnabled : undefined}
                    aria-label={altSpeedAriaLabel}
                    onClick={onToggleAltSpeedLimits}
                    className="h-6"
                  >
                    {isTogglingAltSpeed ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : isAltSpeedKnown ? (
                      altSpeedEnabled ? t("common:incognito.on") : t("common:incognito.off")
                    ) : (
                      t("common:status.unknown")
                    )}
                  </Button>
                </div>
              )}

              <div className="space-y-1">
                <div className="text-xs font-medium text-muted-foreground">
                  {t("filterSidebar.viewMode")}
                </div>
                <div role="group" aria-label={t("filterSidebar.viewMode")} className="grid grid-cols-3 gap-1">
                  {DESKTOP_VIEW_MODE_OPTIONS.map(({ mode, labelKey }) => {
                    const active = desktopViewMode === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        disabled={!settingsSettled}
                        aria-pressed={active}
                        onClick={() => {
                          if (!active) onSelectViewMode(mode)
                        }}
                        className={cn(
                          "rounded-md border px-2 py-1 text-center text-xs transition-colors disabled:pointer-events-none disabled:opacity-50",
                          active
                            ? "border-primary/50 bg-primary/10 font-medium text-foreground"
                            : "border-transparent text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
                        )}
                      >
                        {t(labelKey)}
                      </button>
                    )
                  })}
                </div>
              </div>

              {reannounceEnabled && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setOpen(false)
                    onOpenReannounceSettings()
                  }}
                  className="w-full justify-start"
                >
                  <RefreshCcw className="size-3 shrink-0 text-success" aria-hidden="true" />
                  <span className="truncate">{t("statusBar.reannounceEnabled")}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { usePointedLayer, usePointLayer } from "@/components/dashboard/pointed-layer"
import { StreamChart, type StreamChartProps } from "@/components/dashboard/StreamChart"
import { ChartPlaceholder } from "@/components/kit/Placeholder"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { DashboardChartView } from "@/hooks/useDashboardChartView"
import type { DateTimePreferences } from "@/hooks/usePersistedDateTimePreferences"
import type { DashboardChartHeight } from "@/lib/dashboard-layout"
import { LIVE_SLOTS, type ChartLayer, type DayChart } from "@/lib/dashboard-overview"
import { formatCalendarDay } from "@/lib/dateTimeUtils"
import { formatSpeedWithUnit, useSpeedUnits } from "@/lib/speedUnits"
import { themeArea } from "@/lib/theme-areas"
import { cn } from "@/lib/utils"
import { ArrowDown, ArrowUp } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

function PointedChart(props: StreamChartProps) {
  return <StreamChart {...props} pointed={usePointedLayer()} onPoint={usePointLayer()} />
}

function SpeedPlaceholder() {
  return <Skeleton className="my-1 h-7 w-28 lg:h-8" />
}

function CaptionPlaceholder() {
  return <Skeleton className="mt-0.5 h-3 w-40" />
}

const CHART_HEIGHT_CLASSES: Record<DashboardChartHeight, string> = {
  compact: "h-28 lg:h-32",
  standard: "h-36 lg:h-56",
  tall: "h-56 lg:h-80",
}

export interface SpeedChartCardProps {
  range: DashboardChartView
  onRangeChange: (value: DashboardChartView) => void
  noHistory: boolean
  settingsLoaded: boolean
  livePending: boolean
  chartError?: Error | null
  dayChart?: DayChart
  liveLayers: ChartLayer[]
  prefetchLive: () => void
  hours: { start: number; gapSeconds: number }[]
  axis: string[] | false
  totalUp: number
  totalDown: number
  upCaption?: string
  downCaption?: string
  peakUp?: string
  peakDown?: string
  waiting: boolean
  partialSince?: Date
  preferences: DateTimePreferences
  chartHeight: DashboardChartHeight
  className?: string
}

export function SpeedChartCard({
  range,
  onRangeChange,
  noHistory,
  settingsLoaded,
  livePending,
  chartError,
  dayChart,
  liveLayers,
  prefetchLive,
  hours,
  axis,
  totalUp,
  totalDown,
  upCaption,
  downCaption,
  peakUp,
  peakDown,
  waiting,
  partialSince,
  preferences,
  chartHeight,
  className,
}: SpeedChartCardProps) {
  const { t } = useTranslation("dashboard")
  const [unit] = useSpeedUnits()
  const heightClass = CHART_HEIGHT_CLASSES[chartHeight]
  const placeholder = <ChartPlaceholder className={cn("px-4 @[44rem]:px-6", heightClass)} />

  let chart: ReactNode
  if (!settingsLoaded || (range === "live" && !chartError && livePending)) {
    chart = placeholder
  } else if (range === "live" && !chartError) {
    chart = <PointedChart layers={liveLayers} kind="areas" slots={LIVE_SLOTS} label={t("stream.liveLabel")} className={heightClass} />
  } else if (range === "day" && dayChart) {
    chart = <PointedChart layers={dayChart.layers} kind="bars" gaps={hours.map(hour => hour.gapSeconds)} label={t("stream.dayLabel")} className={heightClass} />
  } else if (chartError) {
    chart = (
      <div className={cn("flex items-center justify-center text-sm", heightClass)}>
        <span className="text-destructive">{t("stream.loadError", { message: chartError.message })}</span>
      </div>
    )
  } else {
    chart = placeholder
  }

  const dayTrigger = <TabsTrigger value="day" disabled={noHistory || !settingsLoaded} className="px-2.5 text-xs">{t("stream.day")}</TabsTrigger>

  return (
    <Card {...themeArea("dashboard-card")} className={cn("@container gap-0 overflow-hidden py-0", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-2 @[44rem]:px-6">
        <div className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-2 @[40rem]:gap-x-10">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-2xl font-semibold tabular-nums tracking-tight @[36rem]:text-3xl @[52rem]:text-4xl" aria-label={t("stream.uploadSpeed")}>
              <ArrowUp className="size-5 shrink-0 text-muted-foreground @[52rem]:size-6" aria-hidden="true" />
              {waiting ? <SpeedPlaceholder /> : formatSpeedWithUnit(totalUp, unit)}
            </div>
            <div className="line-clamp-2 min-h-4 text-xs text-muted-foreground lg:line-clamp-1">
              {waiting && range === "live" ? <CaptionPlaceholder /> : <><span data-testid="upload-caption">{upCaption}</span>{peakUp && <> · <span>{peakUp}</span></>}</>}
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-2xl font-semibold tabular-nums tracking-tight @[36rem]:text-3xl @[52rem]:text-4xl" aria-label={t("stream.downloadSpeed")}>
              <ArrowDown className="size-5 shrink-0 text-muted-foreground @[52rem]:size-6" aria-hidden="true" />
              {waiting ? <SpeedPlaceholder /> : formatSpeedWithUnit(totalDown, unit)}
            </div>
            <div className="line-clamp-2 min-h-4 text-xs text-muted-foreground lg:line-clamp-1">
              {waiting && range === "live" ? <CaptionPlaceholder /> : <><span data-testid="download-caption">{downCaption}</span>{peakDown && <> · <span>{peakDown}</span></>}</>}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {range === "day" && partialSince && (
            <Tooltip>
              <TooltipTrigger>
                <Badge variant="warning" size="sm">{t("common:statistics.partial")}</Badge>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{t("common:statistics.partialHelp", { date: formatCalendarDay(partialSince, preferences) })}</TooltipContent>
            </Tooltip>
          )}
          <Tabs value={range} onValueChange={value => onRangeChange(value === "live" ? "live" : "day")}>
            <TabsList className="h-9 lg:h-7">
              {noHistory ? (
                <Tooltip>
                  <TooltipTrigger asChild><span tabIndex={0}>{dayTrigger}</span></TooltipTrigger>
                  <TooltipContent className="max-w-xs">{t("stream.noHistory")}</TooltipContent>
                </Tooltip>
              ) : dayTrigger}
              <TabsTrigger value="live" disabled={!settingsLoaded} className="px-2.5 text-xs" onPointerEnter={prefetchLive} onFocus={prefetchLive}>{t("stream.live")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>
      {chart}
      {axis && (
        <div className="flex justify-between px-4 pt-1 pb-3 text-10 text-muted-foreground tabular-nums @[44rem]:px-6">
          {axis.map((label, index) => <span key={index}>{label}</span>)}
        </div>
      )}
    </Card>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DashboardLayoutBoard } from "@/components/dashboard/DashboardLayoutBoard"
import { InstanceList, type InstanceDay } from "@/components/dashboard/InstanceList"
import { PointedLayerContext, PointLayerContext } from "@/components/dashboard/pointed-layer"
import { Library, NeedsAttention, Storage } from "@/components/dashboard/SidePanels"
import { SpeedChartCard } from "@/components/dashboard/SpeedChartCard"
import { TopTrackerGroups } from "@/components/dashboard/TopTrackerGroups"
import { Card } from "@/components/ui/card"
import { useDashboardChartView, type DashboardChartView } from "@/hooks/useDashboardChartView"
import { useLastDayPeriod } from "@/hooks/useLastDayPeriod"
import { useLiveSamples, usePrefetchLiveSamples } from "@/hooks/useLiveSamples"
import { usePersistedDateTimePreferences } from "@/hooks/usePersistedDateTimePreferences"
import { useTransferHistoryRows, useTransferHistoryStatus } from "@/hooks/useTransferHistoryRows"
import { useClientSettingsSettled } from "@/lib/client-settings"
import type { DashboardCardId, DashboardChartHeight } from "@/lib/dashboard-layout"
import {
  buildDayChart,
  buildLiveLayers,
  instanceHealth,
  instanceIssues,
  instanceLayers,
  isFirewalled,
  isLowDisk,
  layerPeaks,
  reportsFreeSpace,
  trackerGroupShares,
  type DashboardInstanceStats
} from "@/lib/dashboard-overview"
import { formatSpeedWithUnit, useSpeedUnits } from "@/lib/speedUnits"
import { latestRecordingStart, recordedFrom, sumBytes, type StatisticsPeriod } from "@/lib/statistics"
import { chartQuery } from "@/lib/statistics-queries"
import { themeArea } from "@/lib/theme-areas"
import { formatBytes } from "@/lib/utils"
import type { TransferHistoryRow } from "@/types"
import { useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

function PointedLayerProvider({ children }: { children: ReactNode }) {
  const [pointed, setPointed] = useState<number>()
  return (
    <PointLayerContext.Provider value={setPointed}>
      <PointedLayerContext.Provider value={pointed}>{children}</PointedLayerContext.Provider>
    </PointLayerContext.Provider>
  )
}

interface ShownDay {
  period: StatisticsPeriod
  rows: TransferHistoryRow[][]
  instanceIds: number[]
}

export interface DashboardOverviewProps {
  statsData: DashboardInstanceStats[]
  editMode?: boolean
  onEditModeChange?: (editMode: boolean) => void
}

export function DashboardOverview({ statsData, editMode = false, onEditModeChange }: DashboardOverviewProps) {
  const { t, i18n } = useTranslation("dashboard")
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { preferences } = usePersistedDateTimePreferences()
  const hour12 = preferences.timeFormat === "12h"
  const [unit] = useSpeedUnits()

  const statusQuery = useTransferHistoryStatus()
  const statuses = useMemo(() => statusQuery.data ?? [], [statusQuery.data])
  const idsKey = statsData.map(d => d.instance.id).join(",")
  const instanceIds = useMemo(() => idsKey ? idsKey.split(",").map(Number) : [], [idsKey])
  const hasHistory = statuses.some(status => instanceIds.includes(status.instanceId))

  const period = useLastDayPeriod()
  const day = useTransferHistoryRows(hasHistory ? statuses : [], hasHistory ? chartQuery(period) : undefined)
  const [shown, setShown] = useState<ShownDay>()
  if (day.rows && shown?.rows !== day.rows) {
    setShown({ period, rows: day.rows, instanceIds: statuses.map(status => status.instanceId) })
  }
  const failed = statusQuery.error ?? day.error
  const current = failed ? undefined : shown
  const noHistory = statusQuery.isSuccess && (!hasHistory || (current !== undefined && current.rows.every((rows, index) => rows.length === 0 || !instanceIds.includes(current.instanceIds[index]))))

  const dayData = useMemo(() => {
    if (!current?.period.from) return undefined
    const range = { from: current.period.from, to: current.period.to }
    const own = buildDayChart(current.rows, current.instanceIds, new Map(current.instanceIds.map((id, index) => [id, index])), range)
    const days = new Map<number, InstanceDay>(current.instanceIds.map((id, index) => {
      const hours = own.layers.find(layer => layer.layer === index) ?? { layer: index, up: [], down: [] }
      return [id, { ...sumBytes(current.rows[index], false), hours }]
    }))
    const recorded = statuses.filter(status => current.instanceIds.includes(status.instanceId))
    return {
      range,
      days,
      totals: sumBytes(current.rows.flat(), false),
      shares: trackerGroupShares(current.rows.flat()),
      partialSince: recordedFrom(recorded, current.period.from) ? undefined : latestRecordingStart(recorded),
    }
  }, [current, statuses])
  const layerOf = useMemo(() => instanceLayers(instanceIds), [instanceIds])
  const dayChart = useMemo(() => current && dayData && buildDayChart(current.rows, current.instanceIds, layerOf, dayData.range), [current, dayData, layerOf])

  const [chosen, setChosen] = useDashboardChartView()
  const settingsLoaded = useClientSettingsSettled()
  const range: DashboardChartView = noHistory ? "live" : chosen
  const live = useLiveSamples(settingsLoaded && range === "live")
  const prefetchLive = usePrefetchLiveSamples()
  const liveLayers = useMemo(() => live.data && !live.error ? buildLiveLayers(live.data, layerOf) : [], [live.data, live.error, layerOf])

  const waiting = statsData.every(d => instanceHealth(d) === "loading")
  const totalUp = statsData.reduce((sum, d) => sum + (d.stats?.totalUploadSpeed ?? 0), 0)
  const totalDown = statsData.reduce((sum, d) => sum + (d.stats?.totalDownloadSpeed ?? 0), 0)
  const seeding = statsData.reduce((sum, d) => sum + (d.stats?.seeding ?? 0), 0)
  const downloading = statsData.reduce((sum, d) => sum + (d.stats?.downloading ?? 0), 0)
  const peers = statsData.reduce((sum, d) => sum + (d.serverState?.total_peer_connections ?? 0), 0)
  const remaining = statsData.reduce((sum, d) => sum + (d.stats?.totalRemainingSize ?? 0), 0)
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 })
  const timeFormat = useMemo(() => {
    const options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12 }
    try {
      return new Intl.DateTimeFormat(locale, { ...options, timeZone: preferences.timezone })
    } catch {
      return new Intl.DateTimeFormat(locale, options)
    }
  }, [locale, hour12, preferences.timezone])
  const clock = (time: number) => timeFormat.format(time)

  const totals = dayData?.totals
  const upCaption = range === "day"
    ? totals && t("stream.dayUploaded", { size: formatBytes(totals.uploaded), percent: percent.format(totals.uploaded > 0 ? totals.statisticsCrossSeedUploaded / totals.uploaded : 0) })
    : t("stream.liveSeeding", { seeding: seeding.toLocaleString(locale), peers: peers.toLocaleString(locale) })
  const downCaption = range === "day"
    ? totals && t("stream.dayDownloaded", { size: formatBytes(totals.downloaded) })
    : t("stream.liveDownloading", { downloading: downloading.toLocaleString(locale), size: formatBytes(remaining) })

  const hours = dayChart?.hours ?? []
  const shownLayers = !settingsLoaded ? undefined : range === "day" ? dayChart?.layers : liveLayers.length > 0 ? liveLayers : undefined
  const peaks = shownLayers && layerPeaks(shownLayers)
  const peakUp = peaks && (range === "day" ? t("stream.peakHour", { size: formatBytes(peaks.up) }) : t("stream.peakSpeed", { speed: formatSpeedWithUnit(peaks.up, unit) }))
  const peakDown = peaks && (range === "day" ? t("stream.peakHour", { size: formatBytes(peaks.down) }) : t("stream.peakSpeed", { speed: formatSpeedWithUnit(peaks.down, unit) }))
  const axis: string[] | false = range === "day"
    ? hours.length > 0 && [clock(hours[0].start), clock(hours[Math.floor(hours.length / 2)].start), clock(hours[hours.length - 1].start + 3_600_000)]
    : [t("stream.liveStart"), t("stream.now")]

  const hasVisibleCard = (id: DashboardCardId): boolean => {
    if (id === "needs-attention") {
      const offline = statsData.filter(d => instanceHealth(d) === "offline").length
      const lowDisk = statsData.filter(d => instanceHealth(d) === "ok" && isLowDisk(d)).length
      const firewalled = statsData.filter(isFirewalled).length
      const issues = statsData.flatMap(instanceIssues).length
      const loading = statsData.some(d => instanceHealth(d) === "loading")
      return offline + lowDisk + firewalled + issues > 0 || loading
    }
    if (id === "storage") {
      const rows = statsData.filter(d => instanceHealth(d) === "ok" && reportsFreeSpace(d)).length
      const loading = statsData.filter(d => instanceHealth(d) === "loading").length
      return rows + loading > 0
    }
    if (id === "top-trackers") {
      return !noHistory && dayData !== undefined
    }
    return true
  }

  const renderCard = (id: DashboardCardId, chartHeight: DashboardChartHeight): ReactNode => {
    switch (id) {
      case "speed-chart":
        return (
          <SpeedChartCard
            range={range}
            onRangeChange={setChosen}
            noHistory={noHistory}
            settingsLoaded={settingsLoaded}
            livePending={live.isPending}
            chartError={range === "live" ? live.error : failed}
            dayChart={dayChart}
            liveLayers={liveLayers}
            prefetchLive={prefetchLive}
            hours={hours}
            axis={axis}
            totalUp={totalUp}
            totalDown={totalDown}
            upCaption={upCaption}
            downCaption={downCaption}
            peakUp={peakUp}
            peakDown={peakDown}
            waiting={waiting}
            partialSince={dayData?.partialSince}
            preferences={preferences}
            chartHeight={chartHeight}
          />
        )
      case "instances":
        return (
          <Card {...themeArea("dashboard-card")} className="gap-0 overflow-hidden py-0">
            <InstanceList statsData={statsData} layerOf={layerOf} days={noHistory ? undefined : dayData?.days} dayUploaded={dayData?.totals.uploaded} />
          </Card>
        )
      case "top-trackers":
        return !noHistory && dayData ? <TopTrackerGroups shares={dayData.shares} /> : null
      case "needs-attention":
        return hasVisibleCard("needs-attention") ? <NeedsAttention statsData={statsData} /> : null
      case "storage":
        return hasVisibleCard("storage") ? <Storage statsData={statsData} /> : null
      case "library":
        return <Library statsData={statsData} />
    }
  }

  return (
    <PointedLayerProvider>
      <DashboardLayoutBoard
        editMode={editMode}
        onEditModeChange={onEditModeChange}
        hasVisibleCard={hasVisibleCard}
        renderCard={renderCard}
      />
    </PointedLayerProvider>
  )
}

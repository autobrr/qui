/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Page } from "@/components/layout/Page"
import { SectionError } from "@/components/kit/Section"
import { ChartPlaceholder, TablePlaceholder } from "@/components/kit/Placeholder"
import { DeletedTorrents } from "@/components/statistics/DeletedTorrents"
import { EventsChart } from "@/components/statistics/EventsChart"
import { GroupTable } from "@/components/statistics/GroupTable"
import { InstanceFilter, PeriodPicker, SeriesColorPicker, type InstanceOption, type PeriodChoice } from "@/components/statistics/StatisticsControls"
import { LibraryGrowthChart } from "@/components/statistics/LibraryGrowthChart"
import { CHART_HEIGHT, StatisticsControlsPlaceholder, StatisticsPlaceholder } from "@/components/statistics/StatisticsPlaceholder"
import { Tile, TILE_GRID } from "@/components/statistics/Tile"
import { TopTorrents } from "@/components/statistics/TopTorrents"
import { useStatisticsPeriod } from "@/hooks/useStatisticsPeriod"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { useTopTorrents } from "@/hooks/useTopTorrents"
import { TransferChart } from "@/components/statistics/TransferChart"
import { YearView } from "@/components/statistics/YearView"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldHelp } from "@/components/ui/field-help"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useTransferHistoryLibrary } from "@/hooks/useTransferHistoryLibrary"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { usePersistedDateTimePreferences } from "@/hooks/usePersistedDateTimePreferences"
import { usePrefetchTransferHistoryRows, useTransferHistoryRows, useTransferHistoryStatus } from "@/hooks/useTransferHistoryRows"
import { api } from "@/lib/api"
import { formatCalendarDay } from "@/lib/dateTimeUtils"
import { useTrackerGroupName } from "@/hooks/useTrackerGroupName"
import { useIncognito } from "@/lib/incognito"
import {
  buildBars,
  chartRange,
  comparisonEnd,
  customPeriod,
  formatBuffer,
  formatRatio,
  groupTotals,
  HISTORY_WRITE_MS,
  latestRecordingStart,
  previousPeriod,
  recordedFrom,
  recordingSince,
  showsYearView,
  sumBytes,
  TABLE_GROUPINGS,
  topGroups,
  type Metric,
  type PeriodPreset,
  type StatisticsPeriod,
  type TopTorrent
} from "@/lib/statistics"
import { buildEventDays } from "@/lib/statistics-events"
import { allTimeQuery, chartQuery, heldPresetPeriod } from "@/lib/statistics-queries"
import { buildLibraryPoints, newestUniqueSize } from "@/lib/statistics-library"
import { cn, formatBytes, formatCount } from "@/lib/utils"
import type { LiveTrackerGroup, TableGrouping, TransferHistoryBytes, TransferHistoryGrouping, TransferHistoryInstance, TransferHistoryLibraryRow, TransferHistoryRow } from "@/types"
import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

interface PeriodState {
  choice: PeriodChoice
  period: StatisticsPeriod
  moved: boolean
}


interface LiveGroups {
  groups?: LiveTrackerGroup[][]
  error?: Error
}

function combineLiveGroups(results: UseQueryResult<LiveTrackerGroup[]>[]): LiveGroups {
  return {
    groups: results.every(result => !result.isPending) ? results.map(result => result.data ?? []) : undefined,
    error: results.find(result => result.error)?.error ?? undefined,
  }
}

interface PageRows {
  series: string
  period: StatisticsPeriod
  chart?: TransferHistoryRow[][]
  allTime?: TransferHistoryRow[][]
  compared?: TransferHistoryRow[][]
  before?: TransferHistoryRow[][]
  grouped?: TransferHistoryRow[][]
  torrents?: TopTorrent[]
  library?: TransferHistoryLibraryRow[][]
}

const TOP_TORRENTS = 10

function relativeChange(now: number, before: number): number | undefined {
  return before > 0 ? (now - before) / before : undefined
}

function presetState(preset: PeriodPreset): PeriodState {
  return { choice: preset, period: heldPresetPeriod(preset), moved: false }
}

const statisticsRoute = getRouteApi("/_authenticated/statistics")

export function StatisticsRoute() {
  const { t } = useTranslation("statistics")
  const { period } = statisticsRoute.useSearch()
  const navigate = statisticsRoute.useNavigate()
  const [, savePreset] = useStatisticsPeriod()
  const settingsLoaded = useClientSettingsSettled()
  useEffect(() => {
    if (!period || !settingsLoaded) return
    savePreset(period)
    void navigate({ search: previous => ({ ...previous, period: undefined }), replace: true })
  }, [period, settingsLoaded, savePreset, navigate])
  useTransferHistoryStatus()
  if (!settingsLoaded) {
    return (
      <Page title={t("title")} controls={<StatisticsControlsPlaceholder />}>
        <StatisticsPlaceholder />
      </Page>
    )
  }
  return <Statistics initialPreset={period} />
}

export function Statistics({ initialPreset }: { initialPreset?: PeriodPreset }) {
  const { t, i18n } = useTranslation("statistics")
  const locale = i18n.resolvedLanguage ?? i18n.language
  const incognito = useIncognito()
  const narrow = useIsPhone()
  const { preferences } = usePersistedDateTimePreferences()
  const [savedPreset, savePreset] = useStatisticsPeriod()
  const [periodState, setPeriodState] = useState<PeriodState>(() => presetState(initialPreset ?? savedPreset))
  const [followedPreset, setFollowedPreset] = useState(savedPreset)
  if (followedPreset !== savedPreset) {
    setFollowedPreset(savedPreset)
    if (periodState.choice !== "custom" && periodState.choice !== savedPreset) {
      setPeriodState(presetState(savedPreset))
    }
  }
  const { choice } = periodState

  useEffect(() => {
    if (choice === "custom") {
      return
    }
    const move = () => {
      if (document.visibilityState !== "visible") {
        return
      }
      setPeriodState(state => Date.now() - state.period.to.getTime() < HISTORY_WRITE_MS ? state : { choice, period: heldPresetPeriod(choice), moved: true })
    }
    const timer = setInterval(move, 60_000)
    document.addEventListener("visibilitychange", move)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", move)
    }
  }, [choice])
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [metric, setMetric] = useState<Metric>("uploaded")
  const [grouping, setGrouping] = useState<TableGrouping>("tracker")
  const { period } = periodState

  const statusQuery = useTransferHistoryStatus()
  const instancesQuery = useQuery({ queryKey: ["instances"], queryFn: () => api.getInstances() })
  const statuses = useMemo(() => statusQuery.data ?? [], [statusQuery.data])
  const selected = useMemo(
    () => selectedIds.length === 0 ? statuses : statuses.filter(status => selectedIds.includes(status.instanceId)),
    [statuses, selectedIds]
  )
  const options = useMemo<InstanceOption[]>(() => {
    const configured = new Set((instancesQuery.data ?? []).map(instance => instance.id))
    return statuses.map(status => ({ id: status.instanceId, name: status.name, removed: instancesQuery.data !== undefined && !configured.has(status.instanceId) }))
  }, [statuses, instancesQuery.data])

  const previous = previousPeriod(period)
  const comparable = previous?.from !== undefined && selected.length > 0 && recordedFrom(selected, previous.from)
  const ready = statusQuery.isSuccess
  const chart = useTransferHistoryRows(selected, ready ? chartQuery(period) : undefined)
  const allTime = useTransferHistoryRows(selected, ready && !period.from ? allTimeQuery(period) : undefined)
  const compared = useTransferHistoryRows(selected, comparable ? { from: previous.to, to: comparisonEnd(period), bucket: "total", groupBy: "tracker" } : undefined)
  const before = useTransferHistoryRows(selected, comparable ? { from: previous.from, to: previous.to, bucket: "total", groupBy: "tracker" } : undefined)
  const byTracker = grouping === "tracker"
  const grouped = useTransferHistoryRows(selected, ready && !byTracker ? { from: period.from, to: period.to, bucket: "total", groupBy: grouping } : undefined)
  const top = useTopTorrents(selected, period, TOP_TORRENTS)
  const library = useTransferHistoryLibrary(selected, ready ? { from: period.from, to: period.to } : undefined)

  const activeIds = useMemo(() => new Set((instancesQuery.data ?? []).filter(instance => instance.isActive).map(instance => instance.id)), [instancesQuery.data])
  const liveIds = useMemo(() => selected.map(status => status.instanceId).filter(id => activeIds.has(id)), [activeIds, selected])
  const liveQuery = (instanceId: number) => ({ queryKey: ["tracker-groups", instanceId], queryFn: () => api.getTrackerGroups(instanceId) })
  const live = useQueries({
    queries: liveIds.map(instanceId => ({ ...liveQuery(instanceId), enabled: byTracker, refetchInterval: HISTORY_WRITE_MS })),
    combine: combineLiveGroups,
  })

  const queryClient = useQueryClient()
  const prefetchRows = usePrefetchTransferHistoryRows()
  const prefetchGroupings = (only?: TableGrouping) => {
    if (!ready) {
      return
    }
    for (const other of only ? [only] : TABLE_GROUPINGS) {
      if (other === grouping) {
        continue
      }
      if (other === "tracker") {
        liveIds.forEach(instanceId => void queryClient.prefetchQuery({ ...liveQuery(instanceId), staleTime: HISTORY_WRITE_MS }))
      } else {
        prefetchRows(selected, { from: period.from, to: period.to, bucket: "total", groupBy: other })
      }
    }
  }

  const prefetchPeriod = (preset: PeriodPreset) => {
    if (!ready) {
      return
    }
    const next = heldPresetPeriod(preset)
    prefetchRows(selected, chartQuery(next))
    if (!next.from) {
      prefetchRows(selected, allTimeQuery(next))
    }
  }
  const prefetchInstances = (ids: number[]) => {
    if (!ready) {
      return
    }
    const instances: TransferHistoryInstance[] = ids.length === 0 ? statuses : statuses.filter(status => ids.includes(status.instanceId))
    prefetchRows(instances, chartQuery(period))
    if (!period.from) {
      prefetchRows(instances, allTimeQuery(period))
    }
  }

  const listScope = `${periodState.choice === "custom" ? `${period.from?.getTime()}-${period.to.getTime()}` : periodState.choice}:${selectedIds.join(",")}`
  const series = `${periodState.choice}:${selected.map(instance => instance.instanceId).join(",")}:${grouping}`
  const complete = ready && chart.rows !== undefined && (period.from !== undefined || allTime.rows !== undefined) && (!comparable || (compared.rows !== undefined && before.rows !== undefined)) && (byTracker || grouped.rows !== undefined) && top.torrents !== undefined && library.rows !== undefined
  const [lastComplete, setLastComplete] = useState<PageRows>()
  if (complete && (lastComplete?.chart !== chart.rows || lastComplete?.allTime !== allTime.rows || lastComplete?.compared !== compared.rows || lastComplete?.before !== before.rows || lastComplete?.grouped !== grouped.rows || lastComplete?.torrents !== top.torrents || lastComplete?.library !== library.rows)) {
    setLastComplete({ series, period, chart: chart.rows, allTime: allTime.rows, compared: compared.rows, before: before.rows, grouped: grouped.rows, torrents: top.torrents, library: library.rows })
  }
  const keep = periodState.moved && !complete && !(chart.error ?? allTime.error ?? compared.error ?? before.error ?? grouped.error ?? top.error ?? library.error) && lastComplete?.series === series
  const shown: PageRows = keep && lastComplete ? lastComplete : { series, period, chart: chart.rows, allTime: allTime.rows, compared: compared.rows, before: before.rows, grouped: grouped.rows, torrents: top.torrents, library: library.rows }

  const since = useMemo(() => recordingSince(selected), [selected])
  const partialSince = period.from !== undefined && selected.length > 0 && !recordedFrom(selected, period.from) ? latestRecordingStart(selected) : undefined
  const totals = useMemo<TransferHistoryBytes | undefined>(
    () => shown.period.from ? shown.chart && sumBytes(shown.chart.flat(), false) : shown.allTime && sumBytes(shown.allTime.flat(), true),
    [shown.period.from, shown.chart, shown.allTime]
  )
  const previousTotals = useMemo(() => shown.before && sumBytes(shown.before.flat(), false), [shown.before])
  const comparedTotals = useMemo(() => shown.compared && sumBytes(shown.compared.flat(), false), [shown.compared])
  const yearView = showsYearView(shown.period, since)
  const chartMetric: Metric = yearView ? "uploaded" : metric
  const groups = useMemo(() => topGroups(shown.chart?.flat() ?? [], chartMetric), [shown.chart, chartMetric])
  const bars = useMemo(() => {
    const range = chartRange(shown.period, since)
    return shown.chart && range ? buildBars(shown.chart, range, shown.period.unit) : []
  }, [shown.chart, shown.period, since])

  const libraryPoints = useMemo(
    () => shown.library && buildLibraryPoints(shown.library, shown.period, selected.map(status => ({
      firstRecordedAt: status.firstRecordedAt,
      recording: instancesQuery.data === undefined || activeIds.has(status.instanceId),
    }))),
    [shown.library, shown.period, selected, activeIds, instancesQuery.data]
  )
  const unique = libraryPoints && newestUniqueSize(libraryPoints)
  const newestCount = [...libraryPoints ?? []].reverse().find(point => point.torrents !== null)?.torrents ?? undefined
  const growthError = statusQuery.error ?? library.error
  const growthFailed = statusQuery.error ? [statusQuery] : library.failed
  const eventDays = useMemo(() => shown.library && (buildEventDays(shown.library, shown.period, since) ?? []), [shown.library, shown.period, since])

  const tableRows = useMemo(() => {
    const rows = byTracker ? shown.period.from ? shown.chart : shown.allTime : shown.grouped
    return rows && groupTotals(rows, !shown.period.from, byTracker ? live.groups : undefined)
  }, [byTracker, shown.grouped, shown.chart, shown.allTime, shown.period.from, live.groups])

  const displayName = useTrackerGroupName()
  const tableName = useCallback((group: string, by: TransferHistoryGrouping) => {
    switch (by) {
      case "tracker":
        return displayName(group)
      case "category":
        if (group === "") return t("table.noCategory")
        return incognito.category(group)
      default:
        if (group === "") return t("table.none")
        if (by === "releaseGroup") return incognito.releaseGroup(group)
        return by === "contentType" ? t([`common:contentTypeLabels.${group}`, "common:contentTypeLabels.unknown"]) : group
    }
  }, [displayName, incognito, t])

  const formatDay = (date: Date) => date.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })
  const formatRangeDay = (date: Date) => {
    if (!narrow) return formatCalendarDay(date, preferences)
    return date.getFullYear() === new Date().getFullYear() ? date.toLocaleDateString(locale, { day: "numeric", month: "short" }) : formatDay(date)
  }
  const customLabel = periodState.choice === "custom" && period.from ? t("customRange.range", { from: formatRangeDay(period.from), to: formatRangeDay(new Date(period.to.getTime() - 1)) }) : undefined
  const formatChange = new Intl.NumberFormat(locale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 })
  const failedTotals = statusQuery.error ? [statusQuery] : chart.error ? [] : [...allTime.failed, ...compared.failed, ...before.failed]
  const loading = statusQuery.isPending || (!keep && (chart.pending || allTime.pending))

  const change = (key: Metric) => {
    const change = comparedTotals && previousTotals ? relativeChange(comparedTotals[key], previousTotals[key]) : undefined
    return change === undefined ? undefined : t("tiles.change", { change: formatChange.format(change) })
  }

  const periodPicker = (
    <PeriodPicker
      value={periodState.choice}
      customLabel={customLabel}
      onPreset={preset => {
        savePreset(preset)
        setPeriodState(presetState(preset))
      }}
      onCustom={(firstDay, lastDay) => setPeriodState({ choice: "custom", period: customPeriod(firstDay, lastDay, new Date()), moved: false })}
      onPrefetch={prefetchPeriod}
    />
  )
  const instanceFilter = options.length > 1 && <InstanceFilter options={options} selected={selectedIds} onChange={setSelectedIds} onPrefetch={prefetchInstances} />
  const recording = (
    <span className="inline-flex flex-wrap items-center gap-2">
      {since ? t("recordingSince", { date: formatCalendarDay(since, preferences) }) : !statusQuery.isPending && t("notRecording")}
      {partialSince && (
        <Tooltip>
          <TooltipTrigger>
            <Badge variant="outline" className="py-0 font-normal text-muted-foreground">{t("partial")}</Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{t("partialHelp", { date: formatCalendarDay(partialSince, preferences) })}</TooltipContent>
        </Tooltip>
      )}
    </span>
  )
  const tilesLoading = totals === undefined && failedTotals.length === 0 && !chart.error

  return (
    <Page
      title={t("title")}
      description={recording}
      controls={narrow ? (
        <>
          {periodPicker}
          {instanceFilter}
          <SeriesColorPicker />
        </>
      ) : (
        <>
          <SeriesColorPicker />
          {instanceFilter}
          {periodPicker}
        </>
      )}
    >
      <div className="@container space-y-4 sm:space-y-6">
        {failedTotals.length > 0 && <SectionError queries={failedTotals} />}

        <div className={TILE_GRID}>
          <Tile label={t("tiles.uploaded")} value={totals && formatBytes(totals.uploaded)} hint={change("uploaded")} loading={tilesLoading} />
          <Tile label={t("tiles.downloaded")} value={totals && formatBytes(totals.downloaded)} hint={change("downloaded")} loading={tilesLoading} />
          <Tile
            label={t("tiles.ratio")}
            value={totals && formatRatio(totals)}
            hint={totals && formatBuffer(totals) && t("tiles.buffer", { buffer: formatBuffer(totals) })}
            loading={tilesLoading}
          />
          <Tile
            label={t("tiles.crossSeed")}
            value={totals && formatBytes(totals.statisticsCrossSeedUploaded)}
            hint={totals && totals.uploaded > 0 ? t("tiles.crossSeedShare", { percent: formatCount(Math.round((totals.statisticsCrossSeedUploaded / totals.uploaded) * 100)) }) : undefined}
            loading={tilesLoading}
            wide
          />
          <Tile
            label={t("tiles.unique")}
            value={unique && formatBytes(unique.uniqueSize)}
            hint={unique ? t("tiles.uniqueTotal", { size: formatBytes(unique.totalSize) }) : libraryPoints && libraryPoints.length > 0 && t("tiles.uniqueNone")}
            loading={!libraryPoints && !growthError}
            wide
          />
        </div>

        <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
          <CardHeader className="px-4 sm:px-6">
            <CardTitle>{yearView ? t("yearView.title") : t("chart.title")}</CardTitle>
            <CardDescription>{yearView ? t("yearView.description") : period.unit === "hour" ? t("chart.descriptionHour") : t("chart.descriptionDay")}</CardDescription>
            {!yearView && <CardAction>
              <Tabs value={metric} onValueChange={value => setMetric(value as Metric)}>
                <TabsList className="max-sm:h-8">
                  <TabsTrigger value="uploaded" className="px-3 max-sm:px-2 max-sm:text-xs">{t("chart.upload")}</TabsTrigger>
                  <TabsTrigger value="downloaded" className="px-3 max-sm:px-2 max-sm:text-xs">{t("chart.download")}</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardAction>}
          </CardHeader>
          <CardContent className="px-4 sm:px-6">
            {chart.error ? (
              <div className={cn("flex items-center", CHART_HEIGHT)}><SectionError queries={chart.failed} /></div>
            ) : loading ? (
              <ChartPlaceholder className={CHART_HEIGHT} />
            ) : bars.some(bar => bar.bytes.size > 0) ? yearView ? (
              <YearView bars={bars} groups={groups} to={shown.period.to} since={since} displayName={displayName} />
            ) : (
              <TransferChart bars={bars} groups={groups} metric={metric} unit={shown.period.unit} displayName={displayName} />
            ) : (
              <div className={cn("flex items-center justify-center text-sm text-muted-foreground", CHART_HEIGHT)}>{t("chart.empty")}</div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 sm:gap-6 @[118rem]:grid-cols-2">
          <Card className="gap-0 overflow-hidden pt-4 pb-4 sm:pt-6">
            <GroupTable
              listScope={listScope}
              grouping={grouping}
              onGroupingChange={setGrouping}
              rows={loading ? undefined : tableRows}
              failed={statusQuery.error ? [statusQuery] : chart.error ? chart.failed : [...(period.from ? [] : allTime.failed), ...(byTracker ? [] : grouped.failed)]}
              liveLoaded={liveIds.length > 0 && live.groups !== undefined}
              liveError={live.error}
              period={shown.period}
              since={since}
              series={shown.series}
              instances={selected}
              seriesGroups={groups}
              displayName={tableName}
              onPrefetch={prefetchGroupings}
            />
          </Card>

          <Card className="gap-0 overflow-hidden pt-4 pb-4 sm:pt-6">
            <CardHeader className="px-4 pb-4 sm:px-6">
              <CardTitle className="flex items-center gap-1.5">
                {t("topTorrents.title")}
                <FieldHelp>
                  <span className="block space-y-1">
                    <span className="block">{t("topTorrents.note")}</span>
                    <span className="block">{t("topTorrents.seededNote")}</span>
                  </span>
                </FieldHelp>
              </CardTitle>
              <CardDescription>{t("topTorrents.description")}</CardDescription>
            </CardHeader>
            {statusQuery.error ? (
              <div className="px-4 sm:px-6"><SectionError queries={[statusQuery]} /></div>
            ) : ready ? (
              <TopTorrents scope={listScope} torrents={shown.torrents} failed={top.failed} period={shown.period} instances={selected} since={since} displayGroup={displayName} />
            ) : (
              <TablePlaceholder className="border-t" />
            )}
            {!period.from && <p className="px-4 pt-3 text-xs text-muted-foreground sm:px-6">{t("table.baselineNote")}</p>}
          </Card>
        </div>

        <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
          <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
            <CardHeader className="px-4 sm:px-6">
              <CardTitle>{t("growth.title")}</CardTitle>
              <CardDescription>{newestCount !== undefined ? t("growth.description", { torrents: newestCount.toLocaleString(locale) }) : t("growth.descriptionEmpty")}</CardDescription>
            </CardHeader>
            <CardContent className="px-4 sm:px-6">
              {growthError ? (
                <div className="flex h-[240px] items-center"><SectionError queries={growthFailed} /></div>
              ) : !libraryPoints ? (
                <ChartPlaceholder className="h-[240px]" />
              ) : libraryPoints.length > 0 ? (
                <>
                  <LibraryGrowthChart points={libraryPoints} />
                  {libraryPoints.some(point => point.totalSize !== null && point.uniqueSize === null) && <p className="pt-2 text-xs text-muted-foreground">{t("growth.gapNote")}</p>}
                </>
              ) : (
                <div className="flex h-[240px] items-center justify-center text-sm text-muted-foreground">{t("growth.empty")}</div>
              )}
            </CardContent>
          </Card>
          <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
            <CardHeader className="px-4 sm:px-6">
              <CardTitle>{t("events.title")}</CardTitle>
              <CardDescription>{t("events.description")}</CardDescription>
            </CardHeader>
            <CardContent className="px-4 sm:px-6">
              {growthError ? (
                <div className="flex h-[240px] items-center"><SectionError queries={growthFailed} /></div>
              ) : !eventDays ? (
                <ChartPlaceholder className="h-[240px]" />
              ) : eventDays.some(day => day.added + day.completed + day.deleted > 0) ? (
                <EventsChart days={eventDays} />
              ) : (
                <div className="flex h-[240px] items-center justify-center text-sm text-muted-foreground">{t("events.empty")}</div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="gap-0 overflow-hidden pt-4 pb-4 sm:pt-6">
          <CardHeader className="px-4 pb-4 sm:px-6">
            <CardTitle>{t("deletes.title")}</CardTitle>
            <CardDescription>{t("deletes.description")}</CardDescription>
          </CardHeader>
          {statusQuery.error ? (
            <div className="px-4 sm:px-6"><SectionError queries={[statusQuery]} /></div>
          ) : ready ? (
            <DeletedTorrents
              scope={listScope}
              instances={selected}
              period={period}
              displayGroup={displayName}
            />
          ) : (
            <TablePlaceholder className="border-t" />
          )}
        </Card>

        {!period.from && <p className="text-xs text-muted-foreground">{t("allTimeNote")}</p>}
      </div>
    </Page>
  )
}

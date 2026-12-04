/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { readClientSetting } from "@/lib/client-settings"
import { BROWSER_TIME_ZONE, HISTORY_WRITE_MS, PERIOD_PRESETS, presetPeriod, type PeriodPreset, type StatisticsPeriod } from "@/lib/statistics"
import type { TransferHistoryInstance, TransferHistoryQuery } from "@/types"
import type { QueryClient } from "@tanstack/react-query"

export const STATISTICS_PERIOD_KEY = "qui-statistics-period"

export const STATISTICS_PERIOD_SETTING: { defaultValue: PeriodPreset; parse: (raw: string) => PeriodPreset } = {
  defaultValue: "30d",
  parse: raw => {
    const value = JSON.parse(raw)
    return PERIOD_PRESETS.find(preset => preset === value) ?? "30d"
  },
}

const heldPeriods = new Map<PeriodPreset, StatisticsPeriod>()

export function heldPresetPeriod(preset: PeriodPreset, now: Date = new Date()): StatisticsPeriod {
  const held = heldPeriods.get(preset)
  const age = held ? now.getTime() - held.to.getTime() : Infinity
  if (held && age >= 0 && age < HISTORY_WRITE_MS) {
    return held
  }
  const period = presetPeriod(preset, now)
  heldPeriods.set(preset, period)
  return period
}

export function _resetHeldPeriodsForTests(): void {
  heldPeriods.clear()
}

export function chartQuery(period: StatisticsPeriod): TransferHistoryQuery {
  return { from: period.from, to: period.to, bucket: period.unit, groupBy: "tracker", timeZone: period.unit === "day" ? BROWSER_TIME_ZONE : undefined }
}

export function allTimeQuery(period: StatisticsPeriod): TransferHistoryQuery {
  return { to: period.to, bucket: "total", groupBy: "tracker" }
}

export function transferRowsKey(instanceId: number, query: TransferHistoryQuery | undefined) {
  return ["transfer-history", instanceId, query?.groupBy, query?.groupOf, query?.group, query?.limit, query?.bucket, query?.timeZone, query?.from?.toISOString(), query?.to.toISOString()]
}

export function transferRowsQuery(instanceId: number, query: TransferHistoryQuery) {
  return {
    queryKey: transferRowsKey(instanceId, query),
    queryFn: () => api.getTransferHistory(instanceId, query),
    staleTime: HISTORY_WRITE_MS,
  }
}

export function transferHistoryStatusQuery() {
  return {
    queryKey: ["transfer-history", "status"],
    queryFn: () => api.getTransferHistoryStatus(),
    staleTime: HISTORY_WRITE_MS,
  }
}

async function warmRows(client: QueryClient, queries: TransferHistoryQuery[]): Promise<void> {
  let statuses: TransferHistoryInstance[]
  try {
    statuses = await client.ensureQueryData(transferHistoryStatusQuery())
  } catch {
    return
  }
  await Promise.all(statuses.flatMap(status => queries.map(query => client.prefetchQuery(transferRowsQuery(status.instanceId, query)))))
}

export function warmLastDay(client: QueryClient): Promise<void> {
  return warmRows(client, [chartQuery(heldPresetPeriod("24h"))])
}

export function warmStatistics(client: QueryClient, preset?: PeriodPreset): Promise<void> {
  const period = heldPresetPeriod(preset ?? readClientSetting(STATISTICS_PERIOD_KEY, STATISTICS_PERIOD_SETTING))
  return warmRows(client, period.from ? [chartQuery(period)] : [chartQuery(period), allTimeQuery(period)])
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTransferHistoryRows } from "@/hooks/useTransferHistoryRows"
import { topTorrents, type StatisticsPeriod } from "@/lib/statistics"
import type { TransferHistoryGrouping, TransferHistoryInstance, TransferHistoryQuery } from "@/types"
import { useMemo } from "react"

export interface TorrentGroup {
  grouping: TransferHistoryGrouping
  name: string
}

export function topTorrentsQuery(period: StatisticsPeriod, limit: number, group?: TorrentGroup): TransferHistoryQuery {
  return {
    from: period.from,
    to: period.to,
    bucket: "total",
    groupBy: "torrent",
    groupOf: group?.grouping,
    group: group?.name,
    limit,
  }
}

export function useTopTorrents(instances: TransferHistoryInstance[], period: StatisticsPeriod, limit: number, group?: TorrentGroup) {
  const transfer = useTransferHistoryRows(instances, topTorrentsQuery(period, limit, group))
  const ids = useMemo(() => instances.map(instance => instance.instanceId), [instances])
  const torrents = useMemo(() => transfer.rows && topTorrents(transfer.rows, ids, !period.from, limit), [transfer.rows, ids, period.from, limit])
  return { torrents, error: transfer.error, failed: transfer.failed }
}

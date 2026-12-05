/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { torznabIndexersQuery } from "@/components/indexers/indexer-queries"
import { useCrossSeedInstanceState, type CrossSeedInstanceState } from "@/hooks/useCrossSeedInstanceState"
import { instancesKey } from "@/hooks/useInstances"
import { rssKeys } from "@/hooks/useRSS"
import { useTransferQueue } from "@/hooks/useTransferQueue"
import { api } from "@/lib/api"
import { useBootDeferred } from "@/lib/boot-defer"
import { isDemo } from "@/lib/demo"
import { countFailingFeeds } from "@/lib/rss-tree"
import type { InstanceResponse, NavFailures, RSSItems, TorznabIndexer } from "@/types"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import type { TFunction } from "i18next"
import { useCallback, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"

export type NavStatus =
  | { kind: "count"; count: number; label: string }
  | { kind: "running"; label: string }
  | { kind: "problem"; label: string }

export type NavStatuses = Partial<Record<string, NavStatus>>

interface NavStatusInputs {
  transferQueue: number
  crossSeed: CrossSeedInstanceState
  indexers?: readonly Pick<TorznabIndexer, "enabled" | "last_test_status">[]
  failures?: NavFailures
  failingFeeds?: number
  t: TFunction
}

export function navStatuses({ transferQueue, crossSeed, indexers = [], failures, failingFeeds = 0, t }: NavStatusInputs): NavStatuses {
  const statuses: NavStatuses = {}
  const failedBackups = failures?.backups.failed ?? 0
  if (failedBackups > 0) {
    statuses.backups = { kind: "problem", label: t("nav.backupsFailing", { count: failedBackups }) }
  }
  const failedActions = failures?.automations.failed ?? 0
  if (failedActions > 0) {
    statuses.automations = { kind: "problem", label: t("nav.automationsFailing", { count: failedActions }) }
  }
  if (failingFeeds > 0) {
    statuses.rss = { kind: "problem", label: t("nav.rssFeedsFailing", { count: failingFeeds }) }
  }
  const failingIndexers = indexers.filter((indexer) => indexer.enabled && indexer.last_test_status === "error").length
  if (failingIndexers > 0) {
    statuses.search = { kind: "problem", label: t("nav.searchIndexersFailing", { count: failingIndexers }) }
  }
  if (transferQueue > 0) {
    statuses.transfers = { kind: "count", count: transferQueue, label: t("nav.transfersQueued", { count: transferQueue }) }
  }
  const crossSeedRuns = Object.values(crossSeed)
  if (crossSeedRuns.some((run) => run.searchRunning)) {
    statuses["cross-seed"] = { kind: "running", label: t("sidebar.scanRunning") }
  } else if (crossSeedRuns.some((run) => run.rssRunning)) {
    statuses["cross-seed"] = { kind: "running", label: t("sidebar.rssRunning") }
  }
  return statuses
}

export function groupStatus(statuses: readonly (NavStatus | undefined)[]): NavStatus | undefined {
  return statuses.find((status) => status?.kind === "problem") ?? statuses.find((status) => status !== undefined)
}

const RSS_FEEDS_KEY = [...rssKeys.all, "feeds"]

function failingFeedsInCache(queryClient: QueryClient): number {
  const instances = queryClient.getQueryData<InstanceResponse[]>(instancesKey)
  return queryClient.getQueriesData<RSSItems>({ queryKey: RSS_FEEDS_KEY })
    .filter(([key]) => !instances || instances.some((instance) => instance.id === key[2]))
    .reduce((sum, [, items]) => sum + (items ? countFailingFeeds(items) : 0), 0)
}

export function useFailingFeeds(): number {
  const queryClient = useQueryClient()
  const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe((event) => {
    const [scope, kind] = event.query.queryKey
    if ((scope === RSS_FEEDS_KEY[0] && kind === RSS_FEEDS_KEY[1]) || scope === instancesKey[0]) onChange()
  }), [queryClient])
  return useSyncExternalStore(subscribe, () => failingFeedsInCache(queryClient))
}

export function useNavStatuses(): NavStatuses {
  const { t } = useTranslation("common")
  const deferred = useBootDeferred()
  const transferQueue = useTransferQueue()
  const { state: crossSeed } = useCrossSeedInstanceState()
  const { data: indexers } = useQuery({ ...torznabIndexersQuery, refetchInterval: 60_000, enabled: deferred && !isDemo })
  const { data: failures } = useQuery({ queryKey: ["nav-status"], queryFn: () => api.getNavFailures(), refetchInterval: 60_000, enabled: deferred && !isDemo })
  const failingFeeds = useFailingFeeds()
  return navStatuses({ transferQueue, crossSeed, indexers, failures, failingFeeds, t })
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readListFilter } from "@/components/kit/use-list-filter"
import { TRANSFER_STATUSES } from "@/components/transfers/transfer-cache"
import { crossSeedSettingsQuery, crossSeedStatusQuery } from "@/hooks/useCrossSeedSettings"
import { BACKUPS_PER_PAGE, backupRunsQueryOptions, backupSettingsQueryOptions } from "@/hooks/useInstanceBackups"
import { readPersistedInstanceSelection, resolveInstanceSelection } from "@/hooks/usePersistedInstanceSelection"
import { rssFeedsQuery, rssRulesQuery } from "@/hooks/useRSS"
import { listShares, sharesQueryKey } from "@/lib/shares-api"
import { transferListQuery } from "@/lib/transfers-api"
import { WARM_STALE_MS } from "@/lib/query-client"
import { prefetchWorkflows } from "@/lib/workflow-scope"
import type { InstanceResponse } from "@/types"
import type { QueryClient } from "@tanstack/react-query"

function knownInstances(client: QueryClient): InstanceResponse[] | undefined {
  return client.getQueryData<InstanceResponse[]>(["instances"])
}

function pickedInstance(client: QueryClient, storageNamespace: string): number | undefined {
  const instances = knownInstances(client)
  if (!instances) return undefined
  return resolveInstanceSelection(instances, readPersistedInstanceSelection(storageNamespace))
}

export function warmAutomations(client: QueryClient): void {
  prefetchWorkflows(client, (knownInstances(client) ?? []).filter(instance => instance.isActive).map(instance => instance.id))
}

export function warmBackups(client: QueryClient): void {
  const instanceId = pickedInstance(client, "backups")
  if (instanceId === undefined) return
  void client.prefetchQuery(backupSettingsQueryOptions(instanceId))
  void client.prefetchQuery({ ...backupRunsQueryOptions(instanceId, { limit: BACKUPS_PER_PAGE, offset: 0 }), staleTime: WARM_STALE_MS })
}

export function warmCrossSeed(client: QueryClient): void {
  void client.prefetchQuery(crossSeedSettingsQuery)
  void client.prefetchQuery({ ...crossSeedStatusQuery, staleTime: WARM_STALE_MS })
}

export function warmRss(client: QueryClient): void {
  const instanceId = pickedInstance(client, "rss")
  if (instanceId === undefined) return
  void client.prefetchQuery(rssFeedsQuery(instanceId))
  void client.prefetchQuery(rssRulesQuery(instanceId))
}

export function warmTransfers(client: QueryClient, tab: "transfers" | "shares" | undefined): void {
  if (tab === "shares") {
    void client.prefetchQuery({ queryKey: sharesQueryKey, queryFn: listShares, staleTime: WARM_STALE_MS })
    return
  }
  void client.prefetchQuery({ ...transferListQuery(readListFilter("transfers", TRANSFER_STATUSES), 0), staleTime: WARM_STALE_MS })
}

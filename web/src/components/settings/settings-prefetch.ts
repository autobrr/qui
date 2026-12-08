/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient } from "@tanstack/react-query"

import { torznabIndexersQuery } from "@/components/indexers/indexer-queries"
import { shareSettingsQueryOptions } from "@/components/shares/share-settings-query"
import { transferDefaultsQuery } from "@/lib/transfers-api"
import {
  apiKeysQuery,
  applicationInfoQuery,
  arrInstancesQuery,
  clientApiKeysQuery,
  externalProgramsQuery,
  notificationEventsQuery,
  notificationTargetsQuery
} from "@/components/settings/settings-queries"
import {
  logFilesQuery,
  logSettingsQuery,
  mcpSettingsQuery,
  searchCacheStatsQuery,
  transferHistoryStatusQuery,
  updateChannelQuery
} from "@/components/settings/tab-queries"
import type { SettingsTab } from "@/components/settings/tabs"
import { instanceTrackersQueryOptions } from "@/hooks/useInstanceTrackers"
import { trackerCustomizationsQuery } from "@/hooks/useTrackerCustomizations"
import type { InstanceResponse } from "@/types"

export function prefetchSettingsSection(client: QueryClient, tab: SettingsTab): void {
  switch (tab) {
    case "application":
      void client.prefetchQuery(applicationInfoQuery)
      void client.prefetchQuery(updateChannelQuery)
      return
    case "statistics":
      void client.prefetchQuery(transferHistoryStatusQuery)
      return
    case "mcp":
      void client.prefetchQuery(mcpSettingsQuery)
      return
    case "logs":
      void client.prefetchQuery(logSettingsQuery)
      void client.prefetchQuery(logFilesQuery)
      return
    case "search-cache":
      void client.prefetchQuery(searchCacheStatsQuery)
      return
    case "shares":
      void client.prefetchQuery(shareSettingsQueryOptions)
      return
    case "transfers":
      void client.prefetchQuery(transferDefaultsQuery)
      return
    case "indexers":
      void client.prefetchQuery(torznabIndexersQuery)
      return
    case "api":
      void client.prefetchQuery(applicationInfoQuery).then(() => {
        const info = client.getQueryData(applicationInfoQuery.queryKey)
        if (info && info.authMode !== "disabled") void client.prefetchQuery(apiKeysQuery)
      })
      return
    case "client-api":
      void client.prefetchQuery(clientApiKeysQuery)
      return
    case "integrations":
      void client.prefetchQuery(arrInstancesQuery)
      return
    case "external-programs":
      void client.prefetchQuery(externalProgramsQuery)
      return
    case "notifications":
      void client.prefetchQuery(notificationTargetsQuery)
      void client.prefetchQuery(notificationEventsQuery)
      return
    case "trackers":
      void client.prefetchQuery(trackerCustomizationsQuery)
      for (const instance of client.getQueryData<InstanceResponse[]>(["instances"]) ?? []) {
        if (instance.isActive) void client.prefetchQuery(instanceTrackersQueryOptions(instance.id))
      }
      return
    default:
      return
  }
}

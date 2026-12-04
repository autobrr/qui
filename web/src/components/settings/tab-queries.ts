/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions } from "@tanstack/react-query"

import { api } from "@/lib/api"

export const updateChannelQuery = queryOptions({
  queryKey: ["update-channel"],
  queryFn: () => api.getUpdateChannel(),
})

export const transferHistoryStatusQuery = queryOptions({
  queryKey: ["transfer-history", "settings-status"],
  queryFn: () => api.getTransferHistorySettingsStatus(),
})

export const mcpSettingsQuery = queryOptions({
  queryKey: ["mcp-settings"],
  queryFn: () => api.getMcpSettings(),
})

export const logFilesQuery = queryOptions({
  queryKey: ["log-files"],
  queryFn: () => api.getLogFiles(),
  staleTime: 30 * 1000,
})

export const logSettingsQuery = queryOptions({
  queryKey: ["log-settings"],
  queryFn: () => api.getLogSettings(),
})

export const searchCacheStatsQuery = queryOptions({
  queryKey: ["torznab", "search-cache", "stats"],
  queryFn: () => api.getTorznabSearchCacheStats(),
  staleTime: 30 * 1000,
})

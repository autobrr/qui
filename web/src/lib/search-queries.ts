/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions } from "@tanstack/react-query"

import { api } from "@/lib/api"

export const recentSearchesQuery = queryOptions({
  queryKey: ["torznab", "search", "recent", "general"],
  queryFn: () => api.getRecentTorznabSearches(20, "general"),
})

export const indexerActivityQuery = queryOptions({
  queryKey: ["indexer-activity"],
  queryFn: () => api.getIndexerActivityStatus(),
})

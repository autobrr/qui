/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions } from "@tanstack/react-query"

import { api } from "@/lib/api"

export const INDEXERS_KEY = ["torznab", "indexers"] as const

export const torznabIndexersQuery = queryOptions({
  queryKey: INDEXERS_KEY,
  queryFn: () => api.listTorznabIndexers(),
  staleTime: 5 * 60 * 1000,
})

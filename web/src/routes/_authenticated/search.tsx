/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { torznabIndexersQuery } from "@/components/indexers/indexer-queries"
import { WARM_STALE_MS, warmWhenSignedIn } from "@/lib/query-client"
import { recentSearchesQuery } from "@/lib/search-queries"
import { Search } from "@/pages/Search"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/search")({
  staticData: {
    title: { titleKey: "nav.search", titleNs: "common" },
  },
  loader: ({ context }) => warmWhenSignedIn(context.queryClient, (client) => {
    void client.prefetchQuery(torznabIndexersQuery)
    void client.prefetchQuery({ ...recentSearchesQuery, staleTime: WARM_STALE_MS })
  }),
  component: Search,
})

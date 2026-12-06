/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { RssPending } from "@/components/layout/PendingPages"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { pickEnum, pickString } from "@/lib/search-params"
import { createFileRoute } from "@tanstack/react-router"

const RSS_TABS = ["feeds", "rules"] as const

interface RssSearch {
  tab?: (typeof RSS_TABS)[number]
  feedPath?: string
  ruleName?: string
}

function validateRssSearch(search: Record<string, unknown>): RssSearch {
  const out: RssSearch = {}
  const tab = pickEnum(search.tab, RSS_TABS)
  const feedPath = pickString(search.feedPath)
  const ruleName = pickString(search.ruleName)
  if (tab !== undefined) out.tab = tab
  if (feedPath !== undefined) out.feedPath = feedPath
  if (ruleName !== undefined) out.ruleName = ruleName
  return out
}

export const Route = createFileRoute("/_authenticated/rss")({
  staticData: {
    title: { titleKey: "nav.rss", titleNs: "common" },
  },
  validateSearch: validateRssSearch,
  loader: ({ context }) => warmWhenSignedIn(context.queryClient, (client) => {
    void import("@/components/layout/page-warm").then(m => m.warmRss(client))
  }),
  component: lazyPage(() => import("@/pages/RSSPage"), "RSSRoute", ["rss", "torrents"]),
  pendingComponent: RssPending,
})

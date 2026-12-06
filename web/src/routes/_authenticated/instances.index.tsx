/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstancePending } from "@/components/layout/PendingPages"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { pickEnum, pickNumber, pickString } from "@/lib/search-params"
import { createFileRoute } from "@tanstack/react-router"

const UNIFIED_MODALS = ["add-torrent", "create-torrent", "tasks"] as const

interface UnifiedSearch {
  modal?: (typeof UNIFIED_MODALS)[number]
  torrent?: string
  tab?: string
  variant?: string
  instance?: number
}

function validateUnifiedSearch(search: Record<string, unknown>): UnifiedSearch {
  const out: UnifiedSearch = {}
  const modal = pickEnum(search.modal, UNIFIED_MODALS)
  const torrent = pickString(search.torrent)
  const tab = pickString(search.tab)
  const instance = pickNumber(search.instance)
  if (modal !== undefined) out.modal = modal
  if (torrent !== undefined) out.torrent = torrent
  if (tab !== undefined) out.tab = tab
  const variant = pickString(search.variant)
  if (variant !== undefined) out.variant = variant
  if (instance !== undefined) out.instance = instance
  return out
}

export const Route = createFileRoute("/_authenticated/instances/")({
  validateSearch: validateUnifiedSearch,
  loaderDeps: ({ search }) => ({ search }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    void import("@/components/torrents/torrent-list-warm").then(m => m.warmTorrentList(client, ALL_INSTANCES_ID, m.routeQueryOf(deps.search)))
  }),
  component: lazyPage(() => import("@/pages/Torrents"), "UnifiedInstanceTorrentsRoute", ["torrents", "instances"]),
  pendingComponent: InstancePending,
  staticData: {
    title: { titleKey: "unifiedScope.unified", titleNs: "common" },
  },
})

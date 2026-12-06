/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstancePending } from "@/components/layout/PendingPages"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { pickEnum, pickString } from "@/lib/search-params"
import { createFileRoute } from "@tanstack/react-router"

const INSTANCE_MODALS = ["add-torrent", "create-torrent", "tasks", "connection"] as const

interface InstanceSearch {
  modal?: (typeof INSTANCE_MODALS)[number]
  torrent?: string
  tab?: string
  variant?: string
}

function validateInstanceSearch(search: Record<string, unknown>): InstanceSearch {
  const out: InstanceSearch = {}
  const modal = pickEnum(search.modal, INSTANCE_MODALS)
  const torrent = pickString(search.torrent)
  const tab = pickString(search.tab)
  if (modal !== undefined) out.modal = modal
  if (torrent !== undefined) out.torrent = torrent
  if (tab !== undefined) out.tab = tab
  const variant = pickString(search.variant)
  if (variant !== undefined) out.variant = variant
  return out
}

export const Route = createFileRoute("/_authenticated/instances/$instanceId")({
  validateSearch: validateInstanceSearch,
  loaderDeps: ({ search }) => ({ search }),
  loader: ({ context, params, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    const id = Number.parseInt(params.instanceId, 10)
    void import("@/components/torrents/torrent-list-warm").then(m => m.warmTorrentList(client, id, m.routeQueryOf(deps.search)))
  }),
  component: lazyPage(() => import("@/pages/Torrents"), "InstanceTorrentsRoute", ["torrents", "instances"]),
  pendingComponent: InstancePending,
  staticData: {
    title: { titleKey: "page.routeTitle", titleNs: "torrents" },
  },
})

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { routeQueryOf, warmTorrentList } from "@/components/torrents/torrent-list-warm"
import { warmWhenSignedIn } from "@/lib/query-client"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { Torrents, type TorrentsSearch } from "@/pages/Torrents"
import { createFileRoute } from "@tanstack/react-router"
import { useLayoutEffect } from "react"
import { useTranslation } from "react-i18next"
import { z } from "zod"

const unifiedSearchSchema = z.object({
  modal: z.enum(["add-torrent", "create-torrent", "tasks"]).optional(),
  torrent: z.string().optional(),
  tab: z.string().optional(),
  instance: z.coerce.number().optional(),
})

export const Route = createFileRoute("/_authenticated/instances/")({
  validateSearch: unifiedSearchSchema,
  loaderDeps: ({ search }) => ({ q: routeQueryOf(search) }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, client => warmTorrentList(client, ALL_INSTANCES_ID, deps.q)),
  component: UnifiedInstanceTorrents,
  staticData: {
    title: { titleKey: "unifiedScope.unified", titleNs: "common" },
  },
})

function UnifiedInstanceTorrents() {
  const { t } = useTranslation("common")
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { setLayoutRouteState, resetLayoutRouteState } = useLayoutRoute()

  useLayoutEffect(() => {
    setLayoutRouteState({
      showInstanceControls: true,
      instanceId: ALL_INSTANCES_ID,
    })

    return () => {
      resetLayoutRouteState()
    }
  }, [resetLayoutRouteState, setLayoutRouteState])

  const handleSearchChange = (newSearch: TorrentsSearch) => {
    navigate({
      search: newSearch,
      replace: true,
    })
  }

  return (
    <Torrents
      instanceId={ALL_INSTANCES_ID}
      instanceName={t("unifiedScope.unified")}
      isAllInstancesView
      search={search}
      onSearchChange={handleSearchChange}
    />
  )
}

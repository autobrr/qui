/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstanceDisabledNotice, InstanceLoading, InstanceNotFound } from "@/components/layout/InstanceRouteStates"
import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { useInstances } from "@/hooks/useInstances"
import { routeQueryOf, warmTorrentList } from "@/components/torrents/torrent-list-warm"
import { warmWhenSignedIn } from "@/lib/query-client"
import { Torrents } from "@/pages/Torrents"
import { createFileRoute } from "@tanstack/react-router"
import { useLayoutEffect } from "react"
import { z } from "zod"

const instanceSearchSchema = z.object({
  modal: z.enum(["add-torrent", "create-torrent", "tasks", "connection"]).optional(),
  torrent: z.string().optional(),
  tab: z.string().optional(),
})

export const Route = createFileRoute("/_authenticated/instances/$instanceId")({
  validateSearch: instanceSearchSchema,
  loaderDeps: ({ search }) => ({ q: routeQueryOf(search) }),
  loader: ({ context, params, deps }) => warmWhenSignedIn(context.queryClient, client => warmTorrentList(client, Number.parseInt(params.instanceId, 10), deps.q)),
  component: InstanceTorrents,
  staticData: {
    title: { titleKey: "page.routeTitle", titleNs: "torrents" },
  },
})

function InstanceTorrents() {
  const { instanceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { setLayoutRouteState, resetLayoutRouteState } = useLayoutRoute()
  const { instances, isLoading } = useInstances()
  const instanceIdNumber = Number.parseInt(instanceId, 10)
  const instance = instances?.find(i => i.id === instanceIdNumber)
  const shouldShowInstanceControls = instance?.isActive ?? false

  useLayoutEffect(() => {
    if (!Number.isFinite(instanceIdNumber)) {
      resetLayoutRouteState()
      return
    }

    setLayoutRouteState({
      showInstanceControls: shouldShowInstanceControls,
      instanceId: instanceIdNumber,
    })

    return () => {
      resetLayoutRouteState()
    }
  }, [instanceIdNumber, resetLayoutRouteState, setLayoutRouteState, shouldShowInstanceControls])

  const handleSearchChange = (newSearch: {
    modal?: "add-torrent" | "create-torrent" | "tasks" | undefined
    torrent?: string
    tab?: string
  }) => {
    navigate({
      search: newSearch,
      replace: true,
    })
  }

  if (isLoading) {
    return <InstanceLoading />
  }

  if (!instance) {
    return <InstanceNotFound instanceId={instanceId} instances={instances ?? []} />
  }

  const instanceDisplayName = instance.name?.trim() || `Instance ${instance.id}`

  if (!instance.isActive) {
    return <InstanceDisabledNotice instanceId={instance.id} instanceName={instanceDisplayName} />
  }

  return (
    <Torrents
      instanceId={instanceIdNumber}
      instanceName={instanceDisplayName}
      search={{ ...search, modal: search.modal === "connection" ? undefined : search.modal }}
      onSearchChange={handleSearchChange}
    />
  )
}

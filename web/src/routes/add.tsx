/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ensureNamespaces } from "@/i18n"
import { pickEnum, pickNumber, pickString } from "@/lib/search-params"
import type { AddRouteSearch } from "@/components/layout/AddTorrentRoute"
import { createFileRoute } from "@tanstack/react-router"
import { lazy, Suspense } from "react"

const LazyAddTorrentHandler = lazy(async () => {
  const [mod] = await Promise.all([
    import("@/components/layout/AddTorrentRoute"),
    ensureNamespaces(["torrents", "instances"]),
  ])
  return { default: mod.AddTorrentHandler }
})

const EXPECTING_FILES = ["true", "false"] as const

function validateAddSearch(search: Record<string, unknown>): AddRouteSearch {
  const out: AddRouteSearch = {}
  const magnet = pickString(search.magnet)
  const url = pickString(search.url)
  const instance = pickNumber(search.instance)
  const expectingFiles = pickEnum(search.expectingFiles, EXPECTING_FILES)
  if (magnet !== undefined) out.magnet = magnet
  if (url !== undefined) out.url = url
  if (instance !== undefined) out.instance = instance
  if (expectingFiles !== undefined) out.expectingFiles = expectingFiles
  return out
}

function AddRouteComponent() {
  const search = Route.useSearch()
  return (
    <Suspense fallback={null}>
      <LazyAddTorrentHandler search={search} />
    </Suspense>
  )
}

export const Route = createFileRoute("/add")({
  staticData: {
    title: { titleKey: "header.addTorrent", titleNs: "common" },
  },
  validateSearch: validateAddSearch,
  component: AddRouteComponent,
})

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"

import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { SitePick, TorznabIndexer } from "@/types"

export type SitePickTrigger = "manual" | "completion" | "library" | "rss"

type RedOpsSource = "torrent" | "settings" | "none"

const TRIGGER_RED_OPS = {
  manual: "torrent",
  completion: "settings",
  library: "settings",
  rss: "none",
} as const satisfies Record<SitePickTrigger, RedOpsSource>

export const TORZNAB_INDEXERS_KEY = ["torznab", "indexers"] as const
export const GAZELLE_SITES_KEY = ["cross-seed", "gazelle-sites"] as const

export interface RedOpsSite {
  site: string
  name: string
  indexerId: number
  active?: boolean
  replacedIndexerIds?: number[]
  requestIntervalSeconds?: number
}

export interface SiteOption {
  label: string
  value: string
  id: number
}

const EVERY_SITE: SitePick = { indexerIds: [], gazelleSites: [] }

export function enabledTorznabIndexers(indexers: readonly TorznabIndexer[]): TorznabIndexer[] {
  return indexers
    .filter(indexer => indexer.enabled)
    .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
}

export function replacedIndexerIds(redOps: readonly RedOpsSite[]): Set<number> {
  return new Set(redOps.flatMap(site => site.replacedIndexerIds ?? []))
}

export function sitePickOptions(
  trigger: SitePickTrigger,
  indexers: readonly TorznabIndexer[],
  redOps: readonly RedOpsSite[],
  { pick = EVERY_SITE }: { pick?: SitePick } = {}
): SiteOption[] {
  const sites = TRIGGER_RED_OPS[trigger] === "none" ? [] : redOps.filter(site => site.active !== false || pick.gazelleSites.includes(site.site))
  const replaced = replacedIndexerIds(sites)
  const torznab = enabledTorznabIndexers(indexers).filter(indexer => !replaced.has(indexer.id))
  const listed = new Set(torznab.map(indexer => indexer.id))
  const unavailable = [...new Set(pick.indexerIds)].filter(id => !listed.has(id) && !replaced.has(id))
  return [
    ...torznab.map(indexer => ({ label: indexer.name, value: String(indexer.id), id: indexer.id })),
    ...unavailable.map(id => ({ label: indexers.find(indexer => indexer.id === id)?.name ?? String(id), value: String(id), id })),
    ...sites.map(site => ({ label: site.name, value: String(site.indexerId), id: site.indexerId })),
  ]
}

export function redOpsOnlyPick(pick: SitePick): boolean {
  return pick.indexerIds.length === 0 && pick.gazelleSites.length > 0
}

export function redOpsSecondsPerTorrent(pick: SitePick, sites: readonly RedOpsSite[]): number {
  const picked = sites.filter(site => pick.gazelleSites.length > 0 ? pick.gazelleSites.includes(site.site) : site.active !== false)
  return 2 * Math.max(0, ...picked.map(site => site.requestIntervalSeconds ?? 0))
}

export function redOpsPickWithoutKey(pick: SitePick, sites: readonly RedOpsSite[]): boolean {
  return redOpsOnlyPick(pick) && !sites.some(site => site.active !== false && pick.gazelleSites.includes(site.site))
}

export function sitePickFromIds(ids: readonly number[], sites: readonly RedOpsSite[]): SitePick {
  const picked = new Set(ids)
  return {
    indexerIds: [...picked].filter(id => id > 0),
    gazelleSites: sites.filter(site => picked.has(site.indexerId)).map(site => site.site),
  }
}

function sitePickToIds(pick: SitePick, sites: readonly RedOpsSite[]): number[] {
  const replacedBy = new Map(sites.flatMap(site => (site.replacedIndexerIds ?? []).map(id => [id, site.indexerId] as const)))
  return [...new Set([
    ...pick.indexerIds.map(id => replacedBy.get(id) ?? id),
    ...sites.filter(site => pick.gazelleSites.includes(site.site)).map(site => site.indexerId),
  ])]
}

export function sitePickSelected(pick: SitePick, options: readonly SiteOption[], sites: readonly RedOpsSite[]): string[] {
  const shown = new Set(options.map(option => option.id))
  return sitePickToIds(pick, sites).filter(id => shown.has(id)).map(String)
}

export function sitePickChange(
  pick: SitePick,
  values: readonly string[],
  options: readonly SiteOption[],
  sites: readonly RedOpsSite[]
): SitePick {
  const shown = new Set(options.map(option => option.id))
  const kept = sitePickToIds(pick, sites).filter(id => !shown.has(id))
  const next = sitePickFromIds([...kept, ...values.map(Number).filter(Number.isInteger)], sites)
  const known = new Set(sites.map(site => site.site))
  return { ...next, gazelleSites: [...next.gazelleSites, ...pick.gazelleSites.filter(host => !known.has(host))] }
}

export function sitePickForSave(pick: SitePick, options: readonly SiteOption[], sites: readonly RedOpsSite[]): SitePick {
  return sitePickChange(pick, sitePickSelected(pick, options, sites), options, sites)
}

export function useSitePickSources(trigger: SitePickTrigger) {
  const indexersQuery = useQuery({
    queryKey: TORZNAB_INDEXERS_KEY,
    queryFn: () => api.listTorznabIndexers(),
    staleTime: 5 * 60 * 1000,
  })
  const sitesQuery = useQuery({
    queryKey: GAZELLE_SITES_KEY,
    queryFn: () => api.getCrossSeedGazelleSites(),
    enabled: TRIGGER_RED_OPS[trigger] === "settings",
    staleTime: 60 * 1000,
  })
  const allIndexers = useMemo(() => indexersQuery.data ?? [], [indexersQuery.data])
  const indexers = useMemo(() => enabledTorznabIndexers(allIndexers), [allIndexers])
  const sites = useMemo(() => sitesQuery.data ?? [], [sitesQuery.data])
  return {
    indexers,
    allIndexers,
    sites,
    isPending: indexersQuery.isPending || sitesQuery.isLoading,
    isError: indexersQuery.isError,
    loaded: indexersQuery.isSuccess && !sitesQuery.isLoading && !sitesQuery.isError,
  }
}

export function useSitePickOptions(trigger: SitePickTrigger) {
  const sources = useSitePickSources(trigger)
  const { allIndexers, sites } = sources
  const incognito = useIncognito()
  const optionsFor = useCallback(
    (pick: SitePick) => sitePickOptions(trigger, allIndexers, sites, { pick }).map(option => ({ ...option, label: incognito.tracker(option.label) })),
    [trigger, allIndexers, sites, incognito]
  )
  const options = useMemo(() => optionsFor(EVERY_SITE), [optionsFor])
  return { ...sources, options, optionsFor }
}

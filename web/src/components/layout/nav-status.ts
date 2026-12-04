/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { torznabIndexersQuery } from "@/components/indexers/indexer-queries"
import { useCrossSeedInstanceState, type CrossSeedInstanceState } from "@/hooks/useCrossSeedInstanceState"
import { useTransferQueue } from "@/hooks/useTransferQueue"
import { isDemo } from "@/lib/demo"
import type { TorznabIndexer } from "@/types"
import { useQuery } from "@tanstack/react-query"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

export type NavStatus =
  | { kind: "count"; count: number; label: string }
  | { kind: "running"; label: string }
  | { kind: "problem"; label: string }

export type NavStatuses = Partial<Record<string, NavStatus>>

interface NavStatusInputs {
  transferQueue: number
  crossSeed: CrossSeedInstanceState
  indexers?: readonly Pick<TorznabIndexer, "enabled" | "last_test_status">[]
  t: TFunction
}

export function navStatuses({ transferQueue, crossSeed, indexers = [], t }: NavStatusInputs): NavStatuses {
  const statuses: NavStatuses = {}
  const failingIndexers = indexers.filter((indexer) => indexer.enabled && indexer.last_test_status === "error").length
  if (failingIndexers > 0) {
    statuses.search = { kind: "problem", label: t("nav.searchIndexersFailing", { count: failingIndexers }) }
  }
  if (transferQueue > 0) {
    statuses.transfers = { kind: "count", count: transferQueue, label: t("nav.transfersQueued", { count: transferQueue }) }
  }
  const crossSeedRuns = Object.values(crossSeed)
  if (crossSeedRuns.some((run) => run.searchRunning)) {
    statuses["cross-seed"] = { kind: "running", label: t("sidebar.scanRunning") }
  } else if (crossSeedRuns.some((run) => run.rssRunning)) {
    statuses["cross-seed"] = { kind: "running", label: t("sidebar.rssRunning") }
  }
  return statuses
}

export function useNavStatuses(): NavStatuses {
  const { t } = useTranslation("common")
  const transferQueue = useTransferQueue()
  const { state: crossSeed } = useCrossSeedInstanceState()
  const { data: indexers } = useQuery({ ...torznabIndexersQuery, refetchInterval: 60_000, enabled: !isDemo })
  return navStatuses({ transferQueue, crossSeed, indexers, t })
}

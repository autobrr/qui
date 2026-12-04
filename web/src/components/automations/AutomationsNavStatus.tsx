/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { useInstances } from "@/hooks/useInstances"
import { ORPHAN_SCAN_RUNS_PAGE_SIZE, orphanScanRunsQueryOptions, orphanScanSettingsQueryOptions } from "@/hooks/useOrphanScan"
import type { OrphanScanRun } from "@/types"
import { useQueries } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

function isRunning(runs: readonly OrphanScanRun[] | undefined): boolean {
  return runs?.some(run => run.status === "pending" || run.status === "scanning" || run.status === "deleting") ?? false
}

function OnCount({ count }: { count: number }) {
  const { t } = useTranslation("automations")
  if (count === 0) return null
  return <Badge variant="outline" size="sm">{t("tabs.instancesOn", { count })}</Badge>
}

export function ReannounceNavStatus() {
  const { instances } = useInstances()
  const count = (instances ?? []).filter(instance => instance.isActive && instance.reannounceSettings?.enabled).length
  return <OnCount count={count} />
}

export function OrphanScanNavStatus() {
  const { t } = useTranslation("automations")
  const { instances } = useInstances()
  const scanned = (instances ?? []).filter(instance => instance.isActive && instance.capabilities.read)
  const settings = useQueries({ queries: scanned.map(instance => orphanScanSettingsQueryOptions(instance.id)) })
  const runs = useQueries({
    queries: scanned.map(instance => ({
      ...orphanScanRunsQueryOptions(instance.id, ORPHAN_SCAN_RUNS_PAGE_SIZE),
      enabled: (query: { state: { data: OrphanScanRun[] | undefined; isInvalidated: boolean } }) => query.state.isInvalidated || isRunning(query.state.data),
      refetchInterval: (query: { state: { data: OrphanScanRun[] | undefined } }) => isRunning(query.state.data) ? 5_000 : false,
    })),
  })

  if (runs.some(query => isRunning(query.data))) {
    return (
      <Badge variant="info" size="sm">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        {t("tabs.scanRunning")}
      </Badge>
    )
  }
  return <OnCount count={settings.filter(query => query.data?.enabled).length} />
}

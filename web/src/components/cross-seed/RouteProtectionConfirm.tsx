/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { confirmProtectedRoute, type RouteRetryCheck } from "@/components/cross-seed/routeProtection"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { crossSeedRouteKey, useCrossSeedRoutes } from "@/hooks/useCrossSeedRoutes"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { CrossSeedRouteStatus } from "@/types"
import { QueryClientContext, useQueries, useQuery } from "@tanstack/react-query"
import { useContext, useState } from "react"
import { useTranslation } from "react-i18next"

export function RouteFailure({ error }: { error: unknown }) {
  return useIncognito().reason(error instanceof Error ? error.message : String(error))
}

export function countRoutedTorrents(rows: CrossSeedRouteStatus["rows"]): number | null {
  let total = 0
  for (const row of rows) {
    if (row.routedTorrents === null) return null
    total += row.routedTorrents
  }
  return total
}

interface RouteProtectionNoticeProps {
  sourceName: string
  crossSeedName: string
  routedTorrents: number | null | undefined
  clear?: boolean
}

export function RouteProtectionNotice({ sourceName, crossSeedName, routedTorrents, clear }: RouteProtectionNoticeProps) {
  const { t } = useTranslation("crossseed")
  const names = { source: sourceName, crossSeed: crossSeedName }
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p>
        {routedTorrents === undefined? t("routeConfirm.counting"): routedTorrents === null? t("routeConfirm.countUnknown", names): t("routeConfirm.count", { ...names, count: routedTorrents })}
      </p>
      <p>{t("routeConfirm.orphanScan", names)}</p>
      {clear && <p>{t("routeConfirm.clear", names)}</p>}
    </div>
  )
}

export function RouteProtectionConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  confirmLabel,
  retryCheck,
  ...notice
}: RouteProtectionNoticeProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void | Promise<unknown>
  confirmLabel: string
  retryCheck?: RouteRetryCheck
}) {
  const { t } = useTranslation("crossseed")
  const queryClient = useContext(QueryClientContext)
  const [retry, setRetry] = useState(false)
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open) setRetry(false)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setRetry(false)
    onOpenChange(nextOpen)
  }

  const handleConfirm = retryCheck
    ? () => confirmProtectedRoute({
      source: { id: retryCheck.sourceId, name: notice.sourceName },
      t,
      retry,
      describeError: error => <RouteFailure error={error} />,
      check: retryCheck,
      queryClient,
      onFailed: () => setRetry(true),
      run: () => Promise.resolve(onConfirm()),
    })
    : onConfirm

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={handleOpenChange}
      reversible={!notice.clear}
      title={t("routeConfirm.title")}
      description={<RouteProtectionNotice {...notice} />}
      cancelLabel={t("routeConfirm.cancel")}
      confirmLabel={confirmLabel}
      confirmDisabled={notice.routedTorrents === undefined}
      onConfirm={handleConfirm}
    />
  )
}

export function useCrossSeedDeleteCheck(instanceId: number, enabled: boolean) {
  const instanceList = useQuery({ queryKey: ["instances"], queryFn: () => api.getInstances(), enabled, staleTime: 0 })
  const instances = instanceList.data
  const list = useCrossSeedRoutes(enabled, 0)
  const crossSeedName = instances?.find(instance => instance.id === instanceId)?.name ?? ""
  const sources = (list.data ?? [])
    .filter(route => route.crossSeedInstanceId === instanceId)
    .map(route => instances?.find(instance => instance.id === route.sourceInstanceId))
    .filter(instance => instance !== undefined)
  const reads = useQueries({
    queries: sources.map(source => ({
      queryKey: crossSeedRouteKey(source),
      queryFn: () => api.getCrossSeedRoute(source.id),
      enabled,
      staleTime: 0,
    })),
  })
  const routesUnknown = list.isError || instanceList.isError
  const pending = enabled && !routesUnknown && (list.data === undefined || list.isFetching || instanceList.isFetching || reads.some(read => read.isPending || read.isFetching))
  return { crossSeedName, sources, reads, routesUnknown, pending }
}

export function CrossSeedDeleteNotice({ check }: { check: ReturnType<typeof useCrossSeedDeleteCheck> }) {
  const { t } = useTranslation("crossseed")
  const { crossSeedName, sources, reads, routesUnknown } = check
  if (routesUnknown) return <p className="text-sm text-muted-foreground">{t("routeConfirm.routesUnknown")}</p>
  if (!sources.length) return null
  return (
    <div className="max-h-[40vh] space-y-3 overflow-y-auto">
      {sources.map((source, i) => {
        const read = reads[i]
        const routedTorrents = read?.isError? null: read?.data === undefined || read.isFetching? undefined: read.data === null ? 0 : countRoutedTorrents(read.data.rows)
        return (
          <div key={source.id} className="space-y-2 rounded-md border border-border/70 p-3">
            <p className="text-sm font-medium">{t("routeConfirm.deleteSource", { source: source.name })}</p>
            <RouteProtectionNotice sourceName={source.name} crossSeedName={crossSeedName} routedTorrents={routedTorrents} />
          </div>
        )
      })}
    </div>
  )
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import type { CrossSeedRouteRow, CrossSeedRouteStatus } from "@/types"
import { toast } from "sonner"

type RouteShape = {
  crossSeedInstanceId: number
  rows: Pick<CrossSeedRouteRow, "baseDir" | "mappedPath">[]
}

export function sameCrossSeedRoute(a: RouteShape | null, b: RouteShape | null): boolean {
  const key = (route: RouteShape | null) =>
    JSON.stringify(route && [route.crossSeedInstanceId, route.rows.map(row => [row.baseDir, row.mappedPath])])
  return key(a) === key(b)
}

export interface RouteRetryCheck {
  sourceId: number
  expected?: CrossSeedRouteStatus | null
  isUnchanged?: (current: CrossSeedRouteStatus | null) => boolean
  isApplied?: (current: CrossSeedRouteStatus | null) => boolean
  onUnchanged?: (current: CrossSeedRouteStatus | null) => void
  onApplied?: () => void | Promise<unknown>
  onChanged?: () => void | Promise<unknown>
}

interface ConfirmProtectedRouteOptions {
  source: { id: number; name: string }
  t: (key: "routeConfirm.routeChanged" | "routeConfirm.routeReadFailed", values: { source: string }) => string
  retry: boolean
  check: RouteRetryCheck
  onFailed: () => void
  run: () => Promise<unknown>
}

export async function confirmProtectedRoute({
  source,
  t,
  retry,
  check,
  onFailed,
  run,
}: ConfirmProtectedRouteOptions): Promise<void> {
  if (retry) {
    let current: CrossSeedRouteStatus | null
    try {
      current = await api.getCrossSeedRoute(source.id)
    } catch (error) {
      toast.error(t("routeConfirm.routeReadFailed", { source: source.name }), {
        description: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
    const isUnchanged = check.isUnchanged ?? (route => sameCrossSeedRoute(route, check.expected ?? null))
    if (!isUnchanged(current)) {
      if (check.isApplied?.(current)) {
        await check.onApplied?.()
        return
      }
      toast.error(t("routeConfirm.routeChanged", { source: source.name }))
      await check.onChanged?.()
      return
    }
    check.onUnchanged?.(current)
  }
  try {
    await run()
  } catch (error) {
    onFailed()
    throw error
  }
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { crossSeedRoutesKey } from "@/hooks/useCrossSeedRoutes"
import { instancesKey } from "@/hooks/useInstances"
import { api } from "@/lib/api"
import type { CrossSeedRouteRow, CrossSeedRouteStatus } from "@/types"
import type { QueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { toast } from "sonner"

// i18n-namespace: crossseed

type RouteShape = {
  crossSeedInstanceId: number
  rows: Pick<CrossSeedRouteRow, "baseDir" | "mappedPath">[]
}

export interface InstanceHardlinkSettings {
  useHardlinks: boolean
  useReflinks: boolean
  hardlinkBaseDir: string
  hardlinkDirPreset: "flat" | "by-tracker" | "by-instance"
  fallbackToRegularMode: boolean
}

export function sameCrossSeedRoute(a: RouteShape | null, b: RouteShape | null): boolean {
  const key = (route: RouteShape | null) =>
    JSON.stringify(route && [route.crossSeedInstanceId, route.rows.map(row => [row.baseDir, row.mappedPath])])
  return key(a) === key(b)
}

export async function isInstanceSettingsApplied(
  instanceId: number,
  expected: InstanceHardlinkSettings,
  queryClient?: QueryClient
): Promise<boolean> {
  const list = await api.getInstances()
  const live = list.find(item => item.id === instanceId)
  if (!live) return false
  const matches =
    live.useHardlinks === expected.useHardlinks &&
    live.useReflinks === expected.useReflinks &&
    live.hardlinkBaseDir === expected.hardlinkBaseDir &&
    live.hardlinkDirPreset === expected.hardlinkDirPreset &&
    live.fallbackToRegularMode === expected.fallbackToRegularMode
  if (matches && queryClient) {
    queryClient.setQueryData(instancesKey, list)
    await queryClient.invalidateQueries({ queryKey: crossSeedRoutesKey })
  }
  return matches
}

export interface RouteRetryCheck {
  sourceId: number
  expected?: CrossSeedRouteStatus | null
  isUnchanged?: (current: CrossSeedRouteStatus | null) => boolean
  isApplied?: (current: CrossSeedRouteStatus | null, queryClient?: QueryClient) => boolean | Promise<boolean>
  onUnchanged?: (current: CrossSeedRouteStatus | null) => void
  onApplied?: () => void | Promise<unknown>
  onChanged?: () => void | Promise<unknown>
}

interface ConfirmProtectedRouteOptions {
  source: { id: number; name: string }
  t: (key: "routeConfirm.routeChanged" | "routeConfirm.routeReadFailed", values: { source: string }) => string
  describeError: (error: unknown) => ReactNode
  retry: boolean
  check: RouteRetryCheck
  queryClient?: QueryClient
  onFailed: () => void
  run: () => Promise<unknown>
}

export async function confirmProtectedRoute({
  source,
  t,
  retry,
  describeError,
  check,
  queryClient,
  onFailed,
  run,
}: ConfirmProtectedRouteOptions): Promise<void> {
  if (retry) {
    let current: CrossSeedRouteStatus | null
    try {
      current = await api.getCrossSeedRoute(source.id)
    } catch (error) {
      toast.error(t("routeConfirm.routeReadFailed", { source: source.name }), {
        description: describeError(error),
      })
      throw error
    }
    const isUnchanged = check.isUnchanged ?? (route => sameCrossSeedRoute(route, check.expected ?? null))
    if (!isUnchanged(current)) {
      if (check.isApplied) {
        let applied: boolean
        try {
          applied = await check.isApplied(current, queryClient)
        } catch (error) {
          toast.error(t("routeConfirm.routeReadFailed", { source: source.name }), {
            description: describeError(error),
          })
          throw error
        }
        if (applied) {
          await check.onApplied?.()
          return
        }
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

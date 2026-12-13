/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions, type QueryClient } from "@tanstack/react-query"

import { api, clearQuiServiceWorker, writeInFlight } from "@/lib/api"
import { withBasePath } from "@/lib/base-url"
import { isDemo } from "@/lib/demo"
import { hasPendingLaunch, hasUnconsumedLaunch } from "@/lib/launch-queue"
import type { ApplicationInfo } from "@/types"

export type Build = Pick<ApplicationInfo, "version" | "commit">

const RELOADED_FOR_KEY = "qui_reloaded_for_build"
const ARRIVING_KEY = "qui_page_version_arriving"

export const serverBuildQuery = queryOptions({
  queryKey: ["application-info"],
  queryFn: () => api.getApplicationInfo(),
  enabled: !isDemo,
  refetchOnWindowFocus: "always",
})

export function pageBuild(): Build | null {
  const version = window.__QUI_VERSION__?.trim()
  if (!version) return null
  return { version, commit: window.__QUI_COMMIT__?.trim() }
}

export function isBehind(page: Build, server: Build): boolean {
  if (page.version !== server.version) return true
  return Boolean(page.commit && server.commit && page.commit !== server.commit)
}

function buildId(build: Build): string {
  return `${build.version}@${build.commit ?? ""}`
}

async function fadePageOut(): Promise<void> {
  document.documentElement.dataset.pageVersion = "leaving"
  await Promise.allSettled(document.body.getAnimations().map((animation) => animation.finished))
}

export async function loadServerBuild(server: Build): Promise<void> {
  sessionStorage.setItem(RELOADED_FOR_KEY, buildId(server))
  sessionStorage.setItem(ARRIVING_KEY, "1")
  await Promise.all([clearQuiServiceWorker(), fadePageOut()])
  window.location.reload()
}

export function markArrivalAfterReload(): void {
  if (sessionStorage.getItem(ARRIVING_KEY) === null) return
  sessionStorage.removeItem(ARRIVING_KEY)
  document.documentElement.dataset.pageVersion = "arrived"
}

function isAddLaunchRoute(): boolean {
  if (typeof window === "undefined") return false
  const addPath = withBasePath("/add")
  const pathname = window.location.pathname
  return pathname === addPath || pathname.startsWith(`${addPath}/`)
}

export function reloadBehindPage(queryClient: QueryClient, pathChanged: boolean): void {
  const page = pageBuild()
  const server = queryClient.getQueryData(serverBuildQuery.queryKey)
  if (!pathChanged || !page || !server || !isBehind(page, server)) return
  if (queryClient.isMutating() > 0 || writeInFlight() || hasUnconsumedLaunch()) return
  if (sessionStorage.getItem(RELOADED_FOR_KEY) === buildId(server)) return
  void loadServerBuild(server)
}

export function watchInitialServerBuild(queryClient: QueryClient): () => void {
  let settled = false
  let interacted = false
  const markInteracted = () => {
    interacted = true
  }
  const hasWindow = typeof window !== "undefined"
  if (hasWindow) {
    window.addEventListener("pointerdown", markInteracted, { once: true, capture: true })
    window.addEventListener("input", markInteracted, { once: true, capture: true })
  }
  const cleanupListeners = () => {
    if (!hasWindow) return
    window.removeEventListener("pointerdown", markInteracted, true)
    window.removeEventListener("input", markInteracted, true)
  }
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (settled) return
    if (event.type !== "updated" || event.action.type !== "success") return
    const key = event.query.queryKey
    if (key.length !== 1 || key[0] !== serverBuildQuery.queryKey[0]) return
    settled = true
    cleanupListeners()
    unsubscribe()
    if (
      interacted ||
      hasPendingLaunch() ||
      isAddLaunchRoute() ||
      (typeof navigator !== "undefined" && navigator.userActivation?.hasBeenActive)
    ) {
      return
    }
    reloadBehindPage(queryClient, true)
  })
  return () => {
    settled = true
    cleanupListeners()
    unsubscribe()
  }
}

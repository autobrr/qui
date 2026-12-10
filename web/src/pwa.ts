/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

import { clearQuiServiceWorker } from "./lib/api"
import { getBaseUrl, withBasePath } from "./lib/base-url"
import { isDemo } from "./lib/demo"

const PRELOAD_RELOAD_KEY = "qui_preload_reload_build"
const BUILD_REPAIR_LIMIT_MS = 4000

let hasRegistered = false
let repairingBuild = false
const buildRepairListeners = new Set<() => void>()

function setRepairingBuild(repairing: boolean): void {
  repairingBuild = repairing
  for (const listener of buildRepairListeners) listener()
}

function subscribeBuildRepair(listener: () => void): () => void {
  buildRepairListeners.add(listener)
  return () => {
    buildRepairListeners.delete(listener)
  }
}

export function useBuildRepairInProgress(): boolean {
  return useSyncExternalStore(subscribeBuildRepair, () => repairingBuild)
}

function currentBuild(): string {
  return `${window.__QUI_VERSION__?.trim() ?? ""}@${window.__QUI_COMMIT__?.trim() ?? ""}`
}

function handlePreloadError(event: Event): void {
  if (!navigator.onLine) return
  if (repairingBuild) {
    event.preventDefault()
    return
  }
  const build = currentBuild()
  try {
    if (sessionStorage.getItem(PRELOAD_RELOAD_KEY) === build) return
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, build)
  } catch {
    return
  }
  event.preventDefault()
  setRepairingBuild(true)
  const limit = window.setTimeout(() => setRepairingBuild(false), BUILD_REPAIR_LIMIT_MS)
  void clearQuiServiceWorker().finally(() => {
    window.clearTimeout(limit)
    window.location.reload()
  })
}

export function setupPWAAutoUpdate(): void {
  if (hasRegistered || isDemo) return
  hasRegistered = true

  window.addEventListener("vite:preloadError", handlePreloadError)

  if (!("serviceWorker" in navigator)) return

  const scope = getBaseUrl()
  const swUrl = withBasePath("sw.js")

  const register = () => {
    navigator.serviceWorker
      .register(swUrl, { scope })
      .then((registration) => {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState !== "visible") return
          registration.update().catch((error) => {
            console.error("Service worker update check failed", error)
          })
        })
      })
      .catch((error) => {
        console.error("Service worker registration failed", error)
      })
  }

  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(register, { timeout: 1500 })
  } else {
    window.setTimeout(register, 500)
  }
}

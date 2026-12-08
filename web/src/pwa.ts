/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { clearQuiServiceWorker } from "./lib/api"
import { getBaseUrl, withBasePath } from "./lib/base-url"
import { isDemo } from "./lib/demo"

const PRELOAD_RELOAD_KEY = "qui_preload_reload_build"

let hasRegistered = false
let preloadReloading = false

function currentBuild(): string {
  return `${window.__QUI_VERSION__?.trim() ?? ""}@${window.__QUI_COMMIT__?.trim() ?? ""}`
}

function handlePreloadError(event: Event): void {
  if (!navigator.onLine) return
  if (preloadReloading) {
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
  preloadReloading = true
  void clearQuiServiceWorker().finally(() => {
    preloadReloading = false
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

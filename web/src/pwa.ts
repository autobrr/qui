/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getBaseUrl, withBasePath } from "./lib/base-url"
import { isDemo } from "./lib/demo"

let hasRegistered = false

export function setupPWAAutoUpdate(): void {
  if (hasRegistered || isDemo) return
  hasRegistered = true

  window.addEventListener("vite:preloadError", () => {
    if (navigator.onLine) window.location.reload()
  })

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

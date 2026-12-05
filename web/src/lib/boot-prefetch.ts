/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const SIGNED_IN_HINT_KEY = "qui-signed-in"

declare global {
  interface Window {
    __QUI_BOOT__?: Record<string, Promise<Response>>
    __QUI_DEMO__?: boolean
  }
}

export function consumeBootPrefetch(url: string): Promise<Response> | null {
  if (typeof window === "undefined") return null
  const boot = window.__QUI_BOOT__
  if (!boot) return null
  const pending = boot[url]
  if (!pending) return null
  delete boot[url]
  return pending
}

export function setSignedInHint(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(SIGNED_IN_HINT_KEY, "1")
    else localStorage.removeItem(SIGNED_IN_HINT_KEY)
  } catch {
    return
  }
}

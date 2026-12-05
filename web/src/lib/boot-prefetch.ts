/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getBaseUrl } from "./base-url"

const SIGNED_IN_HINT_PREFIX = "qui-signed-in:"

declare global {
  interface Window {
    __QUI_BOOT__?: Record<string, Promise<Response>>
    __QUI_DEMO__?: boolean
  }
}

function signedInHintKey(): string {
  return `${SIGNED_IN_HINT_PREFIX}${getBaseUrl()}`
}

export function clearBootPrefetch(): void {
  if (typeof window !== "undefined") {
    delete window.__QUI_BOOT__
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

export function isSignedInHint(): boolean {
  try {
    return localStorage.getItem(signedInHintKey()) === "1"
  } catch {
    return false
  }
}

export function setSignedInHint(signedIn: boolean): void {
  if (!signedIn) clearBootPrefetch()
  try {
    if (signedIn) localStorage.setItem(signedInHintKey(), "1")
    else localStorage.removeItem(signedInHintKey())
  } catch {
    return
  }
}

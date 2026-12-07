/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { vi } from "vitest"

import { COARSE_POINTER_QUERY, MOBILE_QUERY, NARROW_PHONE_QUERY, SIDEWAYS_PHONE_QUERY } from "@/hooks/useMediaQuery"

const MATCHES = {
  upright: [NARROW_PHONE_QUERY, MOBILE_QUERY, COARSE_POINTER_QUERY, "(hover: none)"],
  sideways: [SIDEWAYS_PHONE_QUERY, COARSE_POINTER_QUERY, "(hover: none)"],
  tablet: [MOBILE_QUERY, COARSE_POINTER_QUERY, "(hover: none)"],
  desktop: [],
} satisfies Record<string, string[]>

export function stubPhone(kind: keyof typeof MATCHES): (next: keyof typeof MATCHES) => void {
  let matches: readonly string[] = MATCHES[kind]
  const listeners = new Map<string, Set<() => void>>()
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return matches.includes(query)
    },
    media: query,
    addEventListener: (_event: string, listener: () => void) => {
      const set = listeners.get(query) ?? new Set()
      set.add(listener)
      listeners.set(query, set)
    },
    removeEventListener: (_event: string, listener: () => void) => {
      listeners.get(query)?.delete(listener)
    },
  }))
  return (next: keyof typeof MATCHES) => {
    const previous = matches
    matches = MATCHES[next]
    for (const [query, set] of listeners) {
      if (previous.includes(query) !== matches.includes(query)) {
        for (const listener of set) listener()
      }
    }
  }
}

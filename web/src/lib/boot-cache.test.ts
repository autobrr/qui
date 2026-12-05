/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { InstanceResponse, LiveSamples } from "@/types"
import {
  clearBootCache,
  getBootCacheGeneration,
  readCachedInstances,
  readCachedLiveSamples,
  saveCachedInstances,
  saveCachedLiveSamples,
} from "./boot-cache"
import { consumeBootPrefetch, setSignedInHint } from "./boot-prefetch"

const sampleInstance = (id: number, name: string): InstanceResponse => ({
  id,
  name,
  host: `http://qbit-${id}.test:8080`,
  username: "admin",
  tlsSkipVerify: false,
  hasLocalFilesystemAccess: false,
  useHardlinks: false,
  hardlinkBaseDir: "",
  hardlinkDirPreset: "",
  useReflinks: false,
  fallbackToRegularMode: false,
  isActive: true,
  connected: true,
  hasDecryptionError: false,
  sortOrder: 0,
})

const sampleLiveSamples: LiveSamples = {
  slotMs: 1000,
  windowMs: 60000,
  samples: [{ t: 1, up: 100, down: 200 }],
}

declare global {
  interface Window {
    __QUI_BASE_URL__?: string
  }
}

describe("boot-cache", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-05T12:00:00Z"))
    localStorage.clear()
    window.__QUI_BASE_URL__ = "/"
    delete window.__QUI_BOOT__
    setSignedInHint(true)
  })

  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
    delete window.__QUI_BASE_URL__
    delete window.__QUI_BOOT__
  })

  it("isolates cached snapshots across base URLs on the same origin", () => {
    window.__QUI_BASE_URL__ = "/a/"
    setSignedInHint(true)
    saveCachedInstances([sampleInstance(1, "Alpha")])

    window.__QUI_BASE_URL__ = "/b/"
    setSignedInHint(true)
    expect(readCachedInstances()).toBeUndefined()

    saveCachedInstances([sampleInstance(1, "Beta")])
    expect(readCachedInstances()?.[0]?.name).toBe("Beta")

    window.__QUI_BASE_URL__ = "/a/"
    expect(readCachedInstances()?.[0]?.name).toBe("Alpha")
  })

  it("blocks writes after sign-out clears the signed-in hint", () => {
    saveCachedInstances([sampleInstance(1, "Alpha")])
    expect(readCachedInstances()).toHaveLength(1)

    setSignedInHint(false)
    clearBootCache()

    saveCachedInstances([sampleInstance(1, "StaleTab")])
    expect(readCachedInstances()).toBeUndefined()
  })

  it("rejects in-flight writes started before clearBootCache even after re-login", () => {
    const staleGeneration = getBootCacheGeneration()
    setSignedInHint(false)
    clearBootCache()

    setSignedInHint(true)
    saveCachedInstances([sampleInstance(1, "PriorSession")], staleGeneration)
    expect(readCachedInstances()).toBeUndefined()

    const currentGeneration = getBootCacheGeneration()
    saveCachedInstances([sampleInstance(2, "NewSession")], currentGeneration)
    expect(readCachedInstances()?.[0]?.name).toBe("NewSession")
  })

  it("expires unchanged slices independently of newer writes to other slices", () => {
    saveCachedLiveSamples(sampleLiveSamples)
    expect(readCachedLiveSamples()).toEqual(sampleLiveSamples)

    vi.advanceTimersByTime(23 * 60 * 60 * 1000)
    saveCachedInstances([sampleInstance(1, "Fresh")])

    vi.advanceTimersByTime(2 * 60 * 60 * 1000)
    expect(readCachedLiveSamples()).toBeUndefined()
    expect(readCachedInstances()?.[0]?.name).toBe("Fresh")
  })

  it("drops unconsumed boot prefetch entries when signing out", () => {
    const stale401 = Promise.resolve(new Response(null, { status: 401 }))
    window.__QUI_BOOT__ = { "/api/instances": stale401 }

    setSignedInHint(false)

    expect(consumeBootPrefetch("/api/instances")).toBeNull()
  })
})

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
  readCachedSupporter,
  saveCachedInstances,
  saveCachedLiveSamples,
  saveCachedSupporter
} from "./boot-cache"
import { consumeBootPrefetch, setSignedInHint } from "./boot-prefetch"

const sampleInstance = (id: number, name: string): InstanceResponse => ({
  id,
  name,
  host: `http://qbit-${id}.test:8080`,
  username: "admin",
  tlsSkipVerify: false,
  hasLocalFilesystemAccess: false,
  capabilities: {
    read: false,
    identity: false,
    trustedIdentity: false,
    write: false,
    content: false,
  },
  filesystemMode: "none",
  useHardlinks: false,
  hardlinkBaseDir: "",
  hardlinkDirPreset: "flat",
  useReflinks: false,
  fallbackToRegularMode: false,
  isActive: true,
  connected: true,
  hasDecryptionError: false,
  sortOrder: 0,
  reannounceSettings: {
    enabled: false,
    initialWaitSeconds: 7,
    reannounceIntervalSeconds: 7,
    maxAgeSeconds: 600,
    maxRetries: 50,
    aggressive: false,
    monitorAll: false,
    excludeCategories: false,
    categories: [],
    excludeTags: false,
    tags: [],
    excludeTrackers: false,
    trackers: [],
  },
})

const sampleLiveSamples: LiveSamples = {
  now: "2026-12-05T12:00:00Z",
  instances: [{ instanceId: 1, samples: [{ time: "2026-12-05T12:00:00Z", up: 100, down: 200 }] }],
}

function setBaseUrl(value?: string): void {
  if (value === undefined) Reflect.deleteProperty(window, "__QUI_BASE_URL__")
  else Reflect.set(window, "__QUI_BASE_URL__", value)
}

describe("boot-cache", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-05T12:00:00Z"))
    localStorage.clear()
    setBaseUrl("/")
    delete window.__QUI_BOOT__
    setSignedInHint(true)
  })

  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
    setBaseUrl(undefined)
    delete window.__QUI_BOOT__
  })

  it("isolates cached snapshots across base URLs on the same origin", () => {
    setBaseUrl("/a/")
    setSignedInHint(true)
    saveCachedInstances([sampleInstance(1, "Alpha")])

    setBaseUrl("/b/")
    setSignedInHint(true)
    expect(readCachedInstances()).toBeUndefined()

    saveCachedInstances([sampleInstance(1, "Beta")])
    expect(readCachedInstances()?.[0]?.name).toBe("Beta")

    setBaseUrl("/a/")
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

  it("keeps the supporter answer beside the other slices until sign-out", () => {
    saveCachedInstances([sampleInstance(1, "Alpha")])
    saveCachedSupporter(true)
    expect(readCachedSupporter()).toBe(true)
    expect(readCachedInstances()).toHaveLength(1)

    setSignedInHint(false)
    clearBootCache()
    expect(readCachedSupporter()).toBeUndefined()
  })

  it("keeps a snapshot that holds only supporter=false", () => {
    saveCachedSupporter(false)

    expect(readCachedSupporter()).toBe(false)
  })

  it("drops unconsumed boot prefetch entries when signing out", () => {
    const stale401 = Promise.resolve(new Response(null, { status: 401 }))
    window.__QUI_BOOT__ = { "/api/instances": stale401 }

    setSignedInHint(false)

    expect(consumeBootPrefetch("/api/instances")).toBeNull()
  })

  it("trims host, credentials, SSH, and peer fields from cached instances", () => {
    const full: InstanceResponse = {
      ...sampleInstance(1, "Alpha"),
      basicUsername: "basic-user",
      sshHost: "10.0.0.60",
      sshPort: 2222,
      sshUsername: "media",
      hardlinkBaseDir: "/mnt/storage",
      publicPeerAddress: "1.2.3.4:51413",
      resolvedPublicPeerAddress: "1.2.3.4:51413",
      recentErrors: [{ id: 1, instanceId: 1, errorType: "conn", errorMessage: "secret detail", occurredAt: "2026-12-05T12:00:00Z" }],
    }

    saveCachedInstances([full])
    const cached = readCachedInstances()?.[0]

    expect(cached?.id).toBe(1)
    expect(cached?.name).toBe("Alpha")
    expect(cached?.isActive).toBe(true)
    expect(cached?.connected).toBe(true)
    expect(cached?.host).toBe("")
    expect(cached?.username).toBe("")
    expect(cached?.basicUsername).toBeUndefined()
    expect(cached?.sshHost).toBeUndefined()
    expect(cached?.sshPort).toBeUndefined()
    expect(cached?.sshUsername).toBeUndefined()
    expect(cached?.hardlinkBaseDir).toBe("")
    expect(cached?.publicPeerAddress).toBeUndefined()
    expect(cached?.resolvedPublicPeerAddress).toBeUndefined()
    expect(cached?.recentErrors).toBeUndefined()
  })
})

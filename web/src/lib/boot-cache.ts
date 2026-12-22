/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InstanceResponse, LiveSamples, TorrentResponse, TransferHistoryInstance } from "@/types"
import { getBaseUrl } from "./base-url"
import { isSignedInHint } from "./boot-prefetch"

const BOOT_CACHE_PREFIX = "qui-boot-cache-v2:"
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export type CachedDashboardStatsMap = Record<number, Partial<TorrentResponse>>

interface TimedSlice<T> {
  savedAt: number
  data: T
}

interface BootSnapshot {
  instances?: TimedSlice<InstanceResponse[]>
  transferHistoryStatus?: TimedSlice<TransferHistoryInstance[]>
  liveSamples?: TimedSlice<LiveSamples>
  dashboardStats?: TimedSlice<CachedDashboardStatsMap>
  supporter?: TimedSlice<boolean>
}

let cacheGeneration = 0

function bootCacheKey(): string {
  return `${BOOT_CACHE_PREFIX}${getBaseUrl()}`
}

function isFreshSlice<T>(value: unknown, now: number): value is TimedSlice<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "savedAt" in value &&
    typeof value.savedAt === "number" &&
    "data" in value &&
    now - value.savedAt <= MAX_AGE_MS
  )
}

function readProperty(obj: object, key: string): unknown {
  return key in obj ? Reflect.get(obj, key) : undefined
}

function readSnapshot(now = Date.now()): BootSnapshot | null {
  try {
    const key = bootCacheKey()
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) {
      localStorage.removeItem(key)
      return null
    }
    const fresh: BootSnapshot = {}
    let hasAny = false
    const instances = readProperty(parsed, "instances")
    if (isFreshSlice<InstanceResponse[]>(instances, now)) {
      fresh.instances = instances
      hasAny = true
    }
    const transferHistoryStatus = readProperty(parsed, "transferHistoryStatus")
    if (isFreshSlice<TransferHistoryInstance[]>(transferHistoryStatus, now)) {
      fresh.transferHistoryStatus = transferHistoryStatus
      hasAny = true
    }
    const liveSamples = readProperty(parsed, "liveSamples")
    if (isFreshSlice<LiveSamples>(liveSamples, now)) {
      fresh.liveSamples = liveSamples
      hasAny = true
    }
    const dashboardStats = readProperty(parsed, "dashboardStats")
    if (isFreshSlice<CachedDashboardStatsMap>(dashboardStats, now)) {
      fresh.dashboardStats = dashboardStats
      hasAny = true
    }
    const supporter = readProperty(parsed, "supporter")
    if (isFreshSlice<boolean>(supporter, now)) {
      fresh.supporter = supporter
      hasAny = true
    }
    if (!hasAny) {
      localStorage.removeItem(key)
      return null
    }
    return fresh
  } catch {
    return null
  }
}

function writeSnapshot(patch: Partial<BootSnapshot>, generation?: number): void {
  if (generation !== undefined && generation !== cacheGeneration) return
  if (!isSignedInHint()) return
  try {
    const now = Date.now()
    const current = readSnapshot(now) ?? {}
    const next: BootSnapshot = { ...current, ...patch }
    localStorage.setItem(bootCacheKey(), JSON.stringify(next))
  } catch {
    return
  }
}

export function getBootCacheGeneration(): number {
  return cacheGeneration
}

export function clearBootCache(): void {
  cacheGeneration += 1
  try {
    localStorage.removeItem(bootCacheKey())
  } catch {
    return
  }
}

export function readCachedInstances(): InstanceResponse[] | undefined {
  return readSnapshot()?.instances?.data
}

function trimCachedInstance(instance: InstanceResponse): InstanceResponse {
  return {
    id: instance.id,
    name: instance.name,
    host: "",
    username: "",
    tlsSkipVerify: instance.tlsSkipVerify,
    hasLocalFilesystemAccess: instance.hasLocalFilesystemAccess,
    capabilities: instance.capabilities,
    filesystemMode: instance.filesystemMode,
    useHardlinks: instance.useHardlinks,
    hardlinkBaseDir: "",
    hardlinkDirPreset: instance.hardlinkDirPreset,
    useReflinks: instance.useReflinks,
    fallbackToRegularMode: instance.fallbackToRegularMode,
    sortOrder: instance.sortOrder,
    isActive: instance.isActive,
    connected: instance.connected,
    hasDecryptionError: instance.hasDecryptionError,
    connectionStatus: instance.connectionStatus,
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
  }
}

export function saveCachedInstances(instances: InstanceResponse[], generation?: number): void {
  writeSnapshot({ instances: { savedAt: Date.now(), data: instances.map(trimCachedInstance) } }, generation)
}

export function readCachedTransferHistoryStatus(): TransferHistoryInstance[] | undefined {
  return readSnapshot()?.transferHistoryStatus?.data
}

export function saveCachedTransferHistoryStatus(transferHistoryStatus: TransferHistoryInstance[], generation?: number): void {
  writeSnapshot({ transferHistoryStatus: { savedAt: Date.now(), data: transferHistoryStatus } }, generation)
}

export function readCachedLiveSamples(): LiveSamples | undefined {
  return readSnapshot()?.liveSamples?.data
}

export function saveCachedLiveSamples(liveSamples: LiveSamples, generation?: number): void {
  writeSnapshot({ liveSamples: { savedAt: Date.now(), data: liveSamples } }, generation)
}

export function readCachedDashboardStats(): CachedDashboardStatsMap | undefined {
  return readSnapshot()?.dashboardStats?.data
}

export function saveCachedDashboardStats(dashboardStats: CachedDashboardStatsMap, generation?: number): void {
  writeSnapshot({ dashboardStats: { savedAt: Date.now(), data: dashboardStats } }, generation)
}

export function readCachedSupporter(): boolean | undefined {
  return readSnapshot()?.supporter?.data
}

export function saveCachedSupporter(supporter: boolean, generation?: number): void {
  writeSnapshot({ supporter: { savedAt: Date.now(), data: supporter } }, generation)
}

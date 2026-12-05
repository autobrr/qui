/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InstanceResponse, LiveSamples, TorrentResponse, TransferHistoryInstance } from "@/types"

const BOOT_CACHE_KEY = "qui-boot-cache-v1"
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export type CachedDashboardStatsMap = Record<number, Partial<TorrentResponse>>

interface BootSnapshot {
  savedAt: number
  instances?: InstanceResponse[]
  transferHistoryStatus?: TransferHistoryInstance[]
  liveSamples?: LiveSamples
  dashboardStats?: CachedDashboardStatsMap
}

function isBootSnapshot(value: unknown): value is BootSnapshot {
  return typeof value === "object" && value !== null && "savedAt" in value && typeof value.savedAt === "number"
}

function readSnapshot(): BootSnapshot | null {
  if (import.meta.env.MODE === "test") return null
  try {
    const raw = localStorage.getItem(BOOT_CACHE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isBootSnapshot(parsed) || Date.now() - parsed.savedAt > MAX_AGE_MS) {
      localStorage.removeItem(BOOT_CACHE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writeSnapshot(patch: Partial<BootSnapshot>): void {
  if (import.meta.env.MODE === "test") return
  try {
    const current = readSnapshot() ?? { savedAt: Date.now() }
    const next: BootSnapshot = { ...current, ...patch, savedAt: Date.now() }
    localStorage.setItem(BOOT_CACHE_KEY, JSON.stringify(next))
  } catch {
    return
  }
}

export function clearBootCache(): void {
  try {
    localStorage.removeItem(BOOT_CACHE_KEY)
  } catch {
    return
  }
}

export function readCachedInstances(): InstanceResponse[] | undefined {
  return readSnapshot()?.instances
}

export function saveCachedInstances(instances: InstanceResponse[]): void {
  writeSnapshot({ instances })
}

export function readCachedTransferHistoryStatus(): TransferHistoryInstance[] | undefined {
  return readSnapshot()?.transferHistoryStatus
}

export function saveCachedTransferHistoryStatus(transferHistoryStatus: TransferHistoryInstance[]): void {
  writeSnapshot({ transferHistoryStatus })
}

export function readCachedLiveSamples(): LiveSamples | undefined {
  return readSnapshot()?.liveSamples
}

export function saveCachedLiveSamples(liveSamples: LiveSamples): void {
  writeSnapshot({ liveSamples })
}

export function readCachedDashboardStats(): CachedDashboardStatsMap | undefined {
  return readSnapshot()?.dashboardStats
}

export function saveCachedDashboardStats(dashboardStats: CachedDashboardStatsMap): void {
  writeSnapshot({ dashboardStats })
}

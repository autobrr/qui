/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const ALL_INSTANCES_ID = 0

export function isAllInstancesScope(instanceId: number): boolean {
  return instanceId === ALL_INSTANCES_ID
}

export function parseUnifiedInstanceIds(value: unknown): number[] {
  if (typeof value !== "string" || value.trim() === "") {
    return []
  }

  const seen = new Set<number>()
  const parsed: number[] = []

  value.split(",").forEach((entry) => {
    const parsedId = Number.parseInt(entry.trim(), 10)
    if (!Number.isFinite(parsedId) || parsedId <= 0 || seen.has(parsedId)) {
      return
    }
    seen.add(parsedId)
    parsed.push(parsedId)
  })

  return parsed
}

export function normalizeUnifiedInstanceIds(instanceIds: readonly number[], activeInstanceIds: readonly number[]): number[] {
  if (activeInstanceIds.length === 0) {
    return []
  }

  const activeUniqueSorted = Array.from(new Set(activeInstanceIds.filter(id => id > 0))).sort((left, right) => left - right)
  if (activeUniqueSorted.length === 0) {
    return []
  }

  const activeSet = new Set(activeUniqueSorted)
  const selectedFilteredSorted = Array.from(
    new Set(instanceIds.filter(id => activeSet.has(id)))
  ).sort((left, right) => left - right)

  if (selectedFilteredSorted.length === 0) {
    return []
  }

  if (
    selectedFilteredSorted.length === activeUniqueSorted.length &&
    selectedFilteredSorted.every((id, index) => id === activeUniqueSorted[index])
  ) {
    return []
  }

  return selectedFilteredSorted
}

export function encodeUnifiedInstanceIds(instanceIds: readonly number[]): string | undefined {
  if (instanceIds.length === 0) {
    return undefined
  }
  return instanceIds.join(",")
}

export function instanceInitials(names: readonly string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const words = (name.toUpperCase().match(/\p{N}+|[\p{L}\p{M}]+/gu) ?? []).map(word => Array.from(word))
    if (words.length === 0) {
      return ""
    }
    const [[first, ...firstRest], ...later] = words
    const last = later[later.length - 1] ?? []
    const number = /^\p{N}/u.test(last[0] ?? "") ? Array.from(last.join("").replace(/^0+(?=.)/, "")) : []
    const seconds = [
      ...number.slice(0, 1),
      ...later.map(word => word[0]),
      ...later.flatMap(word => word.slice(1)),
      ...firstRest,
    ]
    const candidates = [
      ...(number.length > 1 ? [number.slice(-2).join("")] : []),
      ...(seconds.length > 0 ? seconds.map(second => first + second) : [first]),
      ...Array.from("123456789", digit => first + digit),
    ]
    const initials = candidates.find(candidate => !taken.has(candidate)) ?? candidates[0]
    taken.add(initials)
    return initials
  })
}

export type InstanceConnection = "off" | "connecting" | "connected" | "disconnected"

export function instanceConnection(instance: { isActive: boolean; connected: boolean }, checking: boolean): InstanceConnection {
  if (!instance.isActive) return "off"
  if (instance.connected) return "connected"
  return checking ? "connecting" : "disconnected"
}

export function connectionTestReason(result: { connected: boolean; message: string; error?: string }): string {
  return result.message || result.error || ""
}

export function markInstanceConnected<T extends { id: number; connected: boolean }>(instances: readonly T[], id: number, connected: boolean): T[] {
  return instances.map(instance => instance.id === id ? { ...instance, connected } : instance)
}

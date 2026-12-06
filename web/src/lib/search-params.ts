/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export function pickEnum<const T extends readonly string[]>(value: unknown, allowed: T): T[number] | undefined {
  if (typeof value !== "string") return undefined
  for (const item of allowed) {
    if (item === value) return item
  }
  return undefined
}

export function pickString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

export function pickNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function tabSearchSchema<const T extends readonly string[]>(allowed: T) {
  return {
    parse(search: Record<string, unknown>): { tab?: T[number] } {
      const tab = pickEnum(search?.tab, allowed)
      return tab === undefined ? {} : { tab }
    },
  }
}

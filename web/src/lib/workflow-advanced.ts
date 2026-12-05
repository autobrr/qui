/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export interface AdvancedSettings {
  sortingType: string
  dryRun: boolean
  notify: boolean
  intervalSeconds: number | null
}

export type AdvancedChange = "priority" | "interval" | "dryRun" | "notify"

export function advancedChanges(settings: AdvancedSettings): AdvancedChange[] {
  const changes: AdvancedChange[] = []
  if (settings.sortingType !== "default") changes.push("priority")
  if (settings.intervalSeconds !== null) changes.push("interval")
  if (settings.dryRun) changes.push("dryRun")
  if (!settings.notify) changes.push("notify")
  return changes
}

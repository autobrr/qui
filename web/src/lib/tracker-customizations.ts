/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { IncognitoView } from "@/lib/incognito"
import type { TrackerCustomization } from "@/types"

export interface TrackerDisplayInfo {
  displayName: string
  primaryDomain: string
  isCustomized: boolean
}

export type TrackerCustomizationLookup = Map<string, TrackerDisplayInfo>

const MAX_TRACKER_HOST_CACHE = 2048
const trackerHostCache = new Map<string, string>()

export function extractTrackerHost(tracker: string | undefined | null): string {
  if (!tracker) {
    return ""
  }

  const cached = trackerHostCache.get(tracker)
  if (cached !== undefined) {
    return cached
  }

  const trimmed = tracker.trim()
  if (!trimmed) {
    return ""
  }

  const urlString = trimmed.includes("://") ? trimmed : `//${trimmed}`
  let host: string
  try {
    const url = new URL(urlString, "http://placeholder")
    host = url.hostname.toLowerCase()
  } catch {
    host = hostBeforePathAndPort(trimmed)
  }

  if (trackerHostCache.size >= MAX_TRACKER_HOST_CACHE) {
    trackerHostCache.clear()
  }
  trackerHostCache.set(tracker, host)
  return host
}

function hostBeforePathAndPort(tracker: string): string {
  let host = tracker.toLowerCase()
  const pathIndex = host.indexOf("/")
  if (pathIndex !== -1) {
    host = host.substring(0, pathIndex)
  }
  const portIndex = host.lastIndexOf(":")
  if (portIndex !== -1) {
    host = host.substring(0, portIndex)
  }
  return host
}

export function buildTrackerCustomizationLookup(
  customizations?: TrackerCustomization[] | null
): TrackerCustomizationLookup {
  const lookup = new Map<string, TrackerDisplayInfo>()

  if (!customizations) {
    return lookup
  }

  for (const custom of customizations) {
    const domains = custom.domains
    if (!domains || domains.length === 0) {
      continue
    }

    const primaryDomain = domains[0].toLowerCase()

    for (const domain of domains) {
      const lowerDomain = domain.toLowerCase()
      lookup.set(lowerDomain, {
        displayName: custom.displayName,
        primaryDomain,
        isCustomized: true,
      })
    }
  }

  return lookup
}

const NO_CUSTOMIZATIONS: TrackerCustomizationLookup = new Map()

export interface ShownTracker extends TrackerDisplayInfo {
  host: string
}

const shownTrackerCache = new WeakMap<IncognitoView, WeakMap<TrackerCustomizationLookup, Map<string, ShownTracker>>>()

export function resolveShownTracker(
  tracker: string | undefined | null,
  lookup: TrackerCustomizationLookup | undefined,
  incognito: IncognitoView
): ShownTracker {
  const host = extractTrackerHost(tracker)
  const customizations = lookup ?? NO_CUSTOMIZATIONS
  let byLookup = shownTrackerCache.get(incognito)
  if (!byLookup) {
    byLookup = new WeakMap()
    shownTrackerCache.set(incognito, byLookup)
  }
  let byHost = byLookup.get(customizations)
  if (!byHost) {
    byHost = new Map()
    byLookup.set(customizations, byHost)
  }
  let shown = byHost.get(host)
  if (!shown) {
    shown = shownTrackerOf(host, customizations, incognito)
    byHost.set(host, shown)
  }
  return shown
}

function shownTrackerOf(host: string, lookup: TrackerCustomizationLookup, incognito: IncognitoView): ShownTracker {
  const info = resolveTrackerDisplay(host, lookup)
  if (!incognito.on) return { ...info, host }
  const displayName = incognito.tracker(info.displayName)
  const shownHost = info.displayName === host ? displayName : incognito.tracker(host)
  return { displayName, primaryDomain: displayName, isCustomized: info.isCustomized, host: shownHost }
}

export function resolveTrackerDisplay(
  host: string | undefined | null,
  lookup: TrackerCustomizationLookup
): TrackerDisplayInfo {
  if (!host) {
    return {
      displayName: "",
      primaryDomain: "",
      isCustomized: false,
    }
  }

  const lowerHost = host.toLowerCase()
  const customization = lookup.get(lowerHost)

  if (customization) {
    return customization
  }

  return {
    displayName: lowerHost,
    primaryDomain: lowerHost,
    isCustomized: false,
  }
}

export function getTrackerCustomizationsCacheKey(
  customizations?: TrackerCustomization[] | null
): string {
  if (!customizations || customizations.length === 0) {
    return ""
  }

  const sorted = [...customizations].sort((a, b) => a.id - b.id)
  return sorted.map((c) => `${c.id}:${c.updatedAt}`).join("|")
}

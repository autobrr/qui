/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const DASHBOARD_LAYOUT_SETTING_KEY = "qui-dashboard-layout"

export const DASHBOARD_CARD_IDS = [
  "speed-chart",
  "instances",
  "top-trackers",
  "needs-attention",
  "storage",
  "library",
] as const

export type DashboardCardId = (typeof DASHBOARD_CARD_IDS)[number]

export const DASHBOARD_COLUMN_MODES = ["1-col", "2-col", "3-col"] as const

export type DashboardColumnMode = (typeof DASHBOARD_COLUMN_MODES)[number]

export const DASHBOARD_ZONES = ["top", "col1", "col2", "col3", "bottom"] as const

export type DashboardZoneId = (typeof DASHBOARD_ZONES)[number]

export const DASHBOARD_CHART_HEIGHTS = ["compact", "standard", "tall"] as const

export type DashboardChartHeight = (typeof DASHBOARD_CHART_HEIGHTS)[number]

export const MIN_SPLIT_PERCENT = 35
export const MAX_SPLIT_PERCENT = 78
export const DEFAULT_SPLIT_PERCENT = 72
const SPLIT_SNAP_TICKS = [38, 50, 62, 68, 72] as const

export type DashboardZones = Record<DashboardZoneId, DashboardCardId[]>

export interface DashboardLayout {
  version: 1
  columnMode: DashboardColumnMode
  splitPercent: number
  chartHeight: DashboardChartHeight
  zones: DashboardZones
  knownCards: DashboardCardId[]
}

export interface DashboardCardSpec {
  id: DashboardCardId
  conditional: boolean
  scalableHeight: boolean
}

export const DASHBOARD_CARD_SPECS: Record<DashboardCardId, DashboardCardSpec> = {
  "speed-chart": { id: "speed-chart", conditional: false, scalableHeight: true },
  instances: { id: "instances", conditional: false, scalableHeight: false },
  "top-trackers": { id: "top-trackers", conditional: true, scalableHeight: false },
  "needs-attention": { id: "needs-attention", conditional: true, scalableHeight: false },
  storage: { id: "storage", conditional: true, scalableHeight: false },
  library: { id: "library", conditional: false, scalableHeight: false },
}

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  version: 1,
  columnMode: "2-col",
  splitPercent: DEFAULT_SPLIT_PERCENT,
  chartHeight: "standard",
  zones: {
    top: [],
    col1: ["speed-chart", "instances", "top-trackers"],
    col2: ["needs-attention", "storage", "library"],
    col3: [],
    bottom: [],
  },
  knownCards: [...DASHBOARD_CARD_IDS],
}

export type DashboardPresetId = "default" | "instancesFirst" | "threeColumn" | "calmFocus"

export interface DashboardLayoutPreset {
  id: DashboardPresetId
  layout: DashboardLayout
}

export const DASHBOARD_LAYOUT_PRESETS: readonly DashboardLayoutPreset[] = [
  {
    id: "default",
    layout: DEFAULT_DASHBOARD_LAYOUT,
  },
  {
    id: "instancesFirst",
    layout: {
      version: 1,
      columnMode: "2-col",
      splitPercent: 60,
      chartHeight: "standard",
      zones: {
        top: ["needs-attention", "instances"],
        col1: ["speed-chart", "top-trackers"],
        col2: ["library", "storage"],
        col3: [],
        bottom: [],
      },
      knownCards: [...DASHBOARD_CARD_IDS],
    },
  },
  {
    id: "threeColumn",
    layout: {
      version: 1,
      columnMode: "3-col",
      splitPercent: 66,
      chartHeight: "compact",
      zones: {
        top: ["library"],
        col1: ["speed-chart", "top-trackers"],
        col2: ["instances"],
        col3: ["needs-attention", "storage"],
        bottom: [],
      },
      knownCards: [...DASHBOARD_CARD_IDS],
    },
  },
  {
    id: "calmFocus",
    layout: {
      version: 1,
      columnMode: "1-col",
      splitPercent: DEFAULT_SPLIT_PERCENT,
      chartHeight: "compact",
      zones: {
        top: [],
        col1: ["speed-chart", "instances"],
        col2: [],
        col3: [],
        bottom: [],
      },
      knownCards: [...DASHBOARD_CARD_IDS],
    },
  },
]

const CARD_ID_SET: ReadonlySet<string> = new Set(DASHBOARD_CARD_IDS)

export function isDashboardCardId(value: unknown): value is DashboardCardId {
  return typeof value === "string" && CARD_ID_SET.has(value)
}

export function isDashboardZoneId(value: unknown): value is DashboardZoneId {
  return value === "top" || value === "col1" || value === "col2" || value === "col3" || value === "bottom"
}

const ZONE_DROP_PREFIX = "zone:"

export function zoneDropId(zone: DashboardZoneId): string {
  return `${ZONE_DROP_PREFIX}${zone}`
}

export function parseZoneDropId(value: string): DashboardZoneId | null {
  if (!value.startsWith(ZONE_DROP_PREFIX)) return null
  const candidate = value.slice(ZONE_DROP_PREFIX.length)
  return isDashboardZoneId(candidate) ? candidate : null
}

export function cloneDashboardLayout(layout: DashboardLayout): DashboardLayout {
  return {
    version: 1,
    columnMode: layout.columnMode,
    splitPercent: layout.splitPercent,
    chartHeight: layout.chartHeight,
    zones: {
      top: [...layout.zones.top],
      col1: [...layout.zones.col1],
      col2: [...layout.zones.col2],
      col3: [...layout.zones.col3],
      bottom: [...layout.zones.bottom],
    },
    knownCards: [...layout.knownCards],
  }
}

export function clampSplitPercent(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_SPLIT_PERCENT
  return Math.max(MIN_SPLIT_PERCENT, Math.min(MAX_SPLIT_PERCENT, Math.round(raw)))
}

export function snapSplitPercent(raw: number): number {
  const clamped = clampSplitPercent(raw)
  for (const tick of SPLIT_SNAP_TICKS) {
    if (Math.abs(clamped - tick) <= 2) return tick
  }
  return clamped
}

export function activeZonesForMode(mode: DashboardColumnMode): readonly DashboardZoneId[] {
  switch (mode) {
    case "1-col":
      return ["top", "col1", "bottom"]
    case "2-col":
      return ["top", "col1", "col2", "bottom"]
    case "3-col":
      return ["top", "col1", "col2", "col3", "bottom"]
  }
}

export function allPlacedCards(layout: DashboardLayout): DashboardCardId[] {
  return [
    ...layout.zones.top,
    ...layout.zones.col1,
    ...layout.zones.col2,
    ...layout.zones.col3,
    ...layout.zones.bottom,
  ]
}

export function hiddenCardIds(layout: DashboardLayout): DashboardCardId[] {
  const placed = new Set(allPlacedCards(layout))
  return DASHBOARD_CARD_IDS.filter(id => !placed.has(id))
}

export function newCardIds(layout: DashboardLayout): DashboardCardId[] {
  const placed = new Set(allPlacedCards(layout))
  const known = new Set(layout.knownCards)
  return DASHBOARD_CARD_IDS.filter(id => !placed.has(id) && !known.has(id))
}

export function findZoneOfCard(zones: DashboardZones, id: DashboardCardId): DashboardZoneId | null {
  for (const zone of DASHBOARD_ZONES) {
    if (zones[zone].includes(id)) return zone
  }
  return null
}

function normalizeZonesForMode(zones: DashboardZones, mode: DashboardColumnMode): DashboardZones {
  const seen = new Set<DashboardCardId>()
  const take = (list: readonly DashboardCardId[]): DashboardCardId[] => {
    const out: DashboardCardId[] = []
    for (const id of list) {
      if (!seen.has(id)) {
        seen.add(id)
        out.push(id)
      }
    }
    return out
  }

  const top = take(zones.top)
  const col1 = take(zones.col1)
  const col2 = take(zones.col2)
  const col3 = take(zones.col3)
  const bottom = take(zones.bottom)

  if (mode === "1-col") {
    return { top, col1: [...col1, ...col2, ...col3], col2: [], col3: [], bottom }
  }
  if (mode === "2-col") {
    return { top, col1, col2: [...col2, ...col3], col3: [], bottom }
  }
  return { top, col1, col2, col3, bottom }
}

export function setLayoutColumnMode(layout: DashboardLayout, mode: DashboardColumnMode): DashboardLayout {
  const next = cloneDashboardLayout(layout)
  next.columnMode = mode
  next.zones = normalizeZonesForMode(next.zones, mode)
  if (mode === "2-col" && (next.splitPercent < MIN_SPLIT_PERCENT || next.splitPercent > MAX_SPLIT_PERCENT)) {
    next.splitPercent = DEFAULT_SPLIT_PERCENT
  }
  return next
}

export function moveCardToZone(
  layout: DashboardLayout,
  id: DashboardCardId,
  targetZone: DashboardZoneId,
  insertIndex?: number
): DashboardLayout {
  const activeZones = activeZonesForMode(layout.columnMode)
  if (!activeZones.includes(targetZone)) return layout
  const sourceZone = findZoneOfCard(layout.zones, id)
  if (!sourceZone) return layout

  const next = cloneDashboardLayout(layout)
  next.zones[sourceZone] = next.zones[sourceZone].filter(item => item !== id)
  const destination = next.zones[targetZone]
  const index = insertIndex === undefined
    ? destination.length
    : Math.max(0, Math.min(destination.length, insertIndex))
  destination.splice(index, 0, id)
  return next
}

export function reorderCardInZone(
  layout: DashboardLayout,
  zone: DashboardZoneId,
  fromIndex: number,
  toIndex: number
): DashboardLayout {
  const list = layout.zones[zone]
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= list.length || toIndex >= list.length || fromIndex === toIndex) {
    return layout
  }
  const next = cloneDashboardLayout(layout)
  const [moved] = next.zones[zone].splice(fromIndex, 1)
  if (moved) next.zones[zone].splice(toIndex, 0, moved)
  return next
}

export function reorderCardInFlatOrder(
  layout: DashboardLayout,
  id: DashboardCardId,
  delta: -1 | 1
): DashboardLayout {
  const flat = allPlacedCards(layout)
  const index = flat.indexOf(id)
  const targetIndex = index + delta
  if (index < 0 || targetIndex < 0 || targetIndex >= flat.length) return layout

  const neighborId = flat[targetIndex]
  const sourceZone = findZoneOfCard(layout.zones, id)
  const targetZone = findZoneOfCard(layout.zones, neighborId)
  if (!sourceZone || !targetZone) return layout

  if (sourceZone === targetZone) {
    const sourceIndex = layout.zones[sourceZone].indexOf(id)
    const destIndex = layout.zones[targetZone].indexOf(neighborId)
    return reorderCardInZone(layout, sourceZone, sourceIndex, destIndex)
  }

  const destIndex = layout.zones[targetZone].indexOf(neighborId)
  return moveCardToZone(layout, id, targetZone, delta < 0 ? destIndex : destIndex + 1)
}

export function hideCard(layout: DashboardLayout, id: DashboardCardId): DashboardLayout {
  const source = findZoneOfCard(layout.zones, id)
  if (!source) return layout
  const next = cloneDashboardLayout(layout)
  next.zones[source] = next.zones[source].filter(item => item !== id)
  return next
}

export function addCard(layout: DashboardLayout, id: DashboardCardId): DashboardLayout {
  if (findZoneOfCard(layout.zones, id) !== null) return layout
  const next = cloneDashboardLayout(layout)
  const isSideCard = id === "needs-attention" || id === "storage" || id === "library"
  const target: DashboardZoneId = isSideCard && next.columnMode !== "1-col" ? "col2" : "col1"
  next.zones[target].push(id)
  if (!next.knownCards.includes(id)) next.knownCards.push(id)
  return next
}

export function acknowledgeKnownCards(layout: DashboardLayout): DashboardLayout {
  const next = cloneDashboardLayout(layout)
  next.knownCards = [...DASHBOARD_CARD_IDS]
  return next
}

export function isDashboardLayoutEqual(a: DashboardLayout, b: DashboardLayout): boolean {
  if (a.columnMode !== b.columnMode || a.splitPercent !== b.splitPercent || a.chartHeight !== b.chartHeight) {
    return false
  }
  for (const zone of DASHBOARD_ZONES) {
    const left = a.zones[zone]
    const right = b.zones[zone]
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) {
      if (left[i] !== right[i]) return false
    }
  }
  return true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isColumnMode(value: unknown): value is DashboardColumnMode {
  return value === "1-col" || value === "2-col" || value === "3-col"
}

function isChartHeight(value: unknown): value is DashboardChartHeight {
  return value === "compact" || value === "standard" || value === "tall"
}

function parseCardList(value: unknown): DashboardCardId[] {
  return Array.isArray(value) ? value.filter(isDashboardCardId) : []
}

export function parseDashboardLayout(raw: string): DashboardLayout {
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    return cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT)
  }
  if (!isRecord(parsedJson)) return cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT)
  if (parsedJson.version !== undefined && parsedJson.version !== 1) {
    return cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT)
  }
  if (!isRecord(parsedJson.zones)) return cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT)

  const columnMode: DashboardColumnMode = isColumnMode(parsedJson.columnMode) ? parsedJson.columnMode : "2-col"
  const splitPercent = typeof parsedJson.splitPercent === "number" ? clampSplitPercent(parsedJson.splitPercent) : DEFAULT_SPLIT_PERCENT
  const chartHeight: DashboardChartHeight = isChartHeight(parsedJson.chartHeight) ? parsedJson.chartHeight : "standard"

  const rawZones: DashboardZones = {
    top: parseCardList(parsedJson.zones.top),
    col1: parseCardList(parsedJson.zones.col1),
    col2: parseCardList(parsedJson.zones.col2),
    col3: parseCardList(parsedJson.zones.col3),
    bottom: parseCardList(parsedJson.zones.bottom),
  }

  const zones = normalizeZonesForMode(rawZones, columnMode)
  const placedCount =
    zones.top.length +
    zones.col1.length +
    zones.col2.length +
    zones.col3.length +
    zones.bottom.length

  if (placedCount === 0) return cloneDashboardLayout(DEFAULT_DASHBOARD_LAYOUT)

  const parsedKnown = parseCardList(parsedJson.knownCards)
  const knownCards = parsedKnown.length > 0 ? [...new Set(parsedKnown)] : [...DASHBOARD_CARD_IDS]

  return {
    version: 1,
    columnMode,
    splitPercent,
    chartHeight,
    zones,
    knownCards,
  }
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import i18n from "@/i18n"
import type { DateTimePreferences } from "@/hooks/usePersistedDateTimePreferences"

type RelativeUnit = "second" | "minute" | "hour" | "day" | "week" | "month" | "year"

function translateCommon(key: string, options?: Record<string, unknown>): string {
  return i18n.t(key, { ns: "common", ...options })
}

function getCurrentLanguage(): string {
  return i18n.resolvedLanguage || i18n.language || "en"
}

function getDisplayLocales(): string[] {
  const language = getCurrentLanguage()
  const baseLanguage = language.split("-")[0]
  return Array.from(new Set([language, baseLanguage, "en"]))
}

function getDateLocales(style: "iso" | "us" | "eu"): string[] {
  const baseLanguage = getCurrentLanguage().split("-")[0]

  switch (style) {
    case "iso":
      return Array.from(new Set([`${baseLanguage}-CA`, ...getDisplayLocales(), "en-CA"]))
    case "us":
      return Array.from(new Set([`${baseLanguage}-US`, ...getDisplayLocales(), "en-US"]))
    case "eu":
      return Array.from(new Set([`${baseLanguage}-GB`, ...getDisplayLocales(), "en-GB"]))
  }
}

function getStoredPreferences(): DateTimePreferences {
  try {
    const stored = localStorage.getItem("qui-datetime-preferences")
    if (stored) {
      const parsed = JSON.parse(stored)
      return {
        timezone: parsed.timezone || "UTC",
        timeFormat: parsed.timeFormat || "24h",
        dateFormat: parsed.dateFormat || "iso",
      }
    }
  } catch (error) {
    console.error("Failed to load date/time preferences:", error)
  }

  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    timeFormat: "24h",
    dateFormat: "iso",
  }
}

function getNotAvailable(): string {
  return translateCommon("dateTime.na")
}

function getRelativeUnitLabel(value: number, unit: RelativeUnit): string {
  return translateCommon(`dateTime.units.${unit}`, { count: value })
}

function formatRelativeUnit(value: number, unit: RelativeUnit, addSuffix: boolean, isFuture: boolean): string {
  if (value <= 0) {
    return translateCommon("dateTime.justNow")
  }

  const label = getRelativeUnitLabel(value, unit)
  if (!addSuffix) {
    return label
  }

  return translateCommon(isFuture ? "dateTime.future" : "dateTime.past", { value: label })
}

function getRelativeParts(absDiffMs: number): { value: number; unit: RelativeUnit } {
  const diffSec = Math.floor(absDiffMs / 1000)
  const diffMin = Math.floor(diffSec / 60)
  const diffHour = Math.floor(diffMin / 60)
  const diffDay = Math.floor(diffHour / 24)
  const diffWeek = Math.floor(diffDay / 7)
  const diffMonth = Math.floor(diffDay / 30)
  const diffYear = Math.floor(diffDay / 365)

  if (diffSec < 60) return { value: 0, unit: "second" }
  if (diffMin < 60) return { value: diffMin, unit: "minute" }
  if (diffHour < 24) return { value: diffHour, unit: "hour" }
  if (diffDay < 7) return { value: diffDay, unit: "day" }
  if (diffWeek < 4) return { value: diffWeek, unit: "week" }
  if (diffMonth < 12 && diffMonth > 0) return { value: diffMonth, unit: "month" }
  if (diffYear > 0) return { value: diffYear, unit: "year" }
  if (diffWeek > 0) return { value: diffWeek, unit: "week" }
  if (diffDay > 0) return { value: diffDay, unit: "day" }
  return { value: 0, unit: "second" }
}

function formatRelativeToNow(date: Date, addSuffix = true): string {
  const diffMs = date.getTime() - Date.now()
  const isFuture = diffMs > 0
  const { value, unit } = getRelativeParts(Math.abs(diffMs))

  if (value === 0) {
    return translateCommon("dateTime.justNow")
  }

  return formatRelativeUnit(value, unit, addSuffix, isFuture)
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()
const dateAndTimeFormatterCache = new Map<string, { dateFormatter?: Intl.DateTimeFormat; timeFormatter: Intl.DateTimeFormat }>()
const timeOnlyFormatterCache = new Map<string, Intl.DateTimeFormat>()
const MAX_TIMESTAMP_CACHE = 4096
let timestampCacheScope = ""
const timestampFormatCache = new Map<number, string>()

function getFormatter(locales: string[], options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify([locales, options])
  let formatter = formatterCache.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locales, options)
    formatterCache.set(key, formatter)
  }
  return formatter
}

function getDateAndTimeFormatters(preferences: DateTimePreferences, includeSeconds: boolean) {
  const language = getCurrentLanguage()
  const key = `${language}|${preferences.dateFormat}|${preferences.timezone ?? ""}|${preferences.timeFormat}|${includeSeconds ? "1" : "0"}`
  let cached = dateAndTimeFormatterCache.get(key)
  if (cached) {
    return { key, formatters: cached }
  }

  const timeZone = preferences.timezone
  const hour12 = preferences.timeFormat === "12h"
  const secondOption = includeSeconds ? { second: "2-digit" as const } : {}

  switch (preferences.dateFormat) {
    case "iso":
      cached = {
        dateFormatter: getFormatter(getDateLocales("iso"), {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }),
        timeFormatter: getFormatter(getDisplayLocales(), {
          timeZone,
          hour: "2-digit",
          minute: "2-digit",
          ...secondOption,
          hour12,
        }),
      }
      break
    case "us":
      cached = {
        timeFormatter: getFormatter(getDateLocales("us"), {
          timeZone,
          month: "2-digit",
          day: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          ...secondOption,
          hour12,
        }),
      }
      break
    case "eu":
      cached = {
        timeFormatter: getFormatter(getDateLocales("eu"), {
          timeZone,
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          ...secondOption,
          hour12,
        }),
      }
      break
    default:
      cached = {
        timeFormatter: getFormatter(getDisplayLocales(), {
          timeZone,
          hour: "2-digit",
          minute: "2-digit",
          ...secondOption,
          hour12,
        }),
      }
      break
  }

  dateAndTimeFormatterCache.set(key, cached)
  return { key, formatters: cached }
}

function formatDateAndTime(timestamp: number, preferences: DateTimePreferences, includeSeconds = false): string {
  const { key, formatters } = getDateAndTimeFormatters(preferences, includeSeconds)
  if (timestampCacheScope !== key) {
    timestampCacheScope = key
    timestampFormatCache.clear()
  }

  const cached = timestampFormatCache.get(timestamp)
  if (cached !== undefined) {
    return cached
  }

  const date = new Date(timestamp * 1000)
  const formatted = formatters.dateFormatter
    ? `${formatters.dateFormatter.format(date)} ${formatters.timeFormatter.format(date)}`
    : formatters.timeFormatter.format(date)

  if (timestampFormatCache.size >= MAX_TIMESTAMP_CACHE) {
    timestampFormatCache.clear()
  }
  timestampFormatCache.set(timestamp, formatted)
  return formatted
}

function formatDateOnlyAbsolute(date: Date, preferences: { dateFormat: DateTimePreferences["dateFormat"]; timezone?: string }, weekday?: "short"): string {
  const timeZone = preferences.timezone

  switch (preferences.dateFormat) {
    case "iso":
      return getFormatter(getDateLocales("iso"), {
        timeZone,
        weekday,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date)
    case "us":
      return getFormatter(getDateLocales("us"), {
        timeZone,
        weekday,
        month: "2-digit",
        day: "2-digit",
        year: "numeric",
      }).format(date)
    case "eu":
      return getFormatter(getDateLocales("eu"), {
        timeZone,
        weekday,
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(date)
    default:
      return getFormatter(getDisplayLocales(), { timeZone }).format(date)
  }
}

export function formatCalendarDay(date: Date, preferences: DateTimePreferences, weekday?: "short"): string {
  return formatDateOnlyAbsolute(date, { dateFormat: preferences.dateFormat === "relative" ? "iso" : preferences.dateFormat }, weekday)
}

export function formatTimestamp(timestamp: number, preferences?: DateTimePreferences, includeSeconds = false): string {
  if (!timestamp || timestamp === 0) return getNotAvailable()

  const prefs = preferences || getStoredPreferences()

  if (prefs.dateFormat === "relative") {
    return formatRelativeToNow(new Date(timestamp * 1000))
  }

  try {
    return formatDateAndTime(timestamp, prefs, includeSeconds)
  } catch (error) {
    console.error("Error formatting timestamp:", error)
    return new Date(timestamp * 1000).toLocaleString(getDisplayLocales())
  }
}

export function formatDateOnly(timestamp: number, preferences?: DateTimePreferences): string {
  if (!timestamp || timestamp === 0) return getNotAvailable()

  const prefs = preferences || getStoredPreferences()
  const date = new Date(timestamp * 1000)

  if (prefs.dateFormat === "relative") {
    const diffMs = Date.now() - date.getTime()
    const diffDay = Math.floor(diffMs / (1000 * 60 * 60 * 24))

    if (diffDay === 0 && diffMs >= 0) return translateCommon("dateTime.today")
    if (diffDay === 1) return translateCommon("dateTime.yesterday")
    if (diffDay > 1 && diffDay < 7) return formatRelativeUnit(diffDay, "day", true, false)

    return formatRelativeToNow(date)
  }

  try {
    return formatDateOnlyAbsolute(date, prefs)
  } catch (error) {
    console.error("Error formatting date:", error)
    return new Date(timestamp * 1000).toLocaleDateString(getDisplayLocales())
  }
}

function getTimeOnlyFormatter(preferences: DateTimePreferences, includeSeconds: boolean): Intl.DateTimeFormat {
  const language = getCurrentLanguage()
  const key = `${language}|${preferences.timezone ?? ""}|${preferences.timeFormat}|${includeSeconds ? "1" : "0"}`
  let formatter = timeOnlyFormatterCache.get(key)
  if (!formatter) {
    formatter = getFormatter(getDisplayLocales(), {
      timeZone: preferences.timezone,
      hour: "2-digit",
      minute: "2-digit",
      ...(includeSeconds ? { second: "2-digit" as const } : {}),
      hour12: preferences.timeFormat === "12h",
    })
    timeOnlyFormatterCache.set(key, formatter)
  }
  return formatter
}

export function formatTimeOnly(timestamp: number, preferences?: DateTimePreferences, includeSeconds = false): string {
  if (!timestamp || timestamp === 0) return getNotAvailable()

  const prefs = preferences || getStoredPreferences()
  const date = new Date(timestamp * 1000)

  try {
    return getTimeOnlyFormatter(prefs, includeSeconds).format(date)
  } catch (error) {
    console.error("Error formatting time:", error)
    return date.toLocaleTimeString(getDisplayLocales())
  }
}

const narrowAgeFormatters = new Map<string, Intl.NumberFormat>()

export function formatNarrowAge(ageMs: number): string {
  const minutes = Math.max(1, Math.floor(ageMs / 60000))
  const [value, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 24 * 60 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / (24 * 60)), "day"]
  const locales = getDisplayLocales()
  const key = `${locales.join(",")}|${unit}`
  let formatter = narrowAgeFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(locales, { style: "unit", unit, unitDisplay: "narrow" })
    narrowAgeFormatters.set(key, formatter)
  }
  return formatter.format(value)
}

export function formatClockTime(date: Date, preferences?: DateTimePreferences, now = new Date()): string {
  const prefs = preferences || getStoredPreferences()
  const hour12 = prefs.timeFormat === "12h"
  try {
    return formatClockTimeIn(date, now, prefs.timezone, hour12)
  } catch (error) {
    console.error("Error formatting time:", error)
    return formatClockTimeIn(date, now, undefined, hour12)
  }
}

export function isSameDay(a: Date, b: Date, timeZone: string | undefined): boolean {
  try {
    return isSameDayIn(a, b, timeZone)
  } catch (error) {
    console.error("Error comparing days:", error)
    return isSameDayIn(a, b, undefined)
  }
}

function isSameDayIn(a: Date, b: Date, timeZone: string | undefined): boolean {
  const day = getFormatter(["en-CA"], { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
  return day.format(a) === day.format(b)
}

function formatClockTimeIn(date: Date, now: Date, timeZone: string | undefined, hour12: boolean): string {
  const today = isSameDayIn(date, now, timeZone)

  return getFormatter(getDisplayLocales(), {
    timeZone,
    ...(today ? {} : { weekday: "short" as const }),
    hour: "2-digit",
    minute: "2-digit",
    hour12,
  }).format(date)
}

export function formatDate(date: Date, preferences?: DateTimePreferences): string {
  const timestamp = Math.floor(date.getTime() / 1000)
  return formatTimestamp(timestamp, preferences)
}

export function formatISOTimestamp(isoTimestamp: string, preferences?: DateTimePreferences): string {
  if (!isoTimestamp) return getNotAvailable()

  try {
    const date = new Date(isoTimestamp)
    if (Number.isNaN(date.getTime())) return isoTimestamp

    const timestamp = Math.floor(date.getTime() / 1000)
    return formatTimestamp(timestamp, preferences)
  } catch {
    return isoTimestamp
  }
}

export function formatRelativeTime(value?: string | number | Date | null, addSuffix = true): string {
  if (value === undefined || value === null) {
    return "—"
  }

  const date = value instanceof Date ? value : new Date(typeof value === "number" ? value * 1000 : value)
  if (Number.isNaN(date.getTime())) {
    return "—"
  }

  return formatRelativeToNow(date, addSuffix)
}

export function formatTimeHMS(date: Date): string {
  const hours = date.getHours().toString().padStart(2, "0")
  const minutes = date.getMinutes().toString().padStart(2, "0")
  const seconds = date.getSeconds().toString().padStart(2, "0")
  return `${hours}:${minutes}:${seconds}`
}

export function isNeverCompletedTimestamp(ts: number | undefined | null): boolean {
  return !ts || ts <= 86400 || ts === 4294967295
}

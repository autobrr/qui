/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

import type { Theme } from "@/config/themes"
import { isDemo } from "@/lib/demo"
import { oklchToHex } from "@/utils/oklchToHex"
import { themeLook } from "@/utils/themeLook"

export type StoredThemeMode = "light" | "dark" | "auto"

const MODE_KEY = isDemo ? "qui-demo-theme" : "theme"
const THEME_ID_KEY = "color-theme"
const THEME_CACHE_KEY = "theme-cache"
const CRITICAL_VARS_KEY = "theme-critical-vars"
const LIGHT_ONLY_KEY = "theme-light-only"
const DARK_ONLY_KEY = "theme-dark-only"

const VISIT_CHANGE_EVENT = "qui-default-theme-visit-changed"

export function asksForDefaultTheme(search: string): boolean {
  return new URLSearchParams(search).get("theme") === "default"
}

let visitActive = typeof window !== "undefined" && asksForDefaultTheme(window.location.search)
let visitMode: StoredThemeMode | null = null

export function isDefaultThemeVisit(): boolean {
  return visitActive
}

export function endDefaultThemeVisit(): void {
  if (!visitActive) return
  visitActive = false
  visitMode = null
  window.dispatchEvent(new Event(VISIT_CHANGE_EVENT))
}

function subscribeVisit(callback: () => void): () => void {
  window.addEventListener(VISIT_CHANGE_EVENT, callback)
  return () => window.removeEventListener(VISIT_CHANGE_EVENT, callback)
}

export function useDefaultThemeVisit(): boolean {
  return useSyncExternalStore(subscribeVisit, isDefaultThemeVisit)
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    return
  }
}

export function storedThemeId(): string | null {
  return visitActive ? null : read(THEME_ID_KEY)
}

export function storeThemeId(themeId: string): void {
  if (!visitActive) write(THEME_ID_KEY, themeId)
}

export function storedMode(): StoredThemeMode | null {
  if (visitActive && visitMode) return visitMode
  const mode = read(MODE_KEY)
  return mode === "light" || mode === "dark" || mode === "auto" ? mode : null
}

export function storeMode(mode: StoredThemeMode): void {
  if (visitActive) visitMode = mode
  else write(MODE_KEY, mode)
}

const BOOT_VAR_NAMES = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--muted",
  "--muted-foreground",
  "--border",
  "--primary",
  "--primary-foreground",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-border",
] as const

export function cacheAppliedTheme(theme: Theme, cssVars: Record<string, string>): void {
  if (visitActive) return
  write(LIGHT_ONLY_KEY, themeLook(theme, true).dark ? null : "true")
  write(DARK_ONLY_KEY, themeLook(theme, false).dark ? "true" : null)
  write(THEME_CACHE_KEY, JSON.stringify({
    id: theme.id,
    name: theme.name,
    description: theme.description,
    isPremium: theme.isPremium,
    variations: theme.variations,
    cssVars: theme.cssVars,
    isCustom: theme.isCustom,
    rawCss: theme.rawCss,
  }))
  const background = cssVars["--background"]
  if (background) {
    const vars: Record<string, string> = {}
    for (const name of BOOT_VAR_NAMES) {
      if (cssVars[name]) vars[name] = cssVars[name]
    }
    const bgHex = background.includes("oklch") || background.startsWith("#") || background.startsWith("rgb")
      ? oklchToHex(background)
      : undefined
    write(CRITICAL_VARS_KEY, JSON.stringify({
      background,
      foreground: cssVars["--foreground"] || "",
      ...(bgHex ? { bgHex } : {}),
      vars,
    }))
  }
}

export function cachedThemeJson(): string | null {
  return visitActive ? null : read(THEME_CACHE_KEY)
}

export function cachedBackground(): string {
  const raw = visitActive ? null : read(CRITICAL_VARS_KEY)
  try {
    const vars = raw ? JSON.parse(raw) as { background?: string } : null
    return (vars?.background ?? "").trim()
  } catch {
    return ""
  }
}

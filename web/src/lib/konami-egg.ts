/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"
import { isClientSettingsLoaded, parseJsonBoolean, subscribeClientSettingsLoaded, useClientSetting, writeClientSetting } from "@/lib/client-settings"

const FOUND_KEY = "qui-konami-found"
const FOUND = { defaultValue: false, parse: parseJsonBoolean }
const KONAMI_CODE = ["arrowup", "arrowup", "arrowdown", "arrowdown", "arrowleft", "arrowright", "arrowleft", "arrowright", "b", "a"]
const TAPS_TO_OPEN = 7
const LONGEST_TAP_GAP_MS = 600

let opens = 0
let leftAt = 0
let recentKeys: string[] = []
let taps = 0
let lastTapAt = 0
const readers = new Set<() => void>()

function tellReaders() {
  for (const reader of readers) reader()
}

function saveFound() {
  if (opens > 0 && isClientSettingsLoaded()) writeClientSetting(FOUND_KEY, true)
}

subscribeClientSettingsLoaded(saveFound)

function open() {
  opens += 1
  saveFound()
  tellReaders()
}

function pressedKey({ key, code }: KeyboardEvent): string {
  if (code === "KeyB") return "b"
  if (code === "KeyA") return "a"
  return key.toLowerCase()
}

function readKey(event: KeyboardEvent) {
  recentKeys = [...recentKeys, pressedKey(event)].slice(-KONAMI_CODE.length)
  if (KONAMI_CODE.every((key, index) => recentKeys[index] === key)) open()
}

function readOn(): boolean {
  return opens !== leftAt
}

function markLeft() {
  leftAt = opens
  tellReaders()
}

const testCustomThemePreview = import.meta.env.MODE === "test"
  ? await import("@/lib/custom-theme-preview")
  : null

function leave() {
  if (!readOn()) return
  markLeft()
  if (testCustomThemePreview) {
    void testCustomThemePreview.endCustomThemePreview()
    return
  }
  void import("@/lib/custom-theme-preview").then(m => m.endCustomThemePreview())
}

function readThemeChange(event: Event) {
  if (event instanceof CustomEvent && event.detail.isSystemChange === false) leave()
}

function subscribe(reader: () => void): () => void {
  readers.add(reader)
  if (readers.size === 1) {
    recentKeys = []
    window.addEventListener("keydown", readKey, true)
    window.addEventListener("themechange", readThemeChange)
  }
  return () => {
    readers.delete(reader)
    if (readers.size > 0) return
    window.removeEventListener("keydown", readKey, true)
    window.removeEventListener("themechange", readThemeChange)
    leave()
  }
}

function readOpens(): number {
  return opens
}

export function useKonamiEggOpens(): number {
  return useSyncExternalStore(subscribe, readOpens)
}

export function useKonamiEggOn(): boolean {
  return useSyncExternalStore(subscribe, readOn)
}

export function paintKonamiLook(css: string) {
  if (testCustomThemePreview) {
    testCustomThemePreview.previewCustomTheme(css, markLeft)
    return
  }
  void import("@/lib/custom-theme-preview").then(m => m.previewCustomTheme(css, markLeft))
}

export function tapKonamiEgg(at: number): boolean {
  taps = at - lastTapAt <= LONGEST_TAP_GAP_MS ? taps + 1 : 1
  lastTapAt = at
  if (taps < TAPS_TO_OPEN) return false
  taps = 0
  open()
  return true
}

export function useKonamiEggFound(): boolean {
  const [found] = useClientSetting(FOUND_KEY, FOUND)
  return found
}

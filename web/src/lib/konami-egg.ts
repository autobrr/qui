/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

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

function open() {
  opens += 1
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

function subscribe(reader: () => void): () => void {
  readers.add(reader)
  if (readers.size === 1) {
    recentKeys = []
    window.addEventListener("keydown", readKey, true)
  }
  return () => {
    readers.delete(reader)
    if (readers.size === 0) window.removeEventListener("keydown", readKey, true)
  }
}

function readOpens(): number {
  return opens
}

export function useKonamiEggOpens(): number {
  return useSyncExternalStore(subscribe, readOpens)
}

function readOn(): boolean {
  return opens !== leftAt
}

export function useKonamiEggOn(): boolean {
  return useSyncExternalStore(subscribe, readOn)
}

export function leaveKonamiEgg() {
  leftAt = opens
  tellReaders()
}

export function tapKonamiEgg(at: number): boolean {
  taps = at - lastTapAt <= LONGEST_TAP_GAP_MS ? taps + 1 : 1
  lastTapAt = at
  if (taps < TAPS_TO_OPEN) return false
  taps = 0
  open()
  return true
}

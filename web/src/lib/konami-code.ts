/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

const KONAMI_CODE = ["arrowup", "arrowup", "arrowdown", "arrowdown", "arrowleft", "arrowright", "arrowleft", "arrowright", "b", "a"]

let entries = 0

function pressedKey({ key, code }: KeyboardEvent): string {
  if (code === "KeyB") return "b"
  if (code === "KeyA") return "a"
  return key.toLowerCase()
}

function subscribe(notify: () => void): () => void {
  let recent: string[] = []
  const readKey = (event: KeyboardEvent) => {
    recent = [...recent, pressedKey(event)].slice(-KONAMI_CODE.length)
    if (!KONAMI_CODE.every((key, index) => recent[index] === key)) return
    entries += 1
    notify()
  }
  window.addEventListener("keydown", readKey, true)
  return () => window.removeEventListener("keydown", readKey, true)
}

function readEntries(): number {
  return entries
}

export function useKonamiCodeEntries(): number {
  return useSyncExternalStore(subscribe, readEntries)
}

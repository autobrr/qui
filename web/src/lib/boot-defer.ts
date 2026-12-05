/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"

let ready = import.meta.env.MODE === "test"
let scheduled = false
const listeners = new Set<() => void>()

function markReady(): void {
  if (ready) return
  ready = true
  listeners.forEach(listener => listener())
  listeners.clear()
}

function schedule(): void {
  if (ready || scheduled || typeof window === "undefined") return
  scheduled = true
  const release = () => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(markReady, { timeout: 350 })
    } else {
      window.setTimeout(markReady, 250)
    }
  }
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => window.requestAnimationFrame(release))
  } else {
    window.setTimeout(markReady, 250)
  }
}

function subscribe(listener: () => void): () => void {
  if (ready) return () => {}
  listeners.add(listener)
  schedule()
  return () => {
    listeners.delete(listener)
  }
}

export function onBootDeferred(listener: () => void): () => void {
  if (ready) {
    listener()
    return () => {}
  }
  return subscribe(listener)
}

export function flushBootDefer(): void {
  markReady()
}

export function useBootDeferred(): boolean {
  return useSyncExternalStore(subscribe, () => ready, () => true)
}

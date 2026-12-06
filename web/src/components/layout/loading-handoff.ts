/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const HANDOFF_MS = 300

let shownAt: number | undefined
let hiddenAt: number | undefined

export function trackShellSkeleton(node: HTMLElement | null) {
  if (node === null) return
  shownAt = performance.now()
  hiddenAt = undefined
  return () => {
    hiddenAt = performance.now()
  }
}

export function shellSkeletonAge(now = performance.now()): number {
  if (shownAt === undefined) return 0
  if (hiddenAt !== undefined && now - hiddenAt > HANDOFF_MS) return 0
  return Math.round(now - shownAt)
}

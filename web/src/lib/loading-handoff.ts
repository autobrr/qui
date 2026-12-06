/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState, type CSSProperties } from "react"

const HANDOFF_MS = 300
const SHOWN_WITHOUT_WAIT_MS = 60_000

function createWait() {
  let startedAt: number | undefined
  let showing = 0
  let endedAt = 0

  const age = (now: number): number => {
    if (startedAt === undefined) return 0
    if (showing === 0 && now - endedAt > HANDOFF_MS) return 0
    return Math.round(now - startedAt)
  }

  const show = (since?: number) => {
    const now = performance.now()
    if (age(now) === 0) startedAt = since ?? now
    showing += 1
    return () => {
      showing -= 1
      endedAt = performance.now()
    }
  }

  return { age, show }
}

const pageLoad = createWait()
const shellSkeleton = createWait()

let removeBootShell: (() => void) | undefined

export function adoptBootShell(shell: HTMLElement | null) {
  if (shell === null) return
  const [appear] = shell.getAnimations()
  const startedAt = appear === undefined ? performance.now() - SHOWN_WITHOUT_WAIT_MS : appear.startTime
  const hide = pageLoad.show(typeof startedAt === "number" ? startedAt : undefined)
  removeBootShell = () => {
    shell.remove()
    hide()
  }
}

export function dropBootShell() {
  removeBootShell?.()
  removeBootShell = undefined
}

export function trackPageLoader(node: Element | null) {
  if (node === null) return
  const hide = pageLoad.show()
  dropBootShell()
  return hide
}

export function trackShellSkeleton(node: Element | null) {
  if (node === null) return
  const hideLoader = trackPageLoader(node)
  const hideSkeleton = shellSkeleton.show()
  return () => {
    hideLoader?.()
    hideSkeleton()
  }
}

export function loadingAge(now = performance.now()): number {
  return pageLoad.age(now)
}

export function shellSkeletonAge(now = performance.now()): number {
  return shellSkeleton.age(now)
}

type LoadingAgeStyle = CSSProperties & Record<"--loading-age", string>

function loadingAgeStyle(): LoadingAgeStyle | undefined {
  const age = loadingAge()
  return age > 0 ? { "--loading-age": `${age}ms` } : undefined
}

function keepWait(node: Element | null) {
  if (node === null) return
  return pageLoad.show()
}

export function useLoadingWait() {
  const [style] = useState(loadingAgeStyle)
  return { ref: keepWait, style }
}

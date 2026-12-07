/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffect, useEffectEvent, useRef, type RefObject } from "react"
import { type Virtualizer } from "@tanstack/react-virtual"

const LOAD_MORE_THRESHOLD = 50
const DEFAULT_REPEAT_INTERVAL_MS = 60
const MIN_REPEAT_INTERVAL_MS = 16
const MAX_REPEAT_INTERVAL_MS = 250
const MAX_FRAME_DELTA_MS = 50
const SNAP_THRESHOLD_PX = 0.5

interface RepeatingHold {
  phase: "repeating"
  rafId: number | null
  targetOffset: number
  lastFrameTime: number
  lastRepeatTime: number
  repeatIntervalMs: number | null
  pageHeight: number
}

type ScrollHold =
  | { phase: "idle" }
  | { phase: "single"; targetOffset: number }
  | RepeatingHold
  | { phase: "end"; targetOffset: number }

function stopHold(holdRef: { current: ScrollHold }) {
  const hold = holdRef.current
  if (hold.phase === "repeating" && hold.rafId !== null) {
    window.cancelAnimationFrame(hold.rafId)
  }
  holdRef.current = { phase: "idle" }
}

interface UseKeyboardNavigationProps {
  parentRef: RefObject<HTMLDivElement | null>
  virtualizer: Virtualizer<HTMLDivElement, Element>
  safeLoadedRows: number
  hasLoadedAll: boolean
  isLoadingMore: boolean
  loadMore: () => void
  estimatedRowHeight?: number
}

export function useKeyboardNavigation({
  parentRef,
  virtualizer,
  safeLoadedRows,
  hasLoadedAll,
  isLoadingMore,
  loadMore,
  estimatedRowHeight = 40,
}: UseKeyboardNavigationProps) {
  const holdRef = useRef<ScrollHold>({ phase: "idle" })

  const stepRepeatScroll = (now: number) => {
    const hold = holdRef.current
    if (hold.phase !== "repeating") return
    hold.rafId = null

    const container = parentRef.current
    if (!container) return

    const dt =
      hold.lastFrameTime > 0
        ? Math.min(now - hold.lastFrameTime, MAX_FRAME_DELTA_MS)
        : MIN_REPEAT_INTERVAL_MS
    hold.lastFrameTime = now

    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight)
    const targetOffset = Math.min(hold.targetOffset, maxScrollTop)
    const remaining = targetOffset - container.scrollTop

    if (Math.abs(remaining) <= SNAP_THRESHOLD_PX) {
      container.scrollTop = targetOffset
      hold.lastFrameTime = 0
      return
    }

    const intervalMs = hold.repeatIntervalMs ?? DEFAULT_REPEAT_INTERVAL_MS
    const speed = Math.max(hold.pageHeight, Math.abs(remaining)) / intervalMs
    const prevTop = container.scrollTop
    container.scrollTop = prevTop + Math.sign(remaining) * Math.min(Math.abs(remaining), speed * dt)

    if (container.scrollTop === prevTop) {
      hold.lastFrameTime = 0
      return
    }

    hold.rafId = window.requestAnimationFrame(stepRepeatScroll)
  }

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.contentEditable === "true" ||
      target.closest("[role=\"dialog\"]") ||
      target.closest("[role=\"combobox\"]")
    ) {
      return
    }

    const { key } = event
    const container = parentRef.current

    if (!container) return

    const navigationKeys = ["PageUp", "PageDown", "Home", "End"]
    if (!navigationKeys.includes(key)) return

    event.preventDefault()
    event.stopPropagation()

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const scrollBehavior = prefersReducedMotion ? "auto" : "smooth"

    const viewportHeight = container.clientHeight
    const rowsPerPage = Math.floor(viewportHeight / estimatedRowHeight)
    const pageHeight = rowsPerPage * estimatedRowHeight
    const maxScrollTop = Math.max(0, container.scrollHeight - viewportHeight)
    const hold = holdRef.current

    switch (key) {
      case "PageUp":
      case "PageDown": {
        const direction = key === "PageDown" ? 1 : -1

        if (!event.repeat || prefersReducedMotion) {
          stopHold(holdRef)
          const currentRowIndex = Math.floor(container.scrollTop / estimatedRowHeight)
          const targetIndex =
            direction > 0
              ? Math.min(safeLoadedRows - 1, currentRowIndex + rowsPerPage)
              : Math.max(0, currentRowIndex - rowsPerPage)
          const targetOffset = Math.max(0, targetIndex * estimatedRowHeight)

          if (!prefersReducedMotion) {
            holdRef.current = { phase: "single", targetOffset: Math.min(maxScrollTop, targetOffset) }
          }

          container.scrollTo({
            top: targetOffset,
            behavior: scrollBehavior,
          })

          if (targetIndex >= safeLoadedRows - LOAD_MORE_THRESHOLD && !hasLoadedAll && !isLoadingMore) {
            loadMore()
          }
          break
        }

        const now = performance.now()
        let baseOffset: number
        let nextIntervalMs: number | null = null

        if (hold.phase === "repeating") {
          baseOffset = hold.targetOffset
          const gap = now - hold.lastRepeatTime
          if (gap <= MAX_REPEAT_INTERVAL_MS) {
            const clampedGap = Math.max(MIN_REPEAT_INTERVAL_MS, gap)
            nextIntervalMs =
              hold.repeatIntervalMs === null ? clampedGap : (hold.repeatIntervalMs + clampedGap) / 2
          } else {
            nextIntervalMs = hold.repeatIntervalMs
          }
        } else if (
          hold.phase === "single" &&
          Math.abs(container.scrollTop - hold.targetOffset) <= pageHeight
        ) {
          baseOffset = hold.targetOffset
        } else {
          baseOffset = Math.round(container.scrollTop / estimatedRowHeight) * estimatedRowHeight
        }

        const baseRowIndex = Math.round(baseOffset / estimatedRowHeight)
        const targetIndex =
          direction > 0
            ? Math.min(safeLoadedRows - 1, baseRowIndex + rowsPerPage)
            : Math.max(0, baseRowIndex - rowsPerPage)
        const targetOffset = Math.max(0, Math.min(maxScrollTop, targetIndex * estimatedRowHeight))

        const existingRafId = hold.phase === "repeating" ? hold.rafId : null
        const existingFrameTime = hold.phase === "repeating" ? hold.lastFrameTime : 0

        if (hold.phase !== "repeating") {
          container.scrollTo({ top: container.scrollTop, behavior: "auto" })
        }

        const nextHold: RepeatingHold = {
          phase: "repeating",
          rafId: existingRafId,
          targetOffset,
          lastFrameTime: existingRafId === null ? 0 : existingFrameTime,
          lastRepeatTime: now,
          repeatIntervalMs: nextIntervalMs,
          pageHeight,
        }
        holdRef.current = nextHold

        if (Math.abs(targetOffset - container.scrollTop) > SNAP_THRESHOLD_PX && nextHold.rafId === null) {
          nextHold.rafId = window.requestAnimationFrame(stepRepeatScroll)
        }

        if (targetIndex >= safeLoadedRows - LOAD_MORE_THRESHOLD && !hasLoadedAll && !isLoadingMore) {
          loadMore()
        }
        break
      }

      case "Home": {
        if (event.repeat) return
        stopHold(holdRef)

        container.scrollTo({
          top: 0,
          behavior: scrollBehavior,
        })
        break
      }

      case "End": {
        const targetOffset = hasLoadedAll
          ? Math.max(0, (safeLoadedRows - 1) * estimatedRowHeight - viewportHeight + estimatedRowHeight)
          : Math.max(0, virtualizer.getTotalSize() - viewportHeight)

        if (!event.repeat || hold.phase !== "end" || hold.targetOffset !== targetOffset) {
          stopHold(holdRef)
          holdRef.current = { phase: "end", targetOffset }

          container.scrollTo({
            top: targetOffset,
            behavior: scrollBehavior,
          })
        }

        if (!hasLoadedAll && !isLoadingMore) {
          loadMore()
        }
        break
      }
    }
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener("keydown", onKeyDown)

    return () => {
      window.removeEventListener("keydown", onKeyDown)
      stopHold(holdRef)
    }
  }, [])
}

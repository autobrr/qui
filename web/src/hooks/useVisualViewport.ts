/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore, type CSSProperties } from "react"

export type VisualViewportState = {
  top: number
  height: number
  width: number
  layoutHeight: number
  animateResize: boolean
}

type Reading = Omit<VisualViewportState, "animateResize">

const RESIZE_JUMP = 60
const KEYBOARD_MIN_HEIGHT = 120
const RECONCILE_MS = 450
const GLIDE_MS = 250
const COMPACT_HEIGHT = 300

export const PANEL_TOP_CLEAR = "max(calc(var(--app-inset-top) + var(--app-fade-gap)), 0.75rem)"
export const VIEWPORT_GLIDE = "motion-safe:transition-[top,bottom,height,max-height] motion-safe:duration-250 motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]"

const NOT_TEXT_INPUTS = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"])

const listeners = new Set<() => void>()
let state: VisualViewportState = { top: 0, height: 0, width: 0, layoutHeight: 0, animateResize: false }
let predictingClose = false
let readFrame = 0
let focusFrame = 0
let revealFrame = 0
let reconcileTimer: ReturnType<typeof setTimeout> | undefined
let revealTimer: ReturnType<typeof setTimeout> | undefined

function measure(): Reading {
  const root = document.documentElement
  const layoutHeight = root.clientHeight || window.innerHeight
  const width = root.clientWidth || window.innerWidth
  const viewport = window.visualViewport
  if (!viewport) return { top: 0, height: layoutHeight, width, layoutHeight }
  return { top: viewport.offsetTop, height: viewport.height, width, layoutHeight }
}

export function isTextControl(target: EventTarget | null): target is HTMLElement {
  if (target instanceof HTMLTextAreaElement) return true
  if (target instanceof HTMLInputElement) return !NOT_TEXT_INPUTS.has(target.type)
  return target instanceof HTMLElement && target.isContentEditable
}

export function keyboardOpen(viewport: Pick<VisualViewportState, "height" | "layoutHeight">): boolean {
  return viewport.layoutHeight - viewport.height > KEYBOARD_MIN_HEIGHT
}

export function coveredBottom(viewport: VisualViewportState): number {
  return Math.max(0, viewport.layoutHeight - viewport.top - viewport.height)
}

export function compactViewport(viewport: VisualViewportState): boolean {
  return viewport.height > 0 && viewport.height < COMPACT_HEIGHT
}

export function drawerAboveKeyboard(viewport: VisualViewportState, share: number): CSSProperties | undefined {
  if (viewport.height <= 0) return undefined
  return {
    bottom: `${coveredBottom(viewport)}px`,
    maxHeight: `min(${Math.round(viewport.height * share)}px, calc(${viewport.height}px - ${PANEL_TOP_CLEAR}))`,
  }
}

function revealFocusedField(): void {
  const field = document.activeElement
  if (!isTextControl(field) || !field.closest("[data-viewport-reveal]")) return
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  field.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" })
}

function emit() {
  for (const listener of listeners) listener()
}

function commit(reading: Reading) {
  const widthChanged = reading.width !== state.width
  const delta = Math.abs(reading.height - state.height)
  const animateResize = widthChanged ? false : delta === 0 ? state.animateResize : delta > RESIZE_JUMP
  if (
    !widthChanged && delta === 0 && animateResize === state.animateResize &&
    reading.top === state.top && reading.layoutHeight === state.layoutHeight
  ) return
  state = { ...reading, animateResize }
  emit()
  if (delta > 0) scheduleReveal(animateResize)
}

function scheduleReveal(afterGlide: boolean) {
  clearTimeout(revealTimer)
  revealTimer = undefined
  cancelAnimationFrame(revealFrame)
  revealFrame = 0
  if (!afterGlide) {
    revealFrame = requestAnimationFrame(() => {
      revealFrame = 0
      revealFocusedField()
    })
    return
  }
  revealTimer = setTimeout(() => {
    revealTimer = undefined
    revealFocusedField()
  }, GLIDE_MS)
}

function stopPredicting() {
  predictingClose = false
  clearTimeout(reconcileTimer)
  reconcileTimer = undefined
}

function read() {
  readFrame = 0
  const reading = measure()
  if (predictingClose) {
    if (reading.width === state.width && keyboardOpen(reading)) return
    stopPredicting()
  }
  commit(reading)
}

function scheduleRead() {
  if (readFrame) return
  readFrame = requestAnimationFrame(read)
}

function predictClose() {
  predictingClose = true
  state = { ...state, top: 0, height: state.layoutHeight, animateResize: true }
  emit()
  clearTimeout(reconcileTimer)
  reconcileTimer = setTimeout(() => {
    stopPredicting()
    commit(measure())
  }, RECONCILE_MS)
}

function onFocusOut(event: FocusEvent) {
  if (!state.animateResize || !keyboardOpen(state) || !isTextControl(event.target)) return
  if (isTextControl(event.relatedTarget)) return
  cancelAnimationFrame(focusFrame)
  focusFrame = requestAnimationFrame(() => {
    focusFrame = 0
    if (!isTextControl(document.activeElement)) predictClose()
  })
}

function onFocusIn(event: FocusEvent) {
  if (!isTextControl(event.target)) return
  if (predictingClose) {
    stopPredicting()
    commit(measure())
  }
  scheduleReveal(false)
}

function attach() {
  const reading = measure()
  state = { ...reading, animateResize: false }
  window.visualViewport?.addEventListener("resize", scheduleRead)
  window.visualViewport?.addEventListener("scroll", scheduleRead)
  window.addEventListener("resize", scheduleRead)
  document.addEventListener("focusout", onFocusOut)
  document.addEventListener("focusin", onFocusIn)
}

function detach() {
  window.visualViewport?.removeEventListener("resize", scheduleRead)
  window.visualViewport?.removeEventListener("scroll", scheduleRead)
  window.removeEventListener("resize", scheduleRead)
  document.removeEventListener("focusout", onFocusOut)
  document.removeEventListener("focusin", onFocusIn)
  cancelAnimationFrame(readFrame)
  cancelAnimationFrame(focusFrame)
  cancelAnimationFrame(revealFrame)
  readFrame = 0
  focusFrame = 0
  revealFrame = 0
  clearTimeout(revealTimer)
  revealTimer = undefined
  stopPredicting()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) attach()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) detach()
  }
}

function subscribeNothing() {
  return () => {}
}

function snapshot() {
  return state
}

export function useVisualViewport(active = true): VisualViewportState {
  return useSyncExternalStore(active ? subscribe : subscribeNothing, snapshot, snapshot)
}

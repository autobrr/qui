/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ReactNode } from "react"
import { toast as sonner, type Action, type ToastT } from "sonner"

const RESULT_LIFE_MS = 4000
const FAILURE_LIFE_MS = 6000
const STALL_AFTER_MS = 10000
const EXIT_MS = 180
const RECENT_LIMIT = 50
const OPEN_FORM = "[role=dialog][data-state=open], [role=alertdialog][data-state=open]"

export type ToastId = ToastT["id"]
export type ToastExit = "fade" | "swipe"

export interface ToastPhase {
  stalled: boolean
  leaving: ToastExit | null
}

export interface RecentToast {
  id: ToastId
  type: ToastT["type"]
  title: ReactNode
  description: ReactNode
  at: number
  unread: boolean
}

export interface ToastCenterState {
  recent: readonly RecentToast[]
  recentOpen: boolean
  phases: ReadonlyMap<ToastId, ToastPhase>
}

interface Clock {
  toast: ToastT
  life: number
  remaining: number
  startedAt: number | null
  stallAt: number
  exitAt: number
  lifeTimer: number | undefined
  stallTimer: number | undefined
  exitTimer: number | undefined
}

const RESTING: ToastPhase = { stalled: false, leaving: null }

let state: ToastCenterState = { recent: [], recentOpen: false, phases: new Map() }
let held = false
let incognito = false
const clocks = new Map<ToastId, Clock>()
const listeners = new Set<() => void>()

function setState(patch: Partial<ToastCenterState>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function subscribeToastCenter(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function readToastCenter() {
  return state
}

export function phaseOf(center: ToastCenterState, id: ToastId) {
  return center.phases.get(id) ?? RESTING
}

export function toastText(node: ToastT["title"]): ReactNode {
  return typeof node === "function" ? node() : node
}

export function isToastAction(value: ToastT["action"]): value is Action {
  return typeof value === "object" && value !== null && "label" in value && "onClick" in value
}

export function formIsOpen() {
  return Array.from(document.body.children).some(layer => layer.matches(OPEN_FORM))
}

export function subscribeForms(listener: () => void) {
  const mounts = new MutationObserver(listener)
  mounts.observe(document.body, { childList: true })
  return () => mounts.disconnect()
}

export function toastLife(toast: ToastT) {
  if (toast.type === "loading") return Infinity
  return toast.duration ?? (toast.type === "error" ? FAILURE_LIFE_MS : RESULT_LIFE_MS)
}

function setPhase(id: ToastId, patch: Partial<ToastPhase>) {
  const phases = new Map(state.phases)
  phases.set(id, { ...phaseOf(state, id), ...patch })
  setState({ phases })
}

function holdLife(clock: Clock) {
  if (clock.lifeTimer === undefined || clock.startedAt === null) return
  window.clearTimeout(clock.lifeTimer)
  clock.lifeTimer = undefined
  clock.remaining = Math.max(0, clock.remaining - (Date.now() - clock.startedAt))
  clock.startedAt = null
}

function pause(clock: Clock) {
  holdLife(clock)
  window.clearTimeout(clock.stallTimer)
  window.clearTimeout(clock.exitTimer)
  clock.stallTimer = undefined
  clock.exitTimer = undefined
}

function leave(ids: readonly ToastId[], exit: ToastExit) {
  const phases = new Map(state.phases)
  const leaving = ids.filter(id => clocks.has(id) && !phaseOf(state, id).leaving)
  if (leaving.length === 0) return
  for (const id of leaving) phases.set(id, { ...phaseOf(state, id), leaving: exit })
  setState({ phases })
  for (const id of leaving) {
    const clock = clocks.get(id)
    if (!clock) continue
    clock.exitAt = Date.now() + EXIT_MS
    run(id, clock)
  }
}

function timeUp(id: ToastId) {
  const clock = clocks.get(id)
  if (!clock) return
  clock.lifeTimer = undefined
  clock.toast.onAutoClose?.(clock.toast)
  if (clock.toast.type === "error" && !formIsOpen()) {
    setState({ recent: state.recent.map(entry => (entry.id === id ? { ...entry, unread: true } : entry)) })
  }
  leave([id], "fade")
}

function run(id: ToastId, clock: Clock) {
  const phase = phaseOf(state, id)
  if (phase.leaving) {
    pause(clock)
    clock.exitTimer = window.setTimeout(() => sonner.dismiss(id), Math.max(0, clock.exitAt - Date.now()))
    return
  }
  if (clock.toast.type === "loading" && !phase.stalled) {
    clock.stallTimer ??= window.setTimeout(() => setPhase(id, { stalled: true }), Math.max(0, clock.stallAt - Date.now()))
  }
  if (held || clock.lifeTimer !== undefined || !Number.isFinite(clock.life)) return
  clock.startedAt = Date.now()
  clock.lifeTimer = window.setTimeout(() => timeUp(id), clock.remaining)
}

function record(recent: readonly RecentToast[], toast: ToastT, onScreen: boolean) {
  const known = onScreen ? recent.find(entry => entry.id === toast.id) : undefined
  const entry: RecentToast = {
    id: toast.id,
    type: toast.type,
    title: toastText(toast.title),
    description: toastText(toast.description),
    at: known?.at ?? Date.now(),
    unread: known?.unread ?? false,
  }
  const next = known ? recent.map(item => (item === known ? entry : item)) : [entry, ...recent.filter(item => item.id !== toast.id)]
  return next.slice(0, RECENT_LIMIT)
}

export function syncToasts(toasts: readonly ToastT[], isHeld: boolean, isIncognito: boolean) {
  const phases = new Map(state.phases)
  let recent = state.recent
  let changed = false
  const live = new Set<ToastId>()

  for (const toast of toasts) {
    live.add(toast.id)
    const known = clocks.get(toast.id)
    if (known?.toast === toast) continue
    if (known && known.toast.type === toast.type && known.life === toastLife(toast)) {
      known.toast = toast
      known.stallAt = Date.now() + STALL_AFTER_MS
      if (phases.get(toast.id)?.stalled) phases.set(toast.id, RESTING)
    } else {
      if (known) pause(known)
      const life = toastLife(toast)
      clocks.set(toast.id, {
        toast,
        life,
        remaining: life,
        startedAt: null,
        stallAt: Date.now() + STALL_AFTER_MS,
        exitAt: 0,
        lifeTimer: undefined,
        stallTimer: undefined,
        exitTimer: undefined,
      })
      phases.delete(toast.id)
    }
    if (toast.type !== "loading" && !isIncognito) recent = record(recent, toast, known !== undefined)
    changed = true
  }

  for (const [id, clock] of clocks) {
    if (live.has(id)) continue
    pause(clock)
    clocks.delete(id)
    phases.delete(id)
    changed = true
  }

  if (isIncognito && !incognito) {
    sonner.dismiss()
    recent = []
    changed = true
  }
  held = isHeld
  incognito = isIncognito
  if (changed) setState({ phases, recent })
  for (const [id, clock] of clocks) run(id, clock)
}

export function pauseToasts() {
  for (const clock of clocks.values()) pause(clock)
}

function close(ids: readonly ToastId[], exit: ToastExit) {
  for (const id of ids) {
    const clock = clocks.get(id)
    if (clock && !phaseOf(state, id).leaving) clock.toast.onDismiss?.(clock.toast)
  }
  leave(ids, exit)
}

export function closeToast(id: ToastId, exit: ToastExit = "fade") {
  close([id], exit)
}

export function finishToast(id: ToastId) {
  leave([id], "fade")
}

export function toastElapsed(id: ToastId) {
  const clock = clocks.get(id)
  if (!clock || !Number.isFinite(clock.life)) return 0
  return clock.life - clock.remaining + (clock.startedAt === null ? 0 : Date.now() - clock.startedAt)
}

export function openRecentToasts() {
  if (state.recentOpen) return
  setState({ recentOpen: true })
  close([...clocks].filter(([, clock]) => Number.isFinite(clock.life)).map(([id]) => id), "fade")
}

export function closeRecentToasts() {
  if (!state.recentOpen) return
  setState({ recentOpen: false, recent: state.recent.map(entry => (entry.unread ? { ...entry, unread: false } : entry)) })
}

export function clearRecentToasts() {
  if (state.recent.length > 0) setState({ recent: [] })
}

export function forgetToasts() {
  sonner.dismiss()
  clearRecentToasts()
}

export function unreadFailures(center: ToastCenterState, toasts: readonly ToastT[]) {
  return center.recent.filter(entry => entry.unread && !toasts.some(toast => toast.id === entry.id)).length
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"
import { answerReminder } from "./reminder"

type SupportOpen = { open: boolean; reminderDays: number | null }

let state: SupportOpen = { open: false, reminderDays: null }
const listeners = new Set<() => void>()

function update(next: SupportOpen) {
  state = next
  for (const listener of listeners) listener()
}

export function setSupportOpen(open: boolean) {
  update({ ...state, open })
}

export function openSupport(dueReminderDays: number | null) {
  if (dueReminderDays !== null) answerReminder()
  update({ open: true, reminderDays: dueReminderDays })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSupportOpen(): boolean {
  return useSyncExternalStore(subscribe, () => state.open)
}

export function useSupportReminderDays(): number | null {
  return useSyncExternalStore(subscribe, () => state.reminderDays)
}

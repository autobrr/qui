/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffect } from "react"

import {
  isClientSettingsLoaded,
  parseJsonNumber,
  readClientSetting,
  subscribeClientSettingsLoaded,
  writeClientSetting
} from "@/lib/client-settings"
import { isDemo } from "@/lib/demo"

export const DAY = 24 * 60 * 60 * 1000

export const REMINDER_DUE_KEY = "qui-support-reminder-due"
const NO_DUE_TIME: number | null = null
export const DUE_TIME = { defaultValue: NO_DUE_TIME, parse: parseJsonNumber }

export function firstDueTime(now: number, setupAt: number, random: () => number = Math.random): number {
  const days = 7 + Math.floor(random() * 8)
  return Math.max(now + days * DAY, setupAt + 30 * DAY)
}

export function useFirstDueTime(setupAt: number | null): void {
  useEffect(() => {
    if (isDemo || setupAt === null) return
    const store = () => {
      if (!isClientSettingsLoaded() || readClientSetting(REMINDER_DUE_KEY, DUE_TIME) !== null) return
      writeClientSetting(REMINDER_DUE_KEY, firstDueTime(Date.now(), setupAt))
    }
    store()
    const stop = subscribeClientSettingsLoaded(store)
    return () => {
      stop()
    }
  }, [setupAt])
}

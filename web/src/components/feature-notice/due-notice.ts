/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { parseJsonBoolean, readClientSetting, writeClientSetting } from "@/lib/client-settings"
import { FEATURE_NOTICES } from "./notices"

export const SEEN_SETTING = { defaultValue: false, parse: parseJsonBoolean }

export const seenKey = (id: string) => `qui-feature-notice-seen:${id}`

export function markFeatureNoticeSeen(id: string): void {
  writeClientSetting(seenKey(id), true)
}

let shownNoticeId: string | null = null

export function claimDueNotice(id: string): boolean {
  if (shownNoticeId !== null) return shownNoticeId === id
  const notice = FEATURE_NOTICES.find((entry) => entry.id === id)
  if (!notice || readClientSetting(seenKey(id), SEEN_SETTING) || notice.isInUse()) return false
  shownNoticeId = id
  return true
}

export function _resetFeatureNoticesForTests(): void {
  shownNoticeId = null
}

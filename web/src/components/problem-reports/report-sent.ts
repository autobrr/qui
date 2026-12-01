/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { parseJsonBoolean, readClientSetting, writeClientSetting } from "@/lib/client-settings"

export const REPORT_SENT_KEY = "qui-problem-report-sent"
const REPORT_SENT_SETTING = { defaultValue: false, parse: parseJsonBoolean }

export function hasSentProblemReport(): boolean {
  return readClientSetting(REPORT_SENT_KEY, REPORT_SENT_SETTING)
}

export function markProblemReportSent(): void {
  writeClientSetting(REPORT_SENT_KEY, true)
}

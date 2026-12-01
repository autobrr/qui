/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ListedProblemReport, SentProblemReportList } from "@/types"

export const BRRBIN_URL = "https://brrbin.example.test"

export function sentReportList(reports: ListedProblemReport[] = [], brrbinUrl = BRRBIN_URL): SentProblemReportList {
  return { brrbinUrl, reports }
}

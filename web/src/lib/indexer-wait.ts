/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

import type { IndexerWait } from "@/types"

export function indexerWaitText(wait: IndexerWait, t: TFunction, formatISOTime: (isoTimestamp: string) => string): string | undefined {
  switch (wait.kind) {
    case "prowlarr_unavailable":
      return t("common:indexerWait.unavailableInProwlarr", { time: formatISOTime(wait.until) })
    case "prowlarr_query_limit":
      return t("common:indexerWait.prowlarrQueryLimit")
    case "rate_limit":
      return undefined
    default:
      return wait.kind satisfies never
  }
}

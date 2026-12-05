/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { torznabIndexersQuery } from "@/components/indexers/indexer-queries"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useSearchHistory } from "@/hooks/useSearchHistory"
import { indexerWaitText } from "@/lib/indexer-wait"
import { missingIndexers, namedMissingIndexers, type MissingIndexer } from "@/lib/search-progress"
import { useQuery } from "@tanstack/react-query"
import type { TFunction } from "i18next"
import { AlertTriangle, RotateCw } from "lucide-react"
import { useTranslation } from "react-i18next"

const STATUS_KEYS: Record<MissingIndexer["status"], string> = {
  success: "settings:indexers.searchHistory.detail.statusSuccess",
  error: "settings:indexers.searchHistory.detail.statusFailed",
  rate_limited: "settings:indexers.searchHistory.detail.statusRateLimited",
  skipped: "settings:indexers.searchHistory.detail.statusSkipped",
}

function reason(t: TFunction, missing: MissingIndexer, formatISOTimestamp: (iso: string) => string): string {
  const waitText = missing.wait && indexerWaitText(missing.wait, t, formatISOTimestamp)
  if (waitText) return waitText
  if (missing.status === "error" && missing.error) return missing.error
  return t(STATUS_KEYS[missing.status])
}

interface PartialStatusProps {
  jobId?: number
  missingIndexerIds?: readonly number[]
  retrying: boolean
  onRetry: (indexerIds: number[]) => void
}

export function PartialStatus({ jobId, missingIndexerIds, retrying, onRetry }: PartialStatusProps) {
  const { t } = useTranslation("search")
  const { formatISOTimestamp } = useDateTimeFormatters()
  const history = useSearchHistory({ enabled: Boolean(jobId) })
  const indexers = useQuery({ ...torznabIndexersQuery, enabled: Boolean(missingIndexerIds) })
  const fromHistory = missingIndexers(history.data?.entries, jobId)
  const missing = missingIndexerIds ? namedMissingIndexers(missingIndexerIds, fromHistory, indexers.data) : fromHistory

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild openOnTap>
          <span tabIndex={0} className="inline-flex min-w-0 items-center gap-1 rounded-full border border-warning/40 px-2 py-0.5 text-xs text-warning">
            <AlertTriangle className="size-3 shrink-0" />
            <span className="truncate">{t("results.partial")}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm">
          {missing.length === 0 ? t("results.partialHint") : (
            <div className="space-y-1">
              <p>{t("results.partialNamed", { count: missing.length })}</p>
              <ul className="space-y-0.5">
                {missing.map(each => (
                  <li key={each.indexerId} className="break-words">
                    <span className="font-medium">{each.name}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="opacity-80">{reason(t, each, formatISOTimestamp)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </TooltipContent>
      </Tooltip>
      {missing.length > 0 && (
        <Button type="button" variant="ghost" size="sm" disabled={retrying} onClick={() => onRetry(missing.map(each => each.indexerId))}>
          <RotateCw className="size-3.5" />
          <span className="max-sm:hidden">{t("results.retryMissing", { count: missing.length })}</span>
          <span className="sm:hidden">{t("results.retryMissingShort")}</span>
        </Button>
      )}
    </>
  )
}

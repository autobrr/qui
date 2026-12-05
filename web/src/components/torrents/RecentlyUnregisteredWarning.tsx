/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertTriangle } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { useIncognito } from "@/lib/incognito"
import { formatCount } from "@/lib/utils"
import type { UnregisteredDeleteWarning } from "@/types"

const SHOWN_TRACKERS = 3

interface RecentlyUnregisteredWarningProps {
  warning: UnregisteredDeleteWarning | null
  total: number
}

export function RecentlyUnregisteredWarning({ warning, total }: RecentlyUnregisteredWarningProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  if (!warning) return null

  const since = formatRelativeTime(warning.since)
  const summary = warning.count >= total
    ? total === 1
      ? t("unregisteredWarning.single", { since })
      : t("unregisteredWarning.all", { count: total, total: formatCount(total), since })
    : warning.count === 1
      ? t("unregisteredWarning.someOne", { count: total, total: formatCount(total), since })
      : t("unregisteredWarning.some", { count: total, total: formatCount(total), matched: formatCount(warning.count), since })

  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{t("unregisteredWarning.title")}</AlertTitle>
      <AlertDescription className="space-y-1">
        <p>{summary}</p>
        <ul className="list-disc pl-4">
          {warning.trackers.slice(0, SHOWN_TRACKERS).map(tracker => (
            <li key={tracker.host}>
              {t("unregisteredWarning.tracker", { host: incognito.tracker(tracker.host), count: tracker.count, total: formatCount(tracker.count) })}
            </li>
          ))}
          {warning.trackers.length > SHOWN_TRACKERS && (
            <li>{t("unregisteredWarning.moreTrackers", { count: warning.trackers.length - SHOWN_TRACKERS })}</li>
          )}
        </ul>
      </AlertDescription>
    </Alert>
  )
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { indexerWaitText } from "@/lib/indexer-wait"
import { searchProgress, type WaitingIndexer } from "@/lib/search-progress"
import { indexerActivityQuery } from "@/lib/search-queries"
import { cn, formatCount } from "@/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { Clock, Loader2, Pause } from "lucide-react"
import { useTranslation } from "react-i18next"

const CHIPS_SHOWN = 6
const SKELETON_TITLES = [
  <Skeleton key="1" className="h-3.5 w-11/12" />,
  <Skeleton key="2" className="h-3.5 w-4/5" />,
  <Skeleton key="3" className="h-3.5 w-3/4" />,
  <Skeleton key="4" className="h-3.5 w-2/3" />,
  <Skeleton key="5" className="h-3.5 w-3/5" />,
  <Skeleton key="6" className="h-3.5 w-1/2" />,
]

export function SearchProgressBar({ indexerIds }: { indexerIds: readonly number[] }) {
  const { t } = useTranslation("search")
  useActivityStream(true)
  const activity = useQuery(indexerActivityQuery)
  const progress = searchProgress(activity.data, indexerIds)
  const shown = progress.waitingOn.slice(0, CHIPS_SHOWN)
  const more = progress.waitingOn.length - shown.length

  return (
    <div role="status" className="space-y-2 border-b px-4 py-3 text-sm text-muted-foreground sm:px-6 sm:py-4">
      <p className="flex items-center gap-2">
        <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
        <span className="tabular-nums">
          {progress.answered === null
            ? t("results.searching", { count: progress.total })
            : t("results.progress", { answered: formatCount(progress.answered), count: progress.total })}
        </span>
      </p>
      {shown.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span>{t("results.waitingOn")}</span>
          {shown.map(waiting => <WaitingChip key={waiting.indexerId} waiting={waiting} />)}
          {more > 0 && <span>{t("results.waitingMore", { count: more })}</span>}
        </div>
      )}
    </div>
  )
}

function WaitingChip({ waiting }: { waiting: WaitingIndexer }) {
  const { t } = useTranslation("search")
  const { formatISOTimestamp } = useDateTimeFormatters()
  const Icon = waiting.state === "running" ? Loader2 : waiting.state === "queued" ? Clock : Pause
  const note = waiting.state === "queued"
    ? t("results.waitQueued")
    : waiting.wait
      ? indexerWaitText(waiting.wait, t, formatISOTimestamp) ?? t("results.waitRateLimited", { time: formatRelativeTime(new Date(waiting.wait.until), false) })
      : undefined
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border px-2 py-0.5">
      <Icon className={cn("size-3 shrink-0", waiting.state === "running" && "animate-spin", waiting.state === "cooldown" && "text-warning")} aria-hidden="true" />
      <TruncatedText className="text-foreground">{waiting.name}</TruncatedText>
      {note && (
        <>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{note}</span>
        </>
      )}
    </span>
  )
}

export function Searching({ indexerIds }: { indexerIds: readonly number[] }) {
  return (
    <div aria-busy="true">
      <SearchProgressBar indexerIds={indexerIds} />
      <div className="divide-y">
        {SKELETON_TITLES.map(title => (
          <div key={title.key} className="flex items-center gap-4 px-4 py-3.5 sm:px-6">
            <div className="flex-1 space-y-2">
              {title}
              <Skeleton className="h-2.5 w-1/3" />
            </div>
            <Skeleton className="h-8 w-16" />
          </div>
        ))}
      </div>
    </div>
  )
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Clock } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatNarrowAge } from "@/lib/dateTimeUtils"
import { describeScheduledDeleteTerms } from "@/lib/scheduled-delete"
import { cn } from "@/lib/utils"
import type { ScheduledDeleteRow, Torrent } from "@/types"

export function ScheduledDeleteMark({ torrent, className }: { torrent: Torrent; className?: string }) {
  const { t } = useTranslation("torrents")
  const schedule = torrent.scheduled_delete
  if (!schedule) return null
  const lines = describeScheduleLines(t, torrent, schedule)
  return (
    <Tooltip>
      <TooltipTrigger
        openOnTap="only"
        onClick={event => event.stopPropagation()}
        onTouchStart={event => event.stopPropagation()}
        className={cn(
          "shrink-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          className
        )}
      >
        <Clock role="img" aria-label={t("scheduledDelete.mark")} className="h-3.5 w-3.5 text-warning" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs space-y-1">
        <p className="font-semibold">{t("scheduledDelete.mark")}</p>
        {lines.map(line => <p key={line}>{line}</p>)}
      </TooltipContent>
    </Tooltip>
  )
}

function describeScheduleLines(t: ReturnType<typeof useTranslation<"torrents">>["t"], torrent: Torrent, row: ScheduledDeleteRow): string[] {
  const lines = [describeScheduledDeleteTerms(t, row)]
  if (row.seeding_time_seconds) {
    const left = row.seeding_time_seconds - torrent.seeding_time
    lines.push(left > 0 ? t("scheduledDelete.seedingLeft", { left: formatNarrowAge(left * 1000) }) : t("scheduledDelete.seedingReached"))
  }
  lines.push(t("scheduledDelete.noNewCrossSeeds"))
  lines.push(t("scheduledDelete.howToCancel"))
  return lines
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Clock } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { describeScheduledDelete } from "@/lib/scheduled-delete"
import { cn } from "@/lib/utils"
import type { Torrent } from "@/types"

export function ScheduledDeleteMark({ torrent, className }: { torrent: Torrent; className?: string }) {
  const { t } = useTranslation("torrents")
  const schedule = torrent.scheduled_delete
  if (!schedule) return null
  return (
    <Tooltip>
      <TooltipTrigger openOnTap="only" className={cn("shrink-0", className)}>
        <Clock role="img" aria-label={t("scheduledDelete.mark")} className="h-3.5 w-3.5 text-warning" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs space-y-1">
        <p className="font-medium">{t("scheduledDelete.mark")}</p>
        {describeScheduledDelete(t, torrent, schedule).map(line => <p key={line}>{line}</p>)}
      </TooltipContent>
    </Tooltip>
  )
}

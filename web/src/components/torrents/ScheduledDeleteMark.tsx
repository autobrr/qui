/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Clock } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { describeScheduledDelete } from "@/lib/scheduled-delete"
import { cn } from "@/lib/utils"
import type { Torrent } from "@/types"

export function ScheduledDeleteMark({ torrent, className }: { torrent: Torrent; className?: string }) {
  const { t } = useTranslation("torrents")
  const [openedAt, setOpenedAt] = useState(0)
  const schedule = torrent.scheduled_delete
  if (!schedule) return null
  return (
    <Tooltip onOpenChange={open => { if (open) setOpenedAt(Date.now()) }}>
      <TooltipTrigger asChild openOnTap="only">
        <Clock role="img" aria-label={t("scheduledDelete.mark")} className={cn("h-3.5 w-3.5 shrink-0 text-warning", className)} />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs space-y-1">
        <p className="font-medium">{t("scheduledDelete.mark")}</p>
        {describeScheduledDelete(t, torrent, schedule, openedAt).map(line => <p key={line}>{line}</p>)}
      </TooltipContent>
    </Tooltip>
  )
}

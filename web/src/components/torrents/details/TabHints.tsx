/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn, formatCount } from "@/lib/utils"
import type { Torrent } from "@/types"
import { useTranslation } from "react-i18next"

type TrackerHealth = NonNullable<Torrent["tracker_health"]>

const HEALTH_KEYS = {
  unregistered: "detailsPanel.tabs.trackerHealth.unregistered",
  tracker_down: "detailsPanel.tabs.trackerHealth.tracker_down",
  tracker_error: "detailsPanel.tabs.trackerHealth.tracker_error",
} as const satisfies Record<TrackerHealth, string>

export function TabCount({ count, className }: { count: number | undefined; className?: string }) {
  if (!count) return null
  return <Badge variant="secondary" size="sm" className={className}>{formatCount(count)}</Badge>
}

export function TrackerHealthMark({ health, className }: { health: TrackerHealth | undefined; className?: string }) {
  const { t } = useTranslation("torrents")
  if (!health) return null
  const text = t(HEALTH_KEYS[health])
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={text} className={cn("size-2 shrink-0 rounded-full", health === "tracker_down" ? "bg-warning" : "bg-destructive", className)} />
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

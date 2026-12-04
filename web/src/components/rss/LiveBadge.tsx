/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Loader2, RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { RSSStreamStatus } from "@/hooks/useRSS"

interface LiveBadgeProps {
  status: Exclude<RSSStreamStatus, "disabled">
  attempt: number
  onReconnect: () => void
}

export function LiveBadge({ status, attempt, onReconnect }: LiveBadgeProps) {
  const { t } = useTranslation("rss")

  if (status === "disconnected") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="xs" variant="outline" onClick={onReconnect}>
            <RefreshCw />
            {t("sseStatus.disconnected")}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("sseStatus.disconnectedHint")}</TooltipContent>
      </Tooltip>
    )
  }

  if (status === "live") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="success">
            <span aria-hidden="true" className="size-2 rounded-full bg-success" />
            {t("sseStatus.live")}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>{t("sseStatus.liveHint")}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Badge variant="warning">
      <Loader2 className="animate-spin" />
      {status === "connecting"
        ? t("sseStatus.connecting")
        : t(attempt > 0 ? "sseStatus.reconnectingAttempt" : "sseStatus.reconnecting", { attempt })}
    </Badge>
  )
}

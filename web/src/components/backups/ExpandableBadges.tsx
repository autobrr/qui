/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useState } from "react"
import { useTranslation } from "react-i18next"

export interface BadgeItem {
  key: string
  label: string
  tooltip?: string
}

interface ExpandableBadgesProps {
  items: readonly BadgeItem[]
  limit: number
  variant: "secondary" | "outline"
}

export function ExpandableBadges({ items, limit, variant }: ExpandableBadgesProps) {
  const { t } = useTranslation("instances")
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? items : items.slice(0, limit)
  const hidden = items.length - shown.length

  return (
    <div className="flex flex-wrap gap-2">
      {shown.map((item) => item.tooltip ? (
        <Tooltip key={item.key}>
          <TooltipTrigger asChild>
            <Badge variant={variant}>{item.label}</Badge>
          </TooltipTrigger>
          <TooltipContent>{item.tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        <Badge key={item.key} variant={variant}>{item.label}</Badge>
      ))}
      {hidden > 0 && (
        <Button variant="ghost" size="xs" onClick={() => setExpanded(true)}>
          {t("backups.manifest.more", { count: hidden })}
        </Button>
      )}
      {expanded && items.length > limit && (
        <Button variant="ghost" size="xs" onClick={() => setExpanded(false)}>
          {t("backups.manifest.showFewer")}
        </Button>
      )}
    </div>
  )
}

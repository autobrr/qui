/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip"
import { useState } from "react"

export function TrackerTooltipCell({ displayName, tooltipText }: { displayName: string; tooltipText: string }) {
  const [hoveredTooltip, setHoveredTooltip] = useState<string | null>(null)

  if (!tooltipText || hoveredTooltip !== tooltipText) {
    return (
      <div
        className="overflow-hidden whitespace-nowrap text-sm cursor-default"
        onPointerEnter={tooltipText ? () => setHoveredTooltip(tooltipText) : undefined}
      >
        {displayName || "-"}
      </div>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className="overflow-hidden whitespace-nowrap text-sm cursor-default"
          onPointerLeave={() => setHoveredTooltip(null)}
        >
          {displayName || "-"}
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <p className="whitespace-pre-line text-xs">{tooltipText}</p>
      </TooltipContent>
    </Tooltip>
  )
}

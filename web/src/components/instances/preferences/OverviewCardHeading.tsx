/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useShownSectionTitle } from "@/components/layout/shown-section"
import { CardDescription, CardTitle } from "@/components/ui/card"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Info } from "lucide-react"
import type { ReactNode } from "react"

interface OverviewCardHeadingProps {
  title: string
  description: ReactNode
  help?: ReactNode
}

export function OverviewCardHeading({ title, description, help }: OverviewCardHeadingProps) {
  const repeatsPageTitle = title === useShownSectionTitle()
  const helpIcon = help && (
    <Tooltip>
      <TooltipTrigger asChild>
        <Info className="h-4 w-4 shrink-0 text-muted-foreground cursor-help" />
      </TooltipTrigger>
      <TooltipContent className="max-w-[340px]">
        <p>{help}</p>
      </TooltipContent>
    </Tooltip>
  )

  if (repeatsPageTitle) {
    return (
      <>
        <CardTitle className="sr-only">{title}</CardTitle>
        <CardDescription className="flex items-center gap-1.5">
          <span>{description}</span>
          {helpIcon}
        </CardDescription>
      </>
    )
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <CardTitle>{title}</CardTitle>
        {helpIcon}
      </div>
      <CardDescription>{description}</CardDescription>
    </>
  )
}

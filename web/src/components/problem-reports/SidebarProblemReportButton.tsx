/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQueryClient } from "@tanstack/react-query"
import { MessageSquareWarning } from "lucide-react"
import { useTranslation } from "react-i18next"

import { FeatureNotice } from "@/components/feature-notice/FeatureNotice"
import { problemReportFactsQuery } from "@/components/problem-reports/facts"
import { openProblemReport } from "@/components/problem-reports/open"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { usePersistedSidebarHidden } from "@/hooks/usePersistedSidebarState"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"

const WIDE_QUERY = "(min-width: 1024px)"

export function SidebarProblemReportButton({ className, expanded }: { className: string; expanded: boolean }) {
  const { t } = useTranslation("common")
  const available = useProblemReportsAvailable()
  const wide = useMediaQuery(WIDE_QUERY)
  const [sidebarHidden] = usePersistedSidebarHidden()
  const queryClient = useQueryClient()
  if (!available) return null
  const warm = () => void queryClient.prefetchQuery(problemReportFactsQuery())

  const trigger = (
    <TooltipTrigger asChild>
      <Button variant="ghost" size="icon" className={className} onPointerEnter={warm} onFocus={warm} onClick={() => openProblemReport()} aria-label={t("problemReports.reportProblem")}>
        <MessageSquareWarning className="h-3.5 w-3.5" />
      </Button>
    </TooltipTrigger>
  )

  return (
    <Tooltip>
      {expanded && wide && !sidebarHidden ? (
        <FeatureNotice id="problem-reports" side="top" onAction={() => openProblemReport()}>
          {trigger}
        </FeatureNotice>
      ) : trigger}
      <TooltipContent side="top" className="text-xs">
        {t("problemReports.reportProblem")}
      </TooltipContent>
    </Tooltip>
  )
}

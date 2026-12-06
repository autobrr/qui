/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useWarmProblemReport } from "@/components/problem-reports/facts"
import { openProblemReport } from "@/components/problem-reports/open"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { MessageSquareWarning } from "lucide-react"
import { useTranslation } from "react-i18next"

export function ProblemReportMenuItem() {
  const { t } = useTranslation("common")
  const available = useProblemReportsAvailable()
  const warm = useWarmProblemReport()
  if (!available) return null

  return (
    <DropdownMenuItem onPointerEnter={warm} onFocus={warm} onSelect={() => openProblemReport()}>
      <MessageSquareWarning className="h-4 w-4" />
      {t("problemReports.reportProblem")}
    </DropdownMenuItem>
  )
}

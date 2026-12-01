/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { FeatureNotice } from "@/components/feature-notice/FeatureNotice"
import { openProblemReport } from "@/components/problem-reports/open"
import { ProblemReportButton } from "@/components/problem-reports/ProblemReportDialog"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { usePersistedSidebarHidden } from "@/hooks/usePersistedSidebarState"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"

const WIDE_QUERY = "(min-width: 1024px)"

export function SidebarProblemReportButton({ className, expanded }: { className: string; expanded: boolean }) {
  const available = useProblemReportsAvailable()
  const wide = useMediaQuery(WIDE_QUERY)
  const [sidebarHidden] = usePersistedSidebarHidden()
  if (!available) return null

  const button = <ProblemReportButton className={className} />
  if (!expanded || !wide || sidebarHidden) return button

  return (
    <FeatureNotice id="problem-reports" side="top" onAction={() => openProblemReport()}>
      <span className="inline-flex rounded-md">{button}</span>
    </FeatureNotice>
  )
}

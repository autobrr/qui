/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useProblemReportOpenState } from "@/components/problem-reports/open"
import { lazy, Suspense } from "react"

const LazyProblemReportDialog = lazy(() => import("./ProblemReportDialog").then(m => ({ default: m.ProblemReportDialogRoot })))

export function LazyProblemReportDialogRoot() {
  const { open } = useProblemReportOpenState()
  if (!open) return null

  return (
    <Suspense fallback={null}>
      <LazyProblemReportDialog />
    </Suspense>
  )
}

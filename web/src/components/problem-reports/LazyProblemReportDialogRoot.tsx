/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useProblemReportOpenState } from "@/components/problem-reports/open"
import { useBrowserErrors } from "@/hooks/useBrowserErrors"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { useBootDeferred } from "@/lib/boot-defer"
import { preloadable } from "@/lib/preloadable"

const ProblemReportDialog = preloadable(() => import("./ProblemReportDialog").then(m => m.ProblemReportDialogRoot))

export function LazyProblemReportDialogRoot() {
  const { open } = useProblemReportOpenState()
  const available = useProblemReportsAvailable()
  useBrowserErrors(available)
  const booted = useBootDeferred()
  const loaded = ProblemReportDialog.useLoaded()
  if (booted && available) void ProblemReportDialog.preload()
  if (!open && !(loaded && available)) return null

  return <ProblemReportDialog />
}

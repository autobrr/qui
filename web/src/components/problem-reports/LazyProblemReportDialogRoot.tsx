/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CatchBoundary } from "@tanstack/react-router"
import type { PropsWithChildren } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { clearRecentReportErrors, closeProblemReport, useProblemReportOpenState } from "@/components/problem-reports/open"
import { useBrowserErrors } from "@/hooks/useBrowserErrors"
import { useIsAuthed } from "@/hooks/useIsAuthed"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { useBootDeferred } from "@/lib/boot-defer"
import { preloadable } from "@/lib/preloadable"

const ProblemReportDialog = preloadable(() => import("./ProblemReportDialog").then(m => m.ProblemReportDialogRoot))

export function ProblemReportHost({ children }: PropsWithChildren) {
  const signedIn = useIsAuthed()
  return (
    <>
      {children}
      {signedIn && <LazyProblemReportDialogRoot />}
    </>
  )
}

function LazyProblemReportDialogRoot() {
  const { t } = useTranslation("common")
  const { open } = useProblemReportOpenState()
  const available = useProblemReportsAvailable()
  useBrowserErrors(available, clearRecentReportErrors)
  const booted = useBootDeferred()
  const loaded = ProblemReportDialog.useLoaded()
  if (booted && available) void ProblemReportDialog.preload()
  if (!open && !(loaded && available)) return null

  const failed = () => {
    if (!open) return
    closeProblemReport()
    toast.error(t("problemReports.errors.openFailed"))
  }
  return (
    <CatchBoundary getResetKey={() => open} errorComponent={() => null} onCatch={failed}>
      <ProblemReportDialog />
    </CatchBoundary>
  )
}

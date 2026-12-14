/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Page } from "@/components/layout/Page"
import { LazyProblemReportDialogRoot } from "@/components/problem-reports/LazyProblemReportDialogRoot"
import { openProblemReport } from "@/components/problem-reports/open"
import { Button } from "@/components/ui/button"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { browserErrorText } from "@/lib/browser-errors"
import { useBuildRepairInProgress } from "@/pwa"
import type { ErrorComponentProps } from "@tanstack/react-router"
import { MessageSquareWarning, RotateCw } from "lucide-react"
import { useTranslation } from "react-i18next"

export function StandaloneRouteError(props: ErrorComponentProps) {
  return (
    <>
      <RouteError {...props} />
      <LazyProblemReportDialogRoot />
    </>
  )
}

export function RouteError({ error }: ErrorComponentProps) {
  const { t } = useTranslation("common")
  const canReport = useProblemReportsAvailable()
  const repairingBuild = useBuildRepairInProgress()

  if (repairingBuild) return null
  const message = (error instanceof Error ? error.message : typeof error === "string" ? error : "") || t("errors.unknown")

  return (
    <Page title={t("routeError.title")} description={t("routeError.description")}>
      <pre role="alert" className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 font-mono text-xs text-destructive">
        {message}
      </pre>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => window.location.reload()}>
          <RotateCw aria-hidden="true" />
          {t("routeError.reload")}
        </Button>
        {canReport && (
          <Button
            variant="outline"
            aria-haspopup="dialog"
            onClick={() => openProblemReport({ startedFrom: "menu", error: browserErrorText(error) || t("errors.unknown") })}
          >
            <MessageSquareWarning aria-hidden="true" />
            {t("routeError.report")}
          </Button>
        )}
      </div>
    </Page>
  )
}

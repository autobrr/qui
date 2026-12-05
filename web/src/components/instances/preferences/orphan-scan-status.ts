/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { OrphanScanRun } from "@/types"

// i18n-namespace: instances

type StatusVariant = "info" | "warning" | "success" | "destructive" | "outline"

export function getOrphanScanStatusBadge(run: OrphanScanRun, t: (key: string) => string): { variant: StatusVariant; label: string } {
  const { status, filesFound } = run
  if (run.partial && (status === "completed" || status === "preview_ready")) {
    return { variant: "warning", label: t("preferences.orphanScanOverview.statusPartial") }
  }
  if ((status === "completed" || status === "preview_ready") && filesFound === 0 && !run.errorMessage) {
    return { variant: "outline", label: t("preferences.orphanScanOverview.statusClean") }
  }

  switch (status) {
    case "pending":
      return { variant: "info", label: t("preferences.orphanScanOverview.statusStarting") }
    case "scanning":
      return { variant: "info", label: t("preferences.orphanScanOverview.statusScanning") }
    case "preview_ready":
      return { variant: "warning", label: t("preferences.orphanScanOverview.statusReadyForReview") }
    case "deleting":
      return { variant: "info", label: t("preferences.orphanScanOverview.statusDeleting") }
    case "completed":
      return { variant: "success", label: t("preferences.orphanScanOverview.statusCompleted") }
    case "failed":
      return { variant: "destructive", label: t("preferences.orphanScanOverview.statusFailed") }
    default:
      return { variant: "outline", label: t("preferences.orphanScanOverview.statusCanceled") }
  }
}

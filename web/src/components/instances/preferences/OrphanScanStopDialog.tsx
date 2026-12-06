/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { useTranslation } from "react-i18next"

export type OrphanScanStop = { kind: "cancel"; runId: number } | { kind: "discard"; runId: number; count: number }

interface OrphanScanStopDialogProps {
  stop: OrphanScanStop | null
  onOpenChange: (open: boolean) => void
  onConfirm: (stop: OrphanScanStop) => void
}

export function OrphanScanStopDialog({ stop, onOpenChange, onConfirm }: OrphanScanStopDialogProps) {
  const { t } = useTranslation("instances")
  const copy = stop?.kind === "discard"
    ? {
      title: t("preferences.orphanScanOverview.discardConfirm.title"),
      description: t("preferences.orphanScanOverview.discardConfirm.description", { count: stop.count }),
      keep: t("preferences.orphanScanOverview.discardConfirm.keep"),
      confirm: t("preferences.orphanScanOverview.discardConfirm.confirm"),
    }
    : {
      title: t("preferences.orphanScanOverview.cancelConfirm.title"),
      description: t("preferences.orphanScanOverview.cancelConfirm.description"),
      keep: t("preferences.orphanScanOverview.cancelConfirm.keep"),
      confirm: t("preferences.orphanScanOverview.cancelConfirm.confirm"),
    }

  return (
    <ConfirmDialog
      open={stop !== null}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={copy.description}
      cancelLabel={copy.keep}
      confirmLabel={copy.confirm}
      onConfirm={() => {
        if (stop) onConfirm(stop)
      }}
    />
  )
}

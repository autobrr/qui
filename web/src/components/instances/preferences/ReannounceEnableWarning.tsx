/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { AlertTriangle } from "lucide-react"
import { useTranslation } from "react-i18next"

export function ReannounceEnableWarningAlert() {
  const { t } = useTranslation("instances")
  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{t("preferences.reannounceWarning.alertTitle")}</AlertTitle>
      <AlertDescription className="space-y-1">
        <p>{t("preferences.reannounceWarning.alertDescription1")}</p>
        <p>{t("preferences.reannounceWarning.alertDescription2")}</p>
      </AlertDescription>
    </Alert>
  )
}

interface ReannounceEnableWarningDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void | Promise<unknown>
  confirming?: boolean
}

export function ReannounceEnableWarningDialog({
  open,
  onOpenChange,
  onConfirm,
  confirming = false,
}: ReannounceEnableWarningDialogProps) {
  const { t } = useTranslation("instances")
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      reversible
      title={t("preferences.reannounceWarning.dialogTitle")}
      description={(
        <div className="space-y-3">
          <p>{t("preferences.reannounceWarning.dialogDescription1")}</p>
          <p>{t("preferences.reannounceWarning.dialogDescription2")}</p>
          <p>{t("preferences.reannounceWarning.dialogDescription3")}</p>
        </div>
      )}
      cancelLabel={t("card.deleteDialog.cancel")}
      confirmLabel={confirming ? t("preferences.reannounceWarning.enabling") : t("preferences.reannounceWarning.enable")}
      onConfirm={onConfirm}
    />
  )
}

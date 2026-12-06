/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useTranslation } from "react-i18next"
import { OrphanScanSettingsForm } from "./OrphanScanSettingsForm"

const FORM_ID = "orphan-scan-settings-dialog-form"

interface OrphanScanSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  instanceName?: string
  isRemote?: boolean
  hasIdentity?: boolean
}

export function OrphanScanSettingsDialog({
  open,
  onOpenChange,
  instanceId,
  instanceName,
  isRemote,
  hasIdentity,
}: OrphanScanSettingsDialogProps) {
  const { t } = useTranslation("instances")

  if (!open) return null

  return (
    <OrphanScanSettingsForm
      key={instanceId}
      instanceId={instanceId}
      isRemote={isRemote}
      hasIdentity={hasIdentity}
      formId={FORM_ID}
      onSuccess={() => onOpenChange(false)}
    >
      {({ body, footer, pending }) => (
        <ResponsiveDialog
          kind="form"
          size="wide"
          open={open}
          onOpenChange={onOpenChange}
          dismissible={!pending}
          title={t("preferences.orphanScan.configureTitle")}
          description={instanceName ?? t("preferences.dialog.tabs.instance")}
          footer={footer && <DialogActions>{footer}</DialogActions>}
        >
          {body}
        </ResponsiveDialog>
      )}
    </OrphanScanSettingsForm>
  )
}

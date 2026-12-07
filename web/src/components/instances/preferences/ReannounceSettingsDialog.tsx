/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import { useIsMutating } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { TrackerReannounceForm } from "./TrackerReannounceForm"
import { reannounceSaveKey } from "./use-reannounce-settings"

const FORM_ID = "reannounce-settings-dialog-form"

interface ReannounceSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  instanceName?: string
}

export function ReannounceSettingsDialog({
  open,
  onOpenChange,
  instanceId,
  instanceName,
}: ReannounceSettingsDialogProps) {
  const { t } = useTranslation("instances")
  const saving = useIsMutating({ mutationKey: reannounceSaveKey }) > 0

  return (
    <ResponsiveDialog
      kind="form"
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!saving}
      title={t("preferences.reannounce.title")}
      description={instanceName ?? t("preferences.dialog.tabs.instance")}
      footer={(
        <DialogActions>
          <Button type="submit" form={FORM_ID} pending={saving}>
            {t("preferences.reannounce.saveChanges")}
          </Button>
        </DialogActions>
      )}
    >
      <TrackerReannounceForm
        instanceId={instanceId}
        variant="embedded"
        formId={FORM_ID}
        onSuccess={() => onOpenChange(false)}
      />
    </ResponsiveDialog>
  )
}

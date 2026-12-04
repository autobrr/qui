/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { useTranslation } from "react-i18next"
import { OrphanScanSettingsForm } from "./OrphanScanSettingsForm"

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("preferences.orphanScan.configureTitle")}</DialogTitle>
          <DialogDescription>{instanceName ?? "Instance"}</DialogDescription>
        </DialogHeader>

        <OrphanScanSettingsForm
          instanceId={instanceId}
          isRemote={isRemote}
          hasIdentity={hasIdentity}
          onSuccess={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { CrossSeedDeleteNotice, useCrossSeedDeleteCheck } from "@/components/cross-seed/RouteProtectionConfirm"
import { DeleteHistoryCheckbox } from "@/components/instances/DeleteHistoryCheckbox"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { useInstances } from "@/hooks/useInstances"
import { formatErrorMessage } from "@/lib/format-error-message"

interface DeleteInstanceDialogProps {
  instance: { id: number; name: string }
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}

export function DeleteInstanceDialog({ instance, open, onOpenChange, onDeleted }: DeleteInstanceDialogProps) {
  const { t } = useTranslation("instances")
  const { deleteInstance, isDeleting } = useInstances()
  const [deleteHistory, setDeleteHistory] = useState(false)
  const check = useCrossSeedDeleteCheck(instance.id, open)

  const confirm = () => new Promise<void>((resolve, reject) => {
    deleteInstance({ id: instance.id, name: instance.name, deleteHistory }, {
      onSuccess: () => {
        toast.success(t("card.toast.instanceDeletedTitle"), { description: t("card.toast.instanceDeletedDescription", { name: instance.name }) })
        resolve()
        onDeleted?.()
      },
      onError: (error) => {
        toast.error(t("card.toast.deleteFailedTitle"), {
          description: error instanceof Error ? formatErrorMessage(error.message) : t("card.toast.deleteFailedDescription"),
        })
        reject(error)
      },
    })
  })

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("card.deleteDialog.title")}
      description={t("card.deleteDialog.description", { name: instance.name })}
      confirmLabel={t("card.deleteDialog.confirm", { name: instance.name })}
      confirmDisabled={check.pending}
      onConfirm={confirm}
    >
      <CrossSeedDeleteNotice check={check} />
      <DeleteHistoryCheckbox checked={deleteHistory} onCheckedChange={setDeleteHistory} disabled={isDeleting} />
    </ConfirmDialog>
  )
}

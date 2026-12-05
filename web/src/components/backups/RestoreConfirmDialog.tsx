/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { formatCount } from "@/lib/utils"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import type { RestoreSummaryCounts } from "@/lib/backup-restore"
import type { RestoreMode } from "@/types"
import { useTranslation } from "react-i18next"

interface RestoreConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: RestoreMode
  torrents: RestoreSummaryCounts["torrents"]
  onConfirm: () => void
}

export function RestoreConfirmDialog({ open, onOpenChange, mode, torrents, onConfirm }: RestoreConfirmDialogProps) {
  const { t } = useTranslation("instances")

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("backups.restore.confirm.title")}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{t("backups.restore.confirm.description", { mode: t(`backups.restore.${mode}`) })}</p>
              {mode === "complete" && torrents.deleted > 0 && (
                <p className="font-medium text-destructive">{t("backups.restore.confirm.completeDeletes", { count: torrents.deleted })}</p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("backups.history.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {t("backups.restore.confirm.action", { add: formatCount(torrents.added), update: formatCount(torrents.updated), delete: formatCount(torrents.deleted) })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

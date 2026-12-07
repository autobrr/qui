/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useTranslation } from "react-i18next"
import { TorrentCreationTasks } from "./TorrentCreationTasks"

interface TorrentCreationTasksDialogProps {
  instanceId: number
  instanceName?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
  onCreateTorrent: () => void
}

export function TorrentCreationTasksDialog({
  instanceId,
  instanceName,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onCreateTorrent,
}: TorrentCreationTasksDialogProps) {
  const { t } = useTranslation("torrents")
  const title = instanceName ? `${t("creationTasks.dialogTitle")} — ${instanceName}` : t("creationTasks.dialogTitle")

  return (
    <ResponsiveDialog
      kind="quick"
      size="xl"
      closeButton
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title={title}
    >
      <TorrentCreationTasks instanceId={instanceId} onCreateTorrent={onCreateTorrent} />
    </ResponsiveDialog>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Power } from "lucide-react"
import { useTranslation } from "react-i18next"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { RestartOverlay } from "@/components/settings/RestartOverlay"
import { Button } from "@/components/ui/button"
import { useSelfUpdate } from "@/hooks/useSelfUpdate"

export function RestartButton() {
  const { t } = useTranslation("settings")
  const { restartAvailable, confirmOpen, setConfirmOpen, restart, error, overlay } = useSelfUpdate()

  if (!restartAvailable) {
    return null
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
        <Power className="mr-2 h-4 w-4" />
        {t("application.restart.button")}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("application.restart.confirmTitle")}
        description={t("application.restart.confirmDescription")}
        cancelLabel={t("common:actions.cancel")}
        confirmLabel={t("application.restart.confirm")}
        reversible
        onConfirm={restart}
      >
        {error && (
          <p className="text-sm text-destructive">{error.message}</p>
        )}
      </ConfirmDialog>
      <RestartOverlay state={overlay} />
    </>
  )
}

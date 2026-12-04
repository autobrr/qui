/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Elapsed } from "@/components/settings/Elapsed"
import { CopyButton } from "@/components/ui/copy-button"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { RestartOverlay as RestartOverlayState } from "@/hooks/useSelfUpdate"
import type { SelfUpdateResult } from "@/types"

const ROLLBACK_DOCS_URL = "https://getqui.com/docs/getting-started/installation#roll-back-an-update"

interface RestartOverlayProps {
  state: RestartOverlayState
  update?: SelfUpdateResult
  title?: string
  detail?: string
  slowDetail?: string
}

export function RestartOverlay({ state, update, title: restartingTitle, detail: restartingDetail, slowDetail }: RestartOverlayProps) {
  const { t } = useTranslation("settings")

  if (state === "hidden") {
    return null
  }

  let title = restartingTitle ?? (update ? t("application.update.overlay.restartingTitle", { version: update.version.trim().replace(/^v/, "") }) : t("application.restart.overlay.restartingTitle"))
  let detail = restartingDetail ?? t("application.restart.overlay.restartingDetail")
  if (state === "waiting") {
    detail = t("application.restart.overlay.waitingDetail")
  } else if (state === "reloading") {
    title = t("application.restart.overlay.reloadingTitle")
    detail = t("application.restart.overlay.reloadingDetail")
  } else if (state === "slow" && slowDetail) {
    detail = slowDetail
  } else if (state === "slow") {
    title = t("application.restart.overlay.slowTitle")
    detail = t("application.restart.overlay.slowDetail")
  } else if (state === "notApplied") {
    title = t("application.update.overlay.notAppliedTitle")
    detail = t("application.update.overlay.notAppliedDetail")
  } else if (state === "installed") {
    title = t("application.update.overlay.installedTitle")
    detail = t("application.update.overlay.installedDetail")
  }
  const done = state === "notApplied" || state === "installed"

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        className="inset-0 z-[100] flex w-full max-w-none translate-x-0 translate-y-0 items-center justify-center rounded-none border-0 bg-background/95 shadow-none backdrop-blur-sm sm:max-w-none">
        <div role="status" aria-live="polite" className="flex max-w-md flex-col items-center gap-3 text-center">
          {!done && <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />}
          <DialogTitle className="font-medium">{title}</DialogTitle>
          <DialogDescription>{detail}</DialogDescription>
          {!done && <Elapsed />}
          {update?.backupError && (
            <p className="text-sm text-destructive">{t("application.update.overlay.noBackup", { error: update.backupError })}</p>
          )}
          {state === "slow" && update?.rollbackCommand && (
            <div className="flex w-full flex-col gap-2 text-left">
              <p className="text-sm text-muted-foreground">{t("application.update.overlay.rollbackIntro")}</p>
              <div className="flex items-start gap-2 rounded-md border bg-muted/50 p-2">
                <code className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs">{update.rollbackCommand}</code>
                <CopyButton value={update.rollbackCommand} label={t("application.update.overlay.rollbackLabel")} className="h-7 w-7" />
              </div>
              <a className="text-sm underline" href={ROLLBACK_DOCS_URL} target="_blank" rel="noopener noreferrer">
                {t("application.update.overlay.rollbackDocs")}
              </a>
            </div>
          )}
          {done && (
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
              {t("application.update.overlay.reload")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertTriangle, ArrowRight, Download, ExternalLink, Info, Loader2 } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { Elapsed } from "@/components/settings/Elapsed"
import { useUpdateGuidance } from "@/components/settings/update-guidance"
import { Button } from "@/components/ui/button"
import { LoadingNote } from "@/components/ui/loading-note"
import { Progress } from "@/components/ui/progress"
import type { SelfUpdate } from "@/hooks/useSelfUpdate"

interface InstallUpdateButtonProps {
  selfUpdate: SelfUpdate
  release: { tag_name: string }
  className?: string
  onShowNotes?: () => void
}

export function InstallUpdateButton({ selfUpdate, release, className, onShowNotes }: InstallUpdateButtonProps) {
  const { t } = useTranslation("settings")
  const returnFocus = useReturnFocus()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const {
    selfUpdateAvailable, supportChecking, supportCheckFailed, retrySupportCheck,
    currentVersion, confirmOpen, setConfirmOpen, install, pending, error, progress, overlay,
  } = selfUpdate
  const supported = selfUpdateAvailable && !supportCheckFailed && !supportChecking
  const { guidance, howTo } = useUpdateGuidance(selfUpdate)
  const version = release.tag_name
  const percent = progress?.stage === "downloading" && progress.totalBytes > 0 ? Math.min(100, Math.floor(progress.receivedBytes * 100 / progress.totalBytes)) : undefined
  const stageText = progress?.stage === "checking" ? t("application.update.stages.checking", { version })
    : percent !== undefined ? t("application.update.stages.downloadingPercent", { version, percent })
      : progress?.stage === "installing" ? t("application.update.stages.installing", { version })
        : t("application.update.stages.downloading", { version })

  const focusCancel = (event: Event) => {
    event.preventDefault()
    returnFocus.remember()
    cancelRef.current?.focus()
  }

  const restoreFocus = (event: Event) => {
    if (overlay !== "hidden") {
      event.preventDefault()
      return
    }
    returnFocus.restore(event)
  }

  return (
    <>
      <Button variant="outline" size="sm" className={className} pending={supportChecking} onClick={() => setConfirmOpen(true)}>
        {howTo ? <Info /> : <Download />}
        {howTo ? t("application.update.howTo") : t("application.update.button")}
      </Button>
      <ResponsiveDialog
        kind="quick"
        role="alertdialog"
        size="default"
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        dismissible={!pending}
        onOpenAutoFocus={focusCancel}
        onCloseAutoFocus={restoreFocus}
        title={supportChecking ? (
          <span className="flex items-center gap-2"><LoadingNote className="flex"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /></LoadingNote>{t("application.update.support.checkingTitle")}</span>
        ) : supportCheckFailed ? t("application.update.support.failedTitle") : supported ? t("application.update.confirmTitle") : t("application.update.button")}
        description={supportChecking ? t("application.update.support.checkingDescription") : supportCheckFailed ? t("application.update.support.failedDescription") : supported ? t("application.update.confirmDescription") : t("application.update.unavailable.description")}
        footer={(
          <DialogActions>
            <Button ref={cancelRef} type="button" variant="outline" disabled={pending} onClick={() => setConfirmOpen(false)}>
              {t(supported ? "common:actions.cancel" : "common:actions.close")}
            </Button>
            {supportCheckFailed && <Button type="button" onClick={retrySupportCheck}>{t("application.update.support.retry")}</Button>}
            {supported && (
              <Button type="button" onClick={() => install(release.tag_name)} pending={pending}>
                {t("application.update.confirm")}
              </Button>
            )}
          </DialogActions>
        )}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border bg-muted/40 px-4 py-3">
            <dl className="flex items-center gap-4">
              <div>
                <dt className="text-xs text-muted-foreground">{t("application.update.currentVersion")}</dt>
                <dd className="font-mono text-sm">v{currentVersion}</dd>
              </div>
              <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden />
              <div>
                <dt className="text-xs text-muted-foreground">{t("application.update.targetVersion")}</dt>
                <dd className="font-mono text-sm font-semibold">{release.tag_name}</dd>
              </div>
            </dl>
            {onShowNotes && (
              <button type="button" className="ml-auto text-sm underline" onClick={() => { setConfirmOpen(false); onShowNotes() }}>
                {t("application.update.releaseNotes")}
              </button>
            )}
          </div>
          {supported && pending && (
            <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
              <span>{stageText}</span>
              <Elapsed className="ml-auto" />
              {percent !== undefined && <Progress value={percent} aria-label={stageText} className="basis-full" />}
            </div>
          )}
          {supported && !pending && (
            <p className="flex gap-2 text-xs text-muted-foreground">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              {t("application.update.runningWork")}
            </p>
          )}
          {!supportChecking && !supported && (supportCheckFailed || guidance) && (
            <div className={`space-y-3 rounded-md border p-4 ${supportCheckFailed ? "border-destructive/40 bg-destructive/5" : "border-info/30 bg-info/5"}`}>
              <h3 className={`flex items-center gap-2 text-sm font-medium ${supportCheckFailed ? "text-destructive" : "text-info"}`}>
                {supportCheckFailed ? <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden /> : <Info className="h-4 w-4 shrink-0 text-info" aria-hidden />}
                {t("application.update.unavailable.nextStep")}
              </h3>
              {!supportCheckFailed && guidance && <p className="text-sm leading-relaxed">{guidance.reason}</p>}
              <p className="text-sm leading-relaxed text-muted-foreground">{supportCheckFailed ? t("application.update.support.retryDescription") : guidance?.step}</p>
              {!supportCheckFailed && guidance && (
                <a className="inline-flex items-center gap-1 text-sm underline underline-offset-4" href={guidance.url} target="_blank" rel="noopener noreferrer">
                  {t("application.update.unavailable.guide")}<ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              )}
            </div>
          )}
          {supported && error && (
            <p className="text-sm text-destructive">{error.message}</p>
          )}
        </div>
      </ResponsiveDialog>
    </>
  )
}

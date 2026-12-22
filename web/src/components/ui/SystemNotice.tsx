/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { openProblemReport } from "@/components/problem-reports/open"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { SystemNoticeDismissButton } from "@/components/ui/SystemNoticeDismissButton"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useNow } from "@/hooks/useNow"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { useSystemNoticeDescription } from "@/hooks/useSystemNoticeDescription"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { systemNoticeDotColor } from "@/lib/system-notice"
import { cn } from "@/lib/utils"
import type { SystemNotice } from "@/types"

type SystemNoticeDotProps = { severity: SystemNotice["severity"]; fresh?: boolean; className?: string }

export function SystemNoticeDot({ severity, fresh = false, className }: SystemNoticeDotProps) {
  const color = systemNoticeDotColor[severity] ?? systemNoticeDotColor.error
  return (
    <span className={cn("relative flex h-2 w-2 shrink-0", className)}>
      {fresh && (
        <span className={cn("absolute inline-flex h-full w-full rounded-full opacity-70 motion-safe:animate-ping [animation-iteration-count:3]!", color.fill)} />
      )}
      <span className={cn("relative inline-flex h-2 w-2 rounded-full ring-[3px]", color.fill, color.ring)} />
    </span>
  )
}

export function SystemNoticeHeading({ count }: { count: number }) {
  const { t } = useTranslation("common")
  return (
    <>
      <span>{t("systemNotice.needsAttention")}</span>
      <span className="tabular-nums text-destructive">{count}</span>
    </>
  )
}

type SystemNoticeDetailProps = {
  notice: SystemNotice
  titleId?: string
  onNavigate?: () => void
}

function SystemNoticeSince({ openedAt }: { openedAt: string }) {
  const { t } = useTranslation("common")
  const now = useNow()
  const { formatClockTime } = useDateTimeFormatters()
  const opened = new Date(openedAt)
  const ageFrom = new Date(Math.min(opened.getTime(), now - 60 * 1000))
  return <>{t("systemNotice.since", { time: formatClockTime(opened), age: formatRelativeTime(ageFrom) })}</>
}

function hasSystemNoticeActions(notice: SystemNotice, description: ReturnType<typeof useSystemNoticeDescription>, canReport: boolean): boolean {
  return Boolean(description.action || notice.dismissible || canReport || description.logLink)
}

function SystemNoticeCause({ cause, className }: { cause: string; className?: string }) {
  const { t } = useTranslation("common")
  return (
    <div className={cn("flex items-start gap-1 rounded-md border bg-muted/40 py-1 pl-2.5 pr-1", className)}>
      <code className="min-w-0 flex-1 break-words py-0.5 font-mono text-[11px] leading-relaxed text-muted-foreground">{cause}</code>
      <CopyButton value={cause} label={t("systemNotice.causeLabel")} className="size-6" iconClassName="size-3" />
    </div>
  )
}

function SystemNoticeActions({ notice, description, canReport, onNavigate }: {
  notice: SystemNotice
  description: ReturnType<typeof useSystemNoticeDescription>
  canReport: boolean
  onNavigate?: () => void
}) {
  const { t } = useTranslation("common")
  if (!hasSystemNoticeActions(notice, description, canReport)) return null

  return (
    <>
      {description.action && (
        "run" in description.action ? (
          <Button size="xs" disabled={description.action.pending} onClick={description.action.run}>
            {description.action.label}
          </Button>
        ) : (
          <Button asChild size="xs">
            <Link to={description.action.to} search={description.action.search} onClick={onNavigate}>
              {description.action.label}
            </Link>
          </Button>
        )
      )}
      {notice.dismissible && <SystemNoticeDismissButton kind={notice.kind} />}
      {canReport && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            onNavigate?.()
            openProblemReport({ startedFrom: "notice", notice })
          }}
        >
          {t("problemReports.reportThis")}
        </Button>
      )}
      {description.logLink && (
        <Link to="/settings" search={{ tab: "logs" }} onClick={onNavigate} className="text-xs underline underline-offset-2">
          {t("systemNotice.actions.openLog")}
        </Link>
      )}
    </>
  )
}

export function SystemNoticeDetail({ notice, titleId, onNavigate }: SystemNoticeDetailProps) {
  const description = useSystemNoticeDescription(notice.kind, notice.reason)
  const canReport = useProblemReportsAvailable()

  return (
    <div>
      <div className="flex items-start gap-3 px-4 pr-10 pt-4">
        <SystemNoticeDot severity={notice.severity} className="mt-1.5" />
        <div className="min-w-0">
          <p {...(titleId && { id: titleId })} className="text-sm font-semibold leading-snug">{description.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <SystemNoticeSince openedAt={notice.openedAt} />
          </p>
        </div>
      </div>
      <div className="space-y-1.5 px-4 pb-3 pl-9 pt-2.5 text-13 leading-relaxed">
        <p>{description.effect}</p>
        <p className="text-muted-foreground">{description.fix}</p>
      </div>
      <SystemNoticeCause cause={notice.cause} className="mx-4 mb-3 ml-9" />
      {hasSystemNoticeActions(notice, description, canReport) && (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5 pl-9">
          <SystemNoticeActions notice={notice} description={description} canReport={canReport} onNavigate={onNavigate} />
        </div>
      )}
    </div>
  )
}

type SystemNoticeDialogProps = {
  notice?: SystemNotice
  returnFocusTo?: HTMLElement | null
  onClose: () => void
}

export function SystemNoticeDialog(props: SystemNoticeDialogProps) {
  const [mounted, setMounted] = useState(props.notice !== undefined)
  if (props.notice !== undefined && !mounted) setMounted(true)
  if (!mounted) return null
  return <SystemNoticeDialogPanel {...props} />
}

function SystemNoticeDialogPanel({ notice, returnFocusTo, onClose }: SystemNoticeDialogProps) {
  const description = useSystemNoticeDescription(notice?.kind ?? "", notice?.reason)
  const canReport = useProblemReportsAvailable()

  return (
    <ResponsiveDialog
      kind="quick"
      size="sm"
      closeButton
      open={notice !== undefined}
      onOpenChange={(open) => !open && onClose()}
      headerStart={notice && <SystemNoticeDot severity={notice.severity} />}
      title={notice ? description.title : ""}
      description={notice && <SystemNoticeSince openedAt={notice.openedAt} />}
      onCloseAutoFocus={(event) => {
        if (returnFocusTo?.isConnected) {
          event.preventDefault()
          returnFocusTo.focus()
        }
      }}
      footer={notice && hasSystemNoticeActions(notice, description, canReport) ? (
        <div className="flex flex-wrap items-center gap-2">
          <SystemNoticeActions notice={notice} description={description} canReport={canReport} onNavigate={onClose} />
        </div>
      ) : undefined}
    >
      {notice && (
        <div className="space-y-3">
          <div className="space-y-1.5 text-13 leading-relaxed">
            <p>{description.effect}</p>
            <p className="text-muted-foreground">{description.fix}</p>
          </div>
          <SystemNoticeCause cause={notice.cause} />
        </div>
      )}
    </ResponsiveDialog>
  )
}

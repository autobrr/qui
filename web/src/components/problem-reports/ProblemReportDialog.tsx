/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, Eye, Loader2, MessageSquareWarning, Send, ShieldCheck } from "lucide-react"
import { useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  finishProblemReportDraftSend,
  newSubmissionId,
  startProblemReportDraftSend,
  updateProblemReportDraft,
  useProblemReportDraft,
  type ProblemReportAttempt
} from "@/components/problem-reports/draft"
import { FactsPlaceholder } from "@/components/kit/Placeholder"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { problemReportFactsQuery, useWarmProblemReport } from "@/components/problem-reports/facts"
import { closeProblemReport, openProblemReport, showProblemReportView, useProblemReportOpenState, type ProblemReportOpenState } from "@/components/problem-reports/open"
import { Refusal, ReportsOffNotice } from "@/components/problem-reports/Refusal"
import { isReportsOff, refreshWhenReportsOff } from "@/components/problem-reports/reports-off"
import { useReportImage } from "@/components/problem-reports/report-image"
import { ReportImageField } from "@/components/problem-reports/ReportImage"
import { ReportDetails } from "@/components/problem-reports/ReportDetails"
import { SubjectBlock } from "@/components/problem-reports/ReportSubject"
import { useReportSelection } from "@/components/problem-reports/selection"
import { SENDER_KEY, senderKey, useSender } from "@/components/problem-reports/sender"
import { SenderMenu, SignInNote } from "@/components/problem-reports/SenderMenu"
import { brrbinPrivacyURL, SEND_REPORT_KEY, useSentReports } from "@/components/problem-reports/sent-reports"
import { SentReportsEntry, SentReportsView } from "@/components/problem-reports/SentReports"
import { reportKey, reportOrigin, subjectReport } from "@/components/problem-reports/subject"
import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { api, APIError } from "@/lib/api"
import { withV } from "@/lib/build-info"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { failedRequests } from "@/lib/failed-requests"
import { useIncognitoMode } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type {
  ProblemReportBrowserErrors,
  ProblemReportBrowserFacts,
  ProblemReportPayload,
  ProblemReportSender
} from "@/types"

const WIDE_QUERY = "(min-width: 1024px)"

export function ProblemReportButton({ className }: { className?: string }) {
  const { t } = useTranslation("common")
  const queryClient = useQueryClient()
  const available = useProblemReportsAvailable()
  if (!available) return null
  const warm = () => void queryClient.prefetchQuery(problemReportFactsQuery())

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className={className} onPointerEnter={warm} onFocus={warm} onClick={() => openProblemReport()} aria-label={t("problemReports.reportProblem")}>
          <MessageSquareWarning className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {t("problemReports.reportProblem")}
      </TooltipContent>
    </Tooltip>
  )
}

export function ProblemReportMenuItem() {
  const { t } = useTranslation("common")
  const available = useProblemReportsAvailable()
  const warm = useWarmProblemReport()
  if (!available) return null

  return (
    <DropdownMenuItem onPointerEnter={warm} onFocus={warm} onSelect={() => openProblemReport()}>
      <MessageSquareWarning className="h-4 w-4" />
      {t("problemReports.reportProblem")}
    </DropdownMenuItem>
  )
}

export function ProblemReportDialogRoot() {
  const state = useProblemReportOpenState()
  const { open, view } = state
  const wide = useMediaQuery(WIDE_QUERY)
  const available = useProblemReportsAvailable()
  const [sessionId, setSessionId] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSessionId((id) => id + 1)
  }

  if (!available && view === "sent") {
    return <SentReportsOnlyDialog open={open} />
  }

  return <ProblemReportComposerDialog key={sessionId} {...state} wide={wide} />
}

function SentReportsOnlyDialog({ open }: { open: boolean }) {
  const { t } = useTranslation("common")
  return (
    <ResponsiveDialog
      kind="quick"
      size="sm"
      closeButton
      open={open}
      onOpenChange={(next) => !next && closeProblemReport()}
      headerStart={<MessageSquareWarning className="size-4 shrink-0 text-muted-foreground" />}
      title={t("problemReports.sentReports.title")}
      description={t("problemReports.sentReports.subtitleOff")}
    >
      <SentReportsView />
    </ResponsiveDialog>
  )
}

interface Submission {
  report: ProblemReportPayload
  sent: ProblemReportAttempt
  image?: Blob
  sender: ProblemReportSender
}

function ProblemReportComposerDialog({ open, subject, recentErrors, view, wide }: ProblemReportOpenState & { wide: boolean }) {
  const { t } = useTranslation("common")
  const sent = view === "sent"
  const preview = view === "preview"
  const queryClient = useQueryClient()
  const { text, logScope, attempt } = useProblemReportDraft()
  const [browser] = useState(browserFacts)
  const [failed] = useState(failedRequests)
  const settingsSettled = useClientSettingsSettled()
  const [incognito] = useIncognitoMode()
  const error = subject.startedFrom === "menu" ? subject.error : undefined
  const recent = incognito ? undefined : recentErrors
  const [uploaded, setUploaded] = useState(0)
  const textId = useId()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const previewRef = useRef<HTMLButtonElement>(null)
  const previewStart = useRef<HTMLDivElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)

  const backToReport = () => {
    flushSync(() => showProblemReportView("compose"))
    if (preview) previewRef.current?.focus()
    else textRef.current?.focus()
  }

  const factsQuery = useQuery({ ...problemReportFactsQuery(subject), enabled: open })
  const senderControls = useSender(open)
  const shownSender: ProblemReportSender = senderControls.sender ?? { anonymous: true }
  const sendMutation = useMutation({
    mutationKey: SEND_REPORT_KEY,
    mutationFn: ({ report, sender, image }: Submission) => api.sendProblemReport(report, sender, image, setUploaded),
    onSuccess: (_report, { sent: sentAttempt }) => {
      finishProblemReportDraftSend(sentAttempt)
      toast.success(t("problemReports.sent"))
    },
    onError: (error) => {
      if (error instanceof APIError && error.message === "token_rejected") void queryClient.invalidateQueries({ queryKey: SENDER_KEY })
      refreshWhenReportsOff(queryClient, error)
    },
  })
  const sentReports = useSentReports(open)
  const sending = sendMutation.isPending
  const image = useReportImage(senderControls.sender?.anonymous === false, sending)

  const infoSaysOff = useQuery({ ...applicationInfoQuery, enabled: false }).data?.problemReports === false
  const reportsOff = infoSaysOff || [sendMutation.error, factsQuery.error, senderControls.signIn.phase === "failed" ? senderControls.signIn.error : null].some(isReportsOff)
  const facts = factsQuery.data
  const selection = useReportSelection(settingsSettled && incognito, logScope, facts)
  const ready = settingsSettled && !!facts && !sending && image.state.phase !== "reading"
  const canSend = ready && text.trim() !== "" && !reportsOff
  const send = () => {
    if (!canSend) return
    setUploaded(0)
    const { kept, scope } = selection
    const details = subjectReport(subject, kept, facts)
    const errors: ProblemReportBrowserErrors = {
      error: kept("error") ? error : undefined,
      recentErrors: kept("recent") ? recent : undefined,
    }
    const excludeFailed = failed.length > 0 && !kept("failed")
    const key = reportKey({
      ...details,
      ...errors,
      excludeFailed: excludeFailed || undefined,
      excludeLogs: scope !== logScope || undefined,
    }) + image.key + senderKey(shownSender)
    const sentAttempt = startProblemReportDraftSend(newSubmissionId, key)
    const report: ProblemReportPayload = {
      submissionId: sentAttempt.submissionId,
      text: sentAttempt.text,
      ...details,
      qui: facts.qui,
      instances: facts.instances,
      browser: { ...browser, ...errors },
      failedRequests: excludeFailed ? [] : [...failed],
      logs: !selection.hasLogs || scope === "none" ? { scope: "none", lines: [] } : { scope, lines: facts.logs[scope] },
    }
    sendMutation.mutate({ report, sender: shownSender, image: image.image, sent: sentAttempt }, { onSuccess: closeProblemReport })
  }

  const startedFrom = reportOrigin(subject, selection.kept)
  const refusal = reportsOff ? <ReportsOffNotice /> : sendMutation.isError && attempt && <Refusal error={sendMutation.error} />
  const notes = !reportsOff && (
    <>
      {factsQuery.isError && (
        <p role="alert" className="text-xs text-destructive">{t("problemReports.factsFailed", { message: factsQuery.error.message })}</p>
      )}
      <SignInNote signIn={senderControls.signIn} />
      {senderControls.sender && <PrivacyLine sender={senderControls.sender} brrbinUrl={facts?.brrbinUrl ?? sentReports.data?.brrbinUrl} />}
      {facts?.qui.newerRelease && <NewerRelease running={facts.qui.version} newer={facts.qui.newerRelease} />}
    </>
  )
  const details = !settingsSettled || factsQuery.isPending ? <FactsPlaceholder rows={3} /> : facts && (
    <ReportDetails
      key={incognito ? "incognito" : "normal"}
      facts={facts}
      subject={subject}
      browser={browser}
      failed={failed}
      recent={recent}
      selection={selection}
      sending={sending}
      preview={preview}
    />
  )
  const sender = <SenderMenu controls={senderControls} disabled={sending} />
  const sendingLabel = !sendMutation.variables?.image ? t("problemReports.sending") : uploaded < 1 ? t("problemReports.sendingPercent", { percent: Math.floor(uploaded * 100) }) : t("problemReports.sendingWithImage")
  const footer = (
    <div className="flex flex-wrap items-center gap-1.5">
      {(sent || preview) && (
        <Button ref={backRef} size="sm" variant="outline" onClick={backToReport} disabled={sending}>
          <ArrowLeft />{t("problemReports.sentReports.back")}
        </Button>
      )}
      {!sent && (
        <Button size="sm" disabled={!canSend} onClick={send} className={preview ? "ml-auto" : undefined}>
          {sending ? <Loader2 className="animate-spin" /> : <Send />}
          {sending ? sendingLabel : facts?.qui.newerRelease ? t("problemReports.sendAnyway") : t("problemReports.send")}
        </Button>
      )}
      {view === "compose" && (
        <>
          <Button
            ref={previewRef}
            variant="secondary"
            size="sm"
            disabled={!ready}
            onClick={() => {
              flushSync(() => showProblemReportView("preview"))
              previewStart.current?.scrollIntoView?.({ block: "start" })
              backRef.current?.focus()
            }}
          >
            <Eye />{t("problemReports.preview")}
          </Button>
          {wide && sender}
          <SentReportsEntry reports={sentReports.data?.reports} />
        </>
      )}
    </div>
  )
  return (
    <ResponsiveDialog
      kind="form"
      size={sent ? "sm" : wide && !preview ? "wide" : "default"}
      bodyScroll={wide && view === "compose" ? "none" : "auto"}
      open={open}
      onOpenChange={(next) => !next && closeProblemReport()}
      headerStart={preview ? <Eye className="size-4 shrink-0" /> : <MessageSquareWarning className="size-4 shrink-0" />}
      title={sent ? t("problemReports.sentReports.title") : preview ? t("problemReports.previewTitle") : t("problemReports.reportProblem")}
      description={sent ? t("problemReports.sentReports.subtitle") : preview
        ? `${shownSender.anonymous ? t("problemReports.sender.anonymous") : shownSender.name} · ${t("problemReports.previewNote")}`
        : t("problemReports.subtitle")}
      error={!sent && refusal}
      footer={footer}
    >
      {sent ? (
        <SentReportsView />
      ) : preview ? (
        <div ref={previewStart} className="space-y-4 border-t pt-4 text-13 [overflow-wrap:anywhere]">
          <section>
            <h3 className="mb-1 font-semibold">{t("problemReports.textLabel")}</h3>
            <p className="whitespace-pre-wrap">{text}</p>
            {image.state.phase === "ready" && <img src={image.state.preview} alt={t("problemReports.image.preview")} className="mt-2 max-h-52 max-w-full rounded-md" />}
          </section>
          {details}
          {notes}
        </div>
      ) : (
        <div
          tabIndex={-1}
          {...image.zone}
          className={cn("-mx-4 -mb-4 border-t border-border/60 outline-none sm:-mx-6", wide && "grid max-h-[min(30rem,65dvh)] min-h-0 grid-cols-[1.05fr_1fr] overflow-hidden")}
        >
          <div className={cn("flex min-w-0 flex-col gap-3 p-4 sm:p-5", wide && "min-h-0 overflow-y-auto")}>
            {settingsSettled && <SubjectBlock subject={subject} incognito={incognito} />}
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor={textId} className="text-13 font-semibold">{t("problemReports.whatHappened")}</label>
              <Textarea
                ref={textRef}
                id={textId}
                autoFocus
                required
                value={text}
                onChange={event => updateProblemReportDraft({ text: event.target.value })}
                onKeyDown={event => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send()
                }}
                placeholder={t(`problemReports.placeholders.${startedFrom}`)}
                disabled={sending}
                className="min-h-24 flex-1 field-sizing-fixed resize-none text-base leading-relaxed md:text-13 lg:min-h-32"
              />
            </div>
            <div className={cn(!wide && "flex flex-wrap items-center gap-x-2 gap-y-1")}>
              {!wide && sender}
              <ReportImageField controls={image} anonymous={senderControls.sender?.anonymous === true} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="mt-px size-3.5 shrink-0" />
                <span>{t("problemReports.nothingSent")}</span>
              </div>
              {notes}
            </div>
          </div>
          <aside
            aria-label={t("problemReports.whatGetsSent")}
            className={cn("min-w-0 bg-muted/30 p-4 text-13 [overflow-wrap:anywhere] sm:p-5", wide && "min-h-0 overflow-y-auto")}
          >
            {details}
          </aside>
        </div>
      )}
    </ResponsiveDialog>
  )
}

function PrivacyLine({ sender, brrbinUrl }: { sender: ProblemReportSender; brrbinUrl: string | undefined }) {
  const { t } = useTranslation("common")
  return (
    <p className="text-xs text-muted-foreground text-pretty">
      {sender.anonymous
        ? t("problemReports.privacy.anonymous")
        : t("problemReports.privacy.signedIn", { provider: t(`problemReports.sender.providers.${sender.provider}`), name: sender.name })}
      {brrbinUrl !== undefined && (
        <>
          {" "}
          <a href={brrbinPrivacyURL(brrbinUrl)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
            {t("problemReports.privacy.link")}
          </a>
        </>
      )}
    </p>
  )
}

function NewerRelease({ running, newer }: { running: string; newer: { version: string; url: string } }) {
  return (
    <p className="text-xs text-muted-foreground text-pretty">
      <Trans
        i18nKey="problemReports.newerRelease"
        ns="common"
        values={{ running: withV(running), newer: newer.version }}
        components={{
          release: <a href={newer.url} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2" />,
        }}
      />
    </p>
  )
}

function browserFacts(): ProblemReportBrowserFacts {
  return {
    route: window.location.pathname,
    userAgent: navigator.userAgent,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
  }
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, MessageSquareWarning } from "lucide-react"
import { memo, useMemo, useRef, useState, type RefObject } from "react"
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
import { BrowserErrorPart, CauseBox, Disclose, SubjectBlock, SubjectPart, SubjectToggle, type SubjectPartProps } from "@/components/problem-reports/ReportSubject"
import { SENDER_KEY, senderKey, useSender, type SenderControls } from "@/components/problem-reports/sender"
import { SenderMenu, SignInNote } from "@/components/problem-reports/SenderMenu"
import { brrbinPrivacyURL, SEND_REPORT_KEY, useSentReports } from "@/components/problem-reports/sent-reports"
import { SentReportsEntry, SentReportsView } from "@/components/problem-reports/SentReports"
import { reportKey, searchFactRows, subjectReport, type FactRow } from "@/components/problem-reports/subject"
import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { api, APIError } from "@/lib/api"
import { withV } from "@/lib/build-info"
import { failedRequests, type FailedRequest } from "@/lib/failed-requests"
import { useIncognitoMode } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type {
  ListedProblemReport,
  ProblemReportBrowserErrors,
  ProblemReportBrowserFacts,
  ProblemReportFacts,
  ProblemReportLogScope,
  ProblemReportSender,
  ProblemReportStartedFrom
} from "@/types"

const WIDE_QUERY = "(min-width: 1024px)"
const PINNED_LOGS_QUERY = "(min-height: 640px)"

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
          <MessageSquareWarning className="h-3.5 w-3.5" />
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

function ProblemReportComposerDialog({ open, subject, recentErrors, view, wide }: ProblemReportOpenState & { wide: boolean }) {
  const { t } = useTranslation("common")
  const sent = view === "sent"
  const queryClient = useQueryClient()
  const { text, logScope, attempt } = useProblemReportDraft()
  const [browser] = useState(browserFacts)
  const [failed] = useState(failedRequests)
  const [subjectKept, setSubjectKept] = useState(true)
  const [includeRecent, setIncludeRecent] = useState(false)
  const [incognito] = useIncognitoMode()
  const error = subject.startedFrom === "menu" ? subject.error : undefined
  const recent = incognito ? undefined : recentErrors
  if (!recent && includeRecent) setIncludeRecent(false)
  const recentText = useMemo(() => recent?.map(entry => `${entry.time} ${entry.source}  ${entry.message}`).join("\n\n"), [recent])
  const selected: ProblemReportBrowserErrors = {
    error: subjectKept ? error : undefined,
    recentErrors: includeRecent ? recent : undefined,
  }
  const [uploaded, setUploaded] = useState(0)
  const textRef = useRef<HTMLTextAreaElement>(null)

  const backToReport = () => {
    flushSync(() => showProblemReportView("compose"))
    textRef.current?.focus()
  }

  const factsQuery = useQuery({ ...problemReportFactsQuery(subject), enabled: open })
  const senderControls = useSender(open)
  const shownSender: ProblemReportSender = senderControls.sender ?? { anonymous: true }
  const sendMutation = useMutation({
    mutationKey: SEND_REPORT_KEY,
    mutationFn: ({ facts, sent: sentAttempt, image }: { facts: ProblemReportFacts; sent: ProblemReportAttempt; image?: Blob }) => api.sendProblemReport({
      submissionId: sentAttempt.submissionId,
      text: sentAttempt.text,
      ...subjectReport(subject, subjectKept, facts),
      qui: facts.qui,
      instances: facts.instances,
      browser: { ...browser, ...selected },
      failedRequests: [...failed],
      logs: { scope: sentAttempt.logScope, lines: logLines(facts, sentAttempt.logScope) },
    }, shownSender, image, setUploaded),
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
  const image = useReportImage(senderControls.sender?.anonymous === false, sendMutation.isPending)

  const infoSaysOff = useQuery({ ...applicationInfoQuery, enabled: false }).data?.problemReports === false
  const reportsOff = infoSaysOff || [sendMutation.error, factsQuery.error, senderControls.signIn.phase === "failed" ? senderControls.signIn.error : null].some(isReportsOff)

  const facts = factsQuery.data
  const canSend = facts !== undefined && text.trim() !== "" && !sendMutation.isPending && image.state.phase !== "reading"
  const send = () => {
    if (!canSend) return
    setUploaded(0)
    const key = reportKey({ ...subjectReport(subject, subjectKept, facts), ...selected }) + image.key + senderKey(shownSender)
    sendMutation.mutate({ facts, image: image.image, sent: startProblemReportDraftSend(newSubmissionId, key) }, { onSuccess: closeProblemReport })
  }

  const setText = (next: string) => updateProblemReportDraft({ text: next })
  const setLogScope = (next: ProblemReportLogScope) => updateProblemReportDraft({ logScope: next })
  const startedFrom = facts ? subjectReport(subject, subjectKept, facts).startedFrom : subject.startedFrom
  const keep = { subject, kept: subjectKept, onKeptChange: setSubjectKept, disabled: sendMutation.isPending }
  const subjectBlock = (
    <>
      <SubjectBlock subject={subject} kept={subjectKept} facts={facts} />
      {error && (
        <BrowserErrorPart
          title={t("problemReports.browserError")}
          value={error}
          checked={subjectKept}
          onChange={setSubjectKept}
          disabled={sendMutation.isPending}
          expanded
        />
      )}
      {recentText && (
        <BrowserErrorPart
          title={t("problemReports.recentErrors")}
          value={recentText}
          checked={includeRecent}
          onChange={setIncludeRecent}
          disabled={sendMutation.isPending}
        />
      )}
    </>
  )
  const report: Report = { startedFrom, keep, text, setText, logScope, setLogScope, facts, browser, failed, sending: sendMutation.isPending, send, textRef }
  const notes = reportsOff ? <ReportsOffNotice /> : (
    <>
      {factsQuery.isError && (
        <p role="alert" className="text-xs text-destructive">{t("problemReports.factsFailed", { message: factsQuery.error.message })}</p>
      )}
      <SignInNote signIn={senderControls.signIn} />
      {sendMutation.isError && attempt ? <Refusal error={sendMutation.error} /> : senderControls.sender && <PrivacyLine sender={senderControls.sender} brrbinUrl={facts?.brrbinUrl ?? sentReports.data?.brrbinUrl} />}
      {facts?.qui.newerRelease && <NewerRelease running={facts.qui.version} newer={facts.qui.newerRelease} />}
    </>
  )
  const footer = sent ? (
    <div className="flex items-center gap-2">
      <Button size="xs" variant="outline" onClick={backToReport}>
        {t("problemReports.sentReports.back")}
      </Button>
    </div>
  ) : (
    <ActionBar
      canSend={canSend}
      sending={sendMutation.isPending}
      withImage={sendMutation.variables?.image !== undefined}
      uploaded={uploaded}
      newerRelease={facts?.qui.newerRelease !== undefined}
      onSend={send}
      senderControls={senderControls}
      sentReports={sentReports.data?.reports}
    />
  )

  return (
    <ResponsiveDialog
      kind="form"
      size={sent ? "sm" : wide ? "xl" : "default"}
      bodyScroll={wide && !sent ? "none" : "auto"}
      open={open}
      onOpenChange={(next) => !next && closeProblemReport()}
      headerStart={<MessageSquareWarning className="size-4 shrink-0 text-muted-foreground" />}
      title={sent ? t("problemReports.sentReports.title") : t("problemReports.reportProblem")}
      description={sent ? t("problemReports.sentReports.subtitle") : t("problemReports.subtitle")}
      footer={footer}
    >
      {sent ? (
        <SentReportsView />
      ) : wide ? (
        <div tabIndex={-1} {...image.zone} className="grid h-[min(38rem,68dvh)] min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,25rem)] overflow-hidden border-t outline-none xl:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]">
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-4 pt-4">
            {subjectBlock}
            <ReportText report={report} className="min-h-32 flex-1" />
            <ReportImageField controls={image} anonymous={senderControls.sender?.anonymous === true} />
            {notes}
          </div>
          <WhatGetsSent report={report} loading={factsQuery.isPending} />
        </div>
      ) : (
        <div tabIndex={-1} {...image.zone} className="space-y-3 outline-none">
          {subjectBlock}
          <ReportText report={report} className="min-h-24" />
          <ReportImageField controls={image} anonymous={senderControls.sender?.anonymous === true} />
          <SentWithIt report={report} loading={factsQuery.isPending} />
          {notes}
        </div>
      )}
    </ResponsiveDialog>
  )
}

interface Report {
  startedFrom: ProblemReportStartedFrom
  keep: SubjectPartProps
  text: string
  setText: (text: string) => void
  logScope: ProblemReportLogScope
  setLogScope: (scope: ProblemReportLogScope) => void
  facts: ProblemReportFacts | undefined
  browser: ProblemReportBrowserFacts
  failed: readonly FailedRequest[]
  sending: boolean
  send: () => void
  textRef: RefObject<HTMLTextAreaElement | null>
}

function ReportText({ report, className }: { report: Report; className?: string }) {
  const { t } = useTranslation("common")
  return (
    <Textarea
      ref={report.textRef}
      autoFocus
      required
      aria-label={t("problemReports.textLabel")}
      value={report.text}
      onChange={(event) => report.setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) report.send()
      }}
      placeholder={t(`problemReports.placeholders.${report.startedFrom}`)}
      disabled={report.sending}
      className={cn("resize-none text-13 leading-relaxed", className)}
    />
  )
}

function ActionBar({ canSend, sending, withImage, uploaded, newerRelease, onSend, senderControls, sentReports }: {
  canSend: boolean
  sending: boolean
  withImage: boolean
  uploaded: number
  newerRelease: boolean
  onSend: () => void
  senderControls: SenderControls
  sentReports: ListedProblemReport[] | undefined
}) {
  const { t } = useTranslation("common")
  const sendingLabel = !withImage ? t("problemReports.sending") : uploaded < 1 ? t("problemReports.sendingPercent", { percent: Math.floor(uploaded * 100) }) : t("problemReports.sendingWithImage")
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="xs" disabled={!canSend} onClick={onSend}>
        {sending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
        {sending ? sendingLabel : newerRelease ? t("problemReports.sendAnyway") : t("problemReports.send")}
      </Button>
      <SenderMenu controls={senderControls} disabled={sending} />
      <SentReportsEntry reports={sentReports} />
    </div>
  )
}

function PrivacyLine({ sender, brrbinUrl }: { sender: ProblemReportSender; brrbinUrl: string | undefined }) {
  const { t } = useTranslation("common")
  return (
    <p className="text-xs leading-5 text-muted-foreground text-pretty">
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
    <p className="text-xs leading-5 text-muted-foreground text-pretty">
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

function SentWithIt({ report, loading }: { report: Report; loading: boolean }) {
  const { t } = useTranslation("common")
  const [open, setOpen] = useState<null | "details" | "logs">(null)
  const toggle = (part: "details" | "logs") => setOpen(open === part ? null : part)
  const rows = useFactRows(report)
  const { facts } = report
  const logsOpen = open === "logs" && report.logScope !== "none"

  return (
    <div className="space-y-1.5 text-13">
      <p className="text-xs text-muted-foreground">{t("problemReports.sentWithIt")}</p>
      {loading ? (
        <FactsPlaceholder rows={3} />
      ) : facts && (
        <>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1">{t("problemReports.summary", { version: withV(facts.qui.version), count: facts.instances.length })}</span>
            <Disclose open={open === "details"} onClick={() => toggle("details")} label={t("problemReports.details")} />
          </div>
          {open === "details" && <CauseBox value={rowsText(rows)} copyLabel={t("problemReports.details")} />}
          <SubjectToggle {...report.keep} />
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("min-w-0 flex-1", report.logScope === "none" && "text-muted-foreground line-through")}>{t("problemReports.logs.title")}</span>
            <LogScope report={report} />
            <Disclose open={logsOpen} onClick={() => toggle("logs")} label={t("problemReports.view")} disabled={report.logScope === "none"} />
          </div>
          {logsOpen && <LogBox lines={logLines(facts, report.logScope)} />}
          <LogNotes facts={facts} logScope={report.logScope} startedFrom={report.startedFrom} />
        </>
      )}
    </div>
  )
}

function WhatGetsSent({ report, loading }: { report: Report; loading: boolean }) {
  const { t } = useTranslation("common")
  const rows = useFactRows(report)
  const pinned = useMediaQuery(PINNED_LOGS_QUERY)
  const { facts } = report

  return (
    <aside aria-label={t("problemReports.whatGetsSent")} className={cn("min-h-0 border-l bg-muted/30", pinned ? "flex flex-col overflow-hidden" : "overflow-y-auto")}>
      <div className="px-4 pb-3 pt-4">
        <p className="text-sm font-semibold leading-snug">{t("problemReports.whatGetsSent")}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("problemReports.whatGetsSentNote")}</p>
      </div>
      {loading ? (
        <FactsPlaceholder rows={8} className="border-y px-4 py-3" />
      ) : facts && (
        <>
          <div className={cn("border-y", pinned && "min-h-0 flex-1 overflow-y-auto")}>
            <SubjectPart {...report.keep} />
            <Rows rows={rows} className="border-y-0" />
          </div>
          <div className={cn("space-y-2 px-4 pb-4", pinned ? "shrink-0 pt-3" : "pt-4")}>
            <div className="flex items-center gap-2 text-13">
              <span className={cn("min-w-0 flex-1 font-medium", report.logScope === "none" && "text-muted-foreground line-through")}>{t("problemReports.logs.title")}</span>
              <LogScope report={report} />
            </div>
            {report.logScope !== "none" && <LogBox lines={logLines(facts, report.logScope)} compact={pinned} />}
            <LogNotes facts={facts} logScope={report.logScope} startedFrom={report.startedFrom} />
          </div>
        </>
      )}
    </aside>
  )
}

function LogScope({ report }: { report: Report }) {
  const { t } = useTranslation("common")
  return (
    <Select value={report.logScope} onValueChange={(value) => report.setLogScope(value as ProblemReportLogScope)} disabled={report.sending}>
      <SelectTrigger size="sm" aria-label={t("problemReports.logs.scopeLabel")} className="h-7 gap-1 px-2 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="warnings" className="text-xs">{t("problemReports.logs.scopes.warnings")}</SelectItem>
        <SelectItem value="all" className="text-xs">{t("problemReports.logs.scopes.all")}</SelectItem>
        <SelectItem value="none" className="text-xs">{t("problemReports.logs.scopes.none")}</SelectItem>
      </SelectContent>
    </Select>
  )
}

function LogNotes({ facts, logScope, startedFrom }: { facts: ProblemReportFacts; logScope: ProblemReportLogScope; startedFrom: ProblemReportStartedFrom }) {
  const { t } = useTranslation("common")
  const count = logLines(facts, logScope).length
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {logScope === "warnings"
          ? t("problemReports.logs.notes.warnings", { count })
          : logScope === "all"
            ? t("problemReports.logs.notes.all", { count, level: facts.qui.logLevel })
            : t("problemReports.logs.notes.none")}
      </p>
      {!logsHoldDebug(facts.qui.logLevel) && (
        <p className="text-xs text-muted-foreground">
          {t(startedFrom === "search" ? "problemReports.logs.debugMissingSearch" : "problemReports.logs.debugMissing", { level: facts.qui.logLevel })}
        </p>
      )}
    </>
  )
}

const LogBox = memo(function LogBox({ lines, compact }: { lines: string[]; compact?: boolean }) {
  const { t } = useTranslation("common")
  if (lines.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("problemReports.logs.empty")}</p>
  }
  return (
    <div className="flex items-start gap-1 rounded-md border bg-muted/40 py-1 pl-2.5 pr-1">
      <code className={cn("min-w-0 flex-1 overflow-y-auto py-0.5 font-mono text-[11px] leading-relaxed text-muted-foreground", compact ? "max-h-36" : "max-h-52")}>
        {lines.map((line, index) => <span key={index} className="block break-words pl-4 -indent-4">{line}</span>)}
      </code>
      <CopyButton value={lines.join("\n")} label={t("problemReports.logs.title")} className="size-6" iconClassName="size-3" />
    </div>
  )
})

function Rows({ rows, className }: { rows: FactRow[]; className?: string }) {
  return (
    <dl className={cn("divide-y border-y", className)}>
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline gap-3 px-4 py-2">
          <dt className="w-28 shrink-0 text-xs uppercase text-muted-foreground xl:w-36">{row.label}</dt>
          <dd className="min-w-0 flex-1">
            <p className={cn("break-words", row.mono ? "font-mono text-xs" : "text-13 font-medium")}>{row.value}</p>
            {row.secondary && <p className="break-words text-xs text-muted-foreground">{row.secondary}</p>}
            {row.lines?.map((line, index) => <p key={index} className="break-words font-mono text-[11px] text-muted-foreground">{line}</p>)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function rowsText(rows: FactRow[]): string {
  return rows.flatMap((row) => [
    `${row.label}: ${row.value}${row.secondary ? `, ${row.secondary}` : ""}`,
    ...(row.lines ?? []).map((line) => `  ${line}`),
  ]).join("\n")
}

function useFactRows({ facts, browser, failed, keep: { subject, kept } }: Report): FactRow[] {
  const { t } = useTranslation("common")
  const { formatISOTimestamp } = useDateTimeFormatters()
  return useMemo(() => {
    if (!facts) return []
    const { qui } = facts
    const { notices } = subjectReport(subject, kept, facts)
    const none = t("problemReports.facts.none")

    return [
      { label: t("problemReports.facts.version"), value: withV(qui.version), secondary: qui.commit, mono: true },
      {
        label: t("problemReports.facts.system"),
        value: `${qui.os}/${qui.arch}`,
        secondary: qui.appContainer ? t("problemReports.facts.appContainer") : undefined,
        mono: true,
      },
      { label: t("problemReports.facts.database"), value: qui.database, mono: true },
      { label: t("problemReports.facts.logLevel"), value: qui.logLevel, mono: true },
      { label: t("problemReports.facts.started"), value: formatISOTimestamp(qui.startedAt) },
      {
        label: t("problemReports.facts.experimentalFeatures"),
        value: qui.experimentalFeatures.length > 0 ? qui.experimentalFeatures.join(", ") : none,
        mono: qui.experimentalFeatures.length > 0,
      },
      ...facts.instances.map((instance, index) => ({
        label: t("problemReports.facts.instance", { number: index + 1 }),
        value: t("problemReports.facts.versions", {
          qbittorrent: instance.qbittorrentVersion ?? t("problemReports.facts.unknownVersion"),
          libtorrent: instance.libtorrentVersion ?? t("problemReports.facts.unknownVersion"),
        }),
        secondary: [
          t(`problemReports.facts.states.${instance.state}`),
          instance.torrentCount !== undefined && t("problemReports.facts.torrentCount", { count: instance.torrentCount }),
        ].filter(Boolean).join(", "),
      })),
      {
        label: t("problemReports.facts.notices"),
        value: notices.length > 0 ? t("problemReports.facts.openCount", { count: notices.length }) : none,
        lines: notices.map((notice) => [
          t([`systemNotice.kinds.${notice.kind}.title`, "systemNotice.unknown.title"]),
          formatISOTimestamp(notice.openedAt),
          notice.cause,
        ].join(" · ")),
      },
      ...searchFactRows(facts, t),
      { label: t("problemReports.facts.page"), value: browser.route, mono: true },
      {
        label: t("problemReports.facts.browser"),
        value: browser.userAgent,
        secondary: t("problemReports.facts.screen", { width: browser.viewportWidth, height: browser.viewportHeight, ratio: browser.devicePixelRatio }),
        mono: true,
      },
      {
        label: t("problemReports.facts.failedRequests"),
        value: failed.length > 0 ? t("problemReports.facts.failedCount", { count: failed.length }) : none,
        lines: failed.map((request) => [
          `${request.method} ${request.path}`,
          request.status ?? t("problemReports.facts.noAnswer"),
          request.error,
          formatISOTimestamp(request.time),
        ].join(" · ")),
      },
    ]
  }, [facts, subject, kept, browser, failed, t, formatISOTimestamp])
}

function logLines(facts: ProblemReportFacts, scope: ProblemReportLogScope): string[] {
  switch (scope) {
    case "warnings":
      return facts.logs.warnings
    case "all":
      return facts.logs.all
    case "none":
      return []
  }
}

function logsHoldDebug(level: string): boolean {
  const normalized = level.trim().toLowerCase()
  return normalized === "debug" || normalized === "trace"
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

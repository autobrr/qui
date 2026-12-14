/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronRight, ListTree } from "lucide-react"
import { useId, useState } from "react"
import { useTranslation } from "react-i18next"

import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { SystemNoticeDot } from "@/components/ui/SystemNotice"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useSystemNoticeDescription } from "@/hooks/useSystemNoticeDescription"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { cn } from "@/lib/utils"
import type { ProblemReportFacts, ProblemReportSearchSubject, ProblemReportSubject, SystemNotice } from "@/types"

export function CauseBox({ value, copyLabel, scroll }: { value: string; copyLabel: string; scroll?: boolean }) {
  return (
    <div className="flex items-start gap-1 rounded-md border bg-muted/40 py-1 pl-2.5 pr-1">
      <code className={cn("min-w-0 flex-1 break-words whitespace-pre-wrap py-0.5 font-mono text-[11px] leading-relaxed text-muted-foreground", scroll && "max-h-36 overflow-y-auto")}>
        {value}
      </code>
      <CopyButton value={value} label={copyLabel} className="size-6" iconClassName="size-3" />
    </div>
  )
}

export function Disclose({ open, onClick, label, disabled, describedBy }: { open: boolean; onClick: () => void; label: string; disabled?: boolean; describedBy?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-describedby={describedBy}
      disabled={disabled}
      className="flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
    >
      {label}
      <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} />
    </button>
  )
}

export function BrowserErrorPart({ title, value, checked, onChange, disabled, expanded = false }: {
  title: string
  value: string
  checked: boolean
  onChange: (include: boolean) => void
  disabled: boolean
  expanded?: boolean
}) {
  const { t } = useTranslation("common")
  const [open, setOpen] = useState(expanded)
  const id = useId()
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-13">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={next => {
            onChange(next === true)
            if (next === true) setOpen(true)
          }}
          disabled={disabled}
        />
        <label id={id + "-label"} htmlFor={id} className="min-w-0 flex-1 font-medium">{title}</label>
        <Disclose open={open} onClick={() => setOpen(!open)} label={t("problemReports.view")} describedBy={id + "-label"} />
      </div>
      {open && <CauseBox value={value} copyLabel={title} scroll />}
    </div>
  )
}

export function SubjectBlock({ subject, kept, facts }: { subject: ProblemReportSubject; kept: boolean; facts: ProblemReportFacts | undefined }) {
  switch (subject.startedFrom) {
    case "menu":
      return null
    case "notice":
      return <NoticeSubject notice={subject.notice} cause={facts?.notices.find((notice) => notice.kind === subject.notice.kind)?.cause ?? subject.notice.cause} kept={kept} />
    case "search":
      return <SearchSubject search={subject.search} />
  }
}

function NoticeSubject({ notice, cause, kept }: { notice: SystemNotice; cause: string; kept: boolean }) {
  const { t } = useTranslation("common")
  const { formatClockTime } = useDateTimeFormatters()
  const description = useSystemNoticeDescription(notice.kind, notice.reason)
  const openedAt = new Date(notice.openedAt)

  return (
    <div className={cn("relative", !kept && "text-muted-foreground")}>
      <SystemNoticeDot severity={notice.severity} className="absolute -left-6 top-1.5" />
      <p className={cn("text-13 font-medium leading-snug", !kept && "line-through")}>{description.title}</p>
      <p className="text-xs text-muted-foreground">{t("systemNotice.since", { time: formatClockTime(openedAt), age: formatRelativeTime(openedAt) })}</p>
      {kept && (
        <div className="mt-2">
          <CauseBox value={cause} copyLabel={t("systemNotice.causeLabel")} />
        </div>
      )}
    </div>
  )
}

function SearchSubject({ search }: { search: ProblemReportSearchSubject }) {
  const { t } = useTranslation("common")
  const { trace, torrentName, gazelleLookups } = search.report

  return (
    <div className="relative">
      <ListTree className="absolute -left-6 top-0.5 h-3.5 w-3.5 text-muted-foreground" />
      <p className="break-words text-13 font-medium leading-snug">{t("problemReports.subject.search", { name: torrentName })}</p>
      <p className="text-xs text-muted-foreground">
        {trace
          ? t("problemReports.subject.searchSummary", { results: trace.totalResults, matches: trace.finalMatches })
          : t("problemReports.subject.lookupSummary", { lookups: gazelleLookups.length })}
      </p>
    </div>
  )
}

export interface SubjectPartProps {
  subject: ProblemReportSubject
  kept: boolean
  onKeptChange: (kept: boolean) => void
  disabled: boolean
}

function usePartText(subject: ProblemReportSubject) {
  const { t } = useTranslation("common")
  return subject.startedFrom === "search"
    ? { id: "problem-report-breakdown", title: t("problemReports.breakdown.title"), note: t("problemReports.breakdown.note") }
    : { id: "problem-report-notice", title: t("problemReports.subject.notice"), note: t("problemReports.subject.noticeNote") }
}

function KeepSwitch({ subject, kept, onKeptChange, disabled, className }: SubjectPartProps & { className?: string }) {
  const { id, title } = usePartText(subject)
  return (
    <>
      <Checkbox id={id} checked={kept} onCheckedChange={(value) => onKeptChange(value === true)} disabled={disabled} />
      <label htmlFor={id} className={cn("min-w-0 flex-1", className, !kept && "text-muted-foreground line-through")}>{title}</label>
    </>
  )
}

export function SubjectPart(props: SubjectPartProps) {
  const { t } = useTranslation("common")
  const { note } = usePartText(props.subject)
  if (props.subject.startedFrom === "menu") return null

  return (
    <div className="space-y-2 border-b px-4 py-3">
      <div className="flex items-center gap-2 text-13">
        <KeepSwitch {...props} className="font-medium" />
      </div>
      {props.subject.startedFrom === "search" && props.kept && (
        <CauseBox value={props.subject.search.breakdown} copyLabel={t("problemReports.breakdown.title")} scroll />
      )}
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  )
}

export function SubjectToggle(props: SubjectPartProps) {
  const { t } = useTranslation("common")
  const [open, setOpen] = useState(false)
  if (props.subject.startedFrom === "menu") return null
  const breakdown = props.subject.startedFrom === "search" ? props.subject.search.breakdown : undefined

  return (
    <>
      <div className="flex items-center gap-2">
        <KeepSwitch {...props} />
        {breakdown !== undefined && <Disclose open={open && props.kept} onClick={() => setOpen(!open)} label={t("problemReports.view")} disabled={!props.kept} />}
      </div>
      {breakdown !== undefined && open && props.kept && <CauseBox value={breakdown} copyLabel={t("problemReports.breakdown.title")} scroll />}
    </>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronDown } from "lucide-react"
import { memo, useId, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import type { ReportOption, ReportSelection } from "@/components/problem-reports/selection"
import { reportNotices, searchFactRows, searchSummary, type FactRow } from "@/components/problem-reports/subject"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { withV } from "@/lib/build-info"
import { formatDate, isSameDay } from "@/lib/dateTimeUtils"
import type { FailedRequest } from "@/lib/failed-requests"
import { cn } from "@/lib/utils"
import type {
  BrowserErrorEntry,
  ProblemReportBrowserFacts,
  ProblemReportFacts,
  ProblemReportSubject
} from "@/types"

interface DetailsProps {
  facts: ProblemReportFacts
  subject: ProblemReportSubject
  browser: ProblemReportBrowserFacts
  failed: readonly FailedRequest[]
  recent?: BrowserErrorEntry[]
  selection: ReportSelection
  sending: boolean
  preview: boolean
}

interface Detail {
  key: ReportOption
  title: string
  summary: string
  content: ReactNode
}

function logTime(line: string | undefined): string | undefined {
  if (!line?.startsWith("{")) return
  try {
    const time = JSON.parse(line).time
    if (typeof time === "string") return time
  } catch {
    return
  }
}

function systemSummary(facts: ProblemReportFacts, browser: ProblemReportBrowserFacts) {
  const { os, version } = facts.qui
  const agent = browser.userAgent
  const platform = os === "darwin" ? "macOS" : os[0]?.toUpperCase() + os.slice(1)
  const name = /Edg(?:A|iOS)?\//.test(agent) ? "Edge"
    : /Firefox\/|FxiOS\//.test(agent) ? "Firefox"
      : /Chrome\/|CriOS\//.test(agent) ? "Chrome"
        : agent.includes("Safari/") ? "Safari" : undefined
  return [`qui ${withV(version)}`, platform, name].filter(Boolean).join(" · ")
}

export const ReportDetails = memo(function ReportDetails({ facts, subject, browser, failed, recent, selection, sending, preview }: DetailsProps) {
  const { t } = useTranslation("common")
  const { formatClockTime, formatISOTimestamp, preferences } = useDateTimeFormatters()
  const coverage = (count: string, start?: string, end?: string) => {
    if (!start || !end) return count
    const from = new Date(start)
    const to = new Date(end)
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) return count
    if (!isSameDay(from, to, preferences.timezone)) {
      const absolute = preferences.dateFormat === "relative" ? { ...preferences, dateFormat: "iso" as const } : preferences
      return `${count} · ${formatDate(from, absolute)} – ${formatDate(to, absolute)}`
    }
    const first = formatClockTime(from)
    const last = formatClockTime(to)
    return `${count} · ${first === last ? first : first + " – " + last}`
  }

  const parts: Detail[] = []
  if (subject.startedFrom === "search") {
    const { indexerNames } = subject.search.report
    parts.push({
      key: "search",
      title: t("problemReports.breakdown.title"),
      summary: searchSummary(subject.search.report, t),
      content: (
        <>
          <p>{t("problemReports.breakdown.note")}</p>
          <DetailText value={subject.search.breakdown} label={t("problemReports.breakdown.title")} />
          {indexerNames.length > 0 && <p>{indexerNames.join(", ")}</p>}
          <FactList rows={searchFactRows(facts, t)} label={t("problemReports.facts.searchScope")} />
        </>
      ),
    })
  }
  if (subject.startedFrom === "menu" && subject.error) {
    parts.push({
      key: "error",
      title: t("problemReports.browserError"),
      summary: t("problemReports.lines", { count: subject.error.split("\n").length }),
      content: <DetailText value={subject.error} label={t("problemReports.browserError")} />,
    })
  }
  for (const notice of reportNotices(subject, facts)) {
    const primary = subject.startedFrom === "notice" && notice.kind === subject.notice.kind
    const title = t([`systemNotice.kinds.${notice.kind}.title`, "systemNotice.unknown.title"])
    parts.push({
      key: `notice:${notice.kind}`,
      title: primary ? t("problemReports.subject.notice") : title,
      summary: primary ? title : formatISOTimestamp(notice.openedAt),
      content: (
        <>
          {primary && <p>{formatISOTimestamp(notice.openedAt)}</p>}
          <DetailText value={notice.cause} label={t("systemNotice.causeLabel")} />
        </>
      ),
    })
  }
  if (failed.length) {
    parts.push({
      key: "failed",
      title: t("problemReports.facts.failedRequests"),
      summary: coverage(t("problemReports.facts.failedCount", { count: failed.length }), failed[0].time, failed.at(-1)?.time),
      content: <DetailText label={t("problemReports.facts.failedRequests")} value={failed.map(request => [
        `${request.method} ${request.path}`,
        request.status ?? t("problemReports.facts.noAnswer"),
        request.error,
        formatISOTimestamp(request.time),
      ].join(" · ")).join("\n\n")} />,
    })
  }
  if (recent?.length) {
    parts.push({
      key: "recent",
      title: t("problemReports.recentErrors"),
      summary: coverage(t("problemReports.entries", { count: recent.length }), recent.at(-1)?.time, recent[0].time),
      content: <DetailText label={t("problemReports.recentErrors")} value={recent.map(entry => `${entry.time} ${entry.source}  ${entry.message}`).join("\n\n")} />,
    })
  }
  const lines = facts.logs[selection.reviewScope]
  if (selection.hasLogs) {
    parts.push({
      key: "logs",
      title: t("problemReports.logs.title"),
      summary: coverage(t("problemReports.lines", { count: lines.length }), logTime(lines[0]), logTime(lines.at(-1))),
      content: <LogDetails facts={facts} scope={selection.reviewScope} search={subject.startedFrom === "search"} />,
    })
  }

  const system = t("problemReports.systemBrowser")
  const selected = parts.filter(part => selection.kept(part.key))
  const overlap = selection.kept("logs") && lines.length > 0 && selected.length < parts.length && (
    <p className="pt-2 text-xs text-muted-foreground">{t("problemReports.overlap")}</p>
  )
  if (preview) {
    return (
      <>
        {overlap}
        <section>
          <h3 className="mb-1 font-semibold">{system}</h3>
          <SystemFacts facts={facts} browser={browser} />
        </section>
        {selected.map(part => (
          <section key={part.key}>
            <h3 className="font-semibold">{part.title}</h3>
            <div className="mt-1 space-y-2 text-xs text-muted-foreground">
              <p>{part.summary}</p>
              {part.content}
            </div>
          </section>
        ))}
      </>
    )
  }

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 pb-1">
        <h3 className="font-semibold">{t("problemReports.whatGetsSent")}</h3>
        {parts.length > 0 && (
          <span aria-live="polite" className="text-xs text-muted-foreground">{t("problemReports.selected", { selected: selected.length, total: parts.length })}</span>
        )}
      </div>
      <div className="divide-y divide-border/60">
        <DetailRow title={system} summary={systemSummary(facts, browser)}>
          <SystemFacts facts={facts} browser={browser} />
        </DetailRow>
        {parts.map(part => (
          <DetailRow
            key={part.key}
            title={part.title}
            summary={part.summary}
            checked={selection.kept(part.key)}
            onChange={checked => selection.setKept(part.key, checked)}
            disabled={sending}
            controls={part.key === "logs" && <LogScope selection={selection} sending={sending} />}
          >
            {part.content}
          </DetailRow>
        ))}
      </div>
      {overlap}
    </>
  )
})

function DetailRow({ title, summary, children, controls, checked, onChange, disabled }: {
  title: string
  summary: string
  children: ReactNode
  controls?: ReactNode
  checked?: boolean
  onChange?: (checked: boolean) => void
  disabled?: boolean
}) {
  const { t } = useTranslation("common")
  const [open, setOpen] = useState(false)
  const id = useId()
  const labelId = id + "-title"
  return (
    <div className="space-y-2 py-3 last:pb-0 max-sm:py-3.5">
      <div className="flex items-start gap-2">
        {onChange && (
          <Checkbox
            className="mt-0.5"
            id={id}
            checked={checked}
            disabled={disabled}
            onCheckedChange={value => onChange(value === true)}
          />
        )}
        <div className="min-w-0 flex-1">
          {onChange
            ? <label className="block cursor-pointer" id={labelId} htmlFor={id}>{title}</label>
            : <span className="block font-semibold" id={labelId}>{title}</span>}
          <p className="mt-0.5 text-xs text-muted-foreground">{summary}</p>
          {controls}
        </div>
        <button
          type="button"
          className="-mt-1.5 -mr-1.5 grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:-mt-2.5 max-sm:size-10"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={open ? id + "-content" : undefined}
          aria-label={onChange ? t("problemReports.view") : t("problemReports.details")}
          aria-describedby={labelId}
        >
          <ChevronDown className={cn("size-3.5", open && "rotate-180")} />
        </button>
      </div>
      {open && <div id={id + "-content"} className="space-y-2 text-xs text-muted-foreground">{children}</div>}
    </div>
  )
}

function LogScope({ selection, sending }: { selection: ReportSelection; sending: boolean }) {
  const { t } = useTranslation("common")
  return (
    <Select value={selection.scope} onValueChange={selection.setScope} disabled={sending}>
      <SelectTrigger size="sm" aria-label={t("problemReports.logs.scopeLabel")} className="mt-2 h-7 max-w-full gap-1 bg-muted px-2 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start">
        <SelectItem value="warnings" className="text-xs">{t("problemReports.logs.scopes.warnings")}</SelectItem>
        <SelectItem value="all" className="text-xs">{t("problemReports.logs.scopes.all")}</SelectItem>
        <SelectItem value="none" className="text-xs">{t("problemReports.logs.scopes.none")}</SelectItem>
      </SelectContent>
    </Select>
  )
}

const LogDetails = memo(function LogDetails({ facts, scope, search }: { facts: ProblemReportFacts; scope: "warnings" | "all"; search: boolean }) {
  const { t } = useTranslation("common")
  const lines = facts.logs[scope]
  const level = facts.qui.logLevel
  return (
    <>
      <p>{scope === "warnings" ? t("problemReports.logs.notes.warnings", { count: lines.length }) : t("problemReports.logs.notes.all", { count: lines.length, level })}</p>
      {!["debug", "trace"].includes(level.trim().toLowerCase()) && (
        <p>{t(search ? "problemReports.logs.debugMissingSearch" : "problemReports.logs.debugMissing", { level })}</p>
      )}
      {lines.length > 0
        ? <DetailText value={lines.join("\n")} label={t("problemReports.logs.title")} />
        : <p>{t("problemReports.logs.empty")}</p>}
    </>
  )
})

function DetailText({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-start gap-1 rounded-md border bg-muted/40 py-1 pl-2.5 pr-1">
      <code className="max-h-52 min-w-0 flex-1 overflow-y-auto py-0.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
        {value}
      </code>
      <CopyButton value={value} label={label} className="size-6" iconClassName="size-3" />
    </div>
  )
}

function FactList({ rows, label }: { rows: FactRow[]; label: string }) {
  const text = rows.flatMap(row => [
    `${row.label}: ${row.value}${row.secondary ? `, ${row.secondary}` : ""}`,
    ...(row.lines ?? []).map(line => `  ${line}`),
  ]).join("\n")
  return (
    <dl className="divide-y divide-border/60 text-xs [overflow-wrap:anywhere]">
      {rows.map((row, i) => (
        <div key={row.label} className="flex items-baseline gap-2 py-1.5">
          <dt className="w-1/3 shrink-0 text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 flex-1">
            {i === 0 && <CopyButton value={text} label={label} className="float-right -mt-1 ml-1 size-6" iconClassName="size-3" />}
            <p className={cn("text-foreground", row.mono && "font-mono")}>{row.value}</p>
            {row.secondary && <p className="text-muted-foreground">{row.secondary}</p>}
            {row.lines?.map((line, index) => <p key={index} className="font-mono text-xs text-muted-foreground">{line}</p>)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

const SystemFacts = memo(function SystemFacts({ facts, browser }: { facts: ProblemReportFacts; browser: ProblemReportBrowserFacts }) {
  const { t } = useTranslation("common")
  const { formatISOTimestamp } = useDateTimeFormatters()
  const { qui } = facts
  const rows: FactRow[] = [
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
      value: qui.experimentalFeatures.length > 0 ? qui.experimentalFeatures.join(", ") : t("problemReports.facts.none"),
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
    { label: t("problemReports.facts.page"), value: browser.route, mono: true },
    {
      label: t("problemReports.facts.browser"),
      value: browser.userAgent,
      secondary: t("problemReports.facts.screen", { width: browser.viewportWidth, height: browser.viewportHeight, ratio: browser.devicePixelRatio }),
      mono: true,
    },
  ]
  return <FactList rows={rows} label={t("problemReports.systemBrowser")} />
})

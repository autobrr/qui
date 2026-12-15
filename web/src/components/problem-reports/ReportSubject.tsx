/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CircleX, ListTree } from "lucide-react"
import { useTranslation } from "react-i18next"

import { searchSummary } from "@/components/problem-reports/subject"
import { SystemNoticeDot } from "@/components/ui/SystemNotice"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useSystemNoticeDescription } from "@/hooks/useSystemNoticeDescription"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import type { ProblemReportSubject, SystemNotice } from "@/types"

export function SubjectBlock({ subject, incognito }: { subject: ProblemReportSubject; incognito: boolean }) {
  const { t } = useTranslation("common")
  switch (subject.startedFrom) {
    case "menu":
      return subject.error ? (
        <div className="flex items-start gap-2 text-13 font-semibold">
          <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{incognito ? t("problemReports.browserError") : subject.error.split("\n", 1)[0]}</span>
        </div>
      ) : null
    case "notice":
      return <NoticeSubject notice={subject.notice} />
    case "search": {
      const { torrentName } = subject.search.report
      return (
        <div className="flex items-start gap-2">
          <ListTree className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-13 font-semibold leading-snug [overflow-wrap:anywhere]">{incognito ? t("problemReports.breakdown.title") : t("problemReports.subject.search", { name: torrentName })}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{searchSummary(subject.search.report, t)}</p>
          </div>
        </div>
      )
    }
  }
}

function NoticeSubject({ notice }: { notice: SystemNotice }) {
  const { t } = useTranslation("common")
  const { formatClockTime } = useDateTimeFormatters()
  const description = useSystemNoticeDescription(notice.kind, notice.reason)
  const openedAt = new Date(notice.openedAt)

  return (
    <div className="flex items-start gap-2">
      <SystemNoticeDot severity={notice.severity} className="mt-1.5 shrink-0" />
      <div>
        <p className="text-13 font-semibold leading-snug">{description.title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("systemNotice.since", { time: formatClockTime(openedAt), age: formatRelativeTime(openedAt) })}</p>
      </div>
    </div>
  )
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useSystemNoticeDescription } from "@/hooks/useSystemNoticeDescription"
import { useSystemNotices } from "@/hooks/useSystemNotices"
import { useIncognito } from "@/lib/incognito"
import type { InstanceSelection } from "@/lib/run-state"
import { AlertTriangle } from "lucide-react"
import { useTranslation } from "react-i18next"

const NOTICE_KIND = "library_scan_schedule_blocked"

const SELECTION_PROBLEM_KEY: Record<InstanceSelection, string | undefined> = {
  none: "scan.schedule.runNowNoInstance",
  disabled: "scan.selectionDisabled",
  ready: undefined,
}

export function LibraryScheduleAlert({ savedSelection }: { savedSelection: InstanceSelection }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const notice = useSystemNotices().find(({ kind }) => kind === NOTICE_KIND)
  const problemKey = SELECTION_PROBLEM_KEY[savedSelection]
  const { title, fix } = useSystemNoticeDescription(NOTICE_KIND, notice?.reason)
  if (!problemKey && !notice) return null
  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{problemKey ? t(problemKey) : fix}</p>
        {!problemKey && notice?.cause && (
          <p className="[overflow-wrap:anywhere]">{t("common:systemNotice.causeLabel")}: {incognito.reason(notice.cause)}</p>
        )}
      </AlertDescription>
    </Alert>
  )
}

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

export function LibraryScheduleAlert({ savedSelection }: { savedSelection: InstanceSelection }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const notice = useSystemNotices().find(({ kind }) => kind === NOTICE_KIND)
  const { title, fix } = useSystemNoticeDescription(NOTICE_KIND, savedSelection === "disabled" ? "instances_disabled" : notice?.reason)
  if (savedSelection === "ready" && !notice) return null
  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{savedSelection === "none" ? t("scan.schedule.runNowNoInstance") : fix}</p>
        {savedSelection === "ready" && notice?.cause && (
          <p className="[overflow-wrap:anywhere]">{t("common:systemNotice.causeLabel")}: {incognito.reason(notice.cause)}</p>
        )}
      </AlertDescription>
    </Alert>
  )
}

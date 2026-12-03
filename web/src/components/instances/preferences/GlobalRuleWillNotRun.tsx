/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useDebounce } from "@/hooks/useDebounce"
import { api } from "@/lib/api"
import type { AutomationInput } from "@/types"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { AlertTriangle } from "lucide-react"
import { useTranslation } from "react-i18next"

export function GlobalRuleWillNotRun({ draft }: { draft: AutomationInput | null }) {
  const { t } = useTranslation("instances")
  const checkedDraft = useDebounce(draft ? JSON.stringify(draft) : "", 400)
  const check = useQuery({
    queryKey: ["automations", "global", "check", checkedDraft],
    queryFn: () => api.checkGlobalAutomation(JSON.parse(checkedDraft)),
    enabled: checkedDraft !== "",
    placeholderData: keepPreviousData,
  })
  const skips = checkedDraft === "" ? [] : check.data?.willNotRunOn ?? []

  return (
    <>
      {skips.length > 0 && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{t("preferences.workflowDialog.global.willNotRunTitle")}</AlertTitle>
          <AlertDescription>
            <ul aria-label={t("preferences.workflowDialog.global.willNotRunTitle")} className="space-y-0.5">
              {skips.map(skip => {
                const field = t([`queryBuilder.fields.${skip.field}`, "common:status.unknown"], { ns: "automations" })
                return (
                  <li key={`${skip.instanceId}:${skip.field}`}>
                    {t("preferences.workflowDialog.global.willNotRunLine", { instance: skip.instanceName, field, requires: skip.requires })}
                  </li>
                )
              })}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </>
  )
}

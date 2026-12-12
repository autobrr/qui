/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRuleSkipFieldLabel } from "@/components/query-builder/constants"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import type { AutomationInput } from "@/types"
import { AlertTriangle } from "lucide-react"
import type { ComponentProps } from "react"
import { useTranslation } from "react-i18next"
import { GlobalRunInstancePicker } from "./GlobalRuleDialogs"
import { useGlobalRuleSkips } from "./useGlobalRuleSkips"

type DraftPickerProps = Omit<ComponentProps<typeof GlobalRunInstancePicker>, "skips"> & { draft: AutomationInput | null }

export function GlobalDraftInstancePicker({ draft, ...picker }: DraftPickerProps) {
  return <GlobalRunInstancePicker {...picker} skips={useGlobalRuleSkips(draft)} />
}

export function GlobalRuleWillNotRun({ draft }: { draft: AutomationInput | null }) {
  const { t } = useTranslation("instances")
  const skips = useGlobalRuleSkips(draft)

  if (!skips.length) return null

  const title = t("preferences.workflowDialog.global.willNotRunTitle")
  const reasons = (
    <ul aria-label={title} className="space-y-0.5">
      {skips.map(skip => (
        <li key={`${skip.instanceId}:${skip.field}`}>
          {skip.excluded
            ? t("preferences.workflowsOverview.global.willNotRunReason", { instance: skip.instanceName, reason: t("preferences.workflowsOverview.global.runStatus.excluded") })
            : t("preferences.workflowDialog.global.willNotRunLine", { instance: skip.instanceName, field: getRuleSkipFieldLabel(skip.field, t), requires: skip.requires })}
        </li>
      ))}
    </ul>
  )

  if (skips.every(skip => skip.excluded)) {
    return <div className="text-sm text-muted-foreground lg:text-right">{reasons}</div>
  }

  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{reasons}</AlertDescription>
    </Alert>
  )
}

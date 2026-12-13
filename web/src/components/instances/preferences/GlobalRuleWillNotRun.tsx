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

type DraftPickerProps = Omit<ComponentProps<typeof GlobalRunInstancePicker>, "skips" | "children"> & {
  draft: AutomationInput | null
  showReasons?: boolean
  selectionEnabled?: boolean
}

export function GlobalDraftInstancePicker({ draft, showReasons, selectionEnabled, ...picker }: DraftPickerProps) {
  const { t } = useTranslation("instances")
  const checked = useGlobalRuleSkips(draft)
  const skips = selectionEnabled
    ? checked.filter(skip => !skip.excluded && picker.instances.some(instance => instance.id === skip.instanceId))
    : checked

  const onlyExclusions = skips.every(skip => skip.excluded)
  const title = t("preferences.workflowDialog.global.willNotRunTitle")
  const reasons = showReasons && skips.length > 0 && (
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

  return (
    <>
      <GlobalRunInstancePicker {...picker} skips={skips}>
        {onlyExclusions && reasons && <div className="min-w-0 text-xs text-muted-foreground wrap-anywhere">{reasons}</div>}
      </GlobalRunInstancePicker>
      {!onlyExclusions && reasons && (
        <Alert variant="warning" className="col-span-full">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>{reasons}</AlertDescription>
        </Alert>
      )}
    </>
  )
}

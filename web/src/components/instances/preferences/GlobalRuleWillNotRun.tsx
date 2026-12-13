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

type DraftPickerProps = Omit<ComponentProps<typeof GlobalRunInstancePicker>, "skips"> & {
  draft: AutomationInput | null
  showReasons?: boolean
}

export function GlobalDraftInstancePicker({ draft, showReasons, ...picker }: DraftPickerProps) {
  const { t } = useTranslation("instances")
  const checked = useGlobalRuleSkips(draft)
  const skips = checked.filter(skip => !skip.excluded && picker.instances.some(instance => instance.id === skip.instanceId))
  const title = t("preferences.workflowDialog.global.willNotRunTitle")

  return (
    <>
      <GlobalRunInstancePicker {...picker} skips={skips} />
      {showReasons && skips.length > 0 && (
        <Alert variant="warning" className="col-span-full">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>
            <ul aria-label={title} className="space-y-0.5">
              {skips.map(skip => (
                <li key={`${skip.instanceId}:${skip.field}`}>
                  {t("preferences.workflowDialog.global.willNotRunLine", { instance: skip.instanceName, field: getRuleSkipFieldLabel(skip.field, t), requires: skip.requires })}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </>
  )
}

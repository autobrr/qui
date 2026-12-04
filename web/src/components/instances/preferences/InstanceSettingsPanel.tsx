/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstanceConnectionForm } from "@/components/instances/InstanceConnectionForm"
import { Button } from "@/components/ui/button"
import { useInstances } from "@/hooks/useInstances"
import { formatErrorMessage } from "@/lib/format-error-message"
import type { Instance, InstanceFormData } from "@/types"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { PreferencesFormShell } from "./PreferencesFormShell"

interface InstanceSettingsPanelProps {
  instance: Instance
}

export function InstanceSettingsPanel({ instance }: InstanceSettingsPanelProps) {
  const { t } = useTranslation("instances")
  const { updateInstance, isUpdating } = useInstances()

  const save = (data: InstanceFormData) => {
    updateInstance({ id: instance.id, data }, {
      onSuccess: () => {
        toast.success(t("preferences.settingsPanel.toast.updatedTitle"), {
          description: t("preferences.settingsPanel.toast.updatedDescription"),
        })
      },
      onError: (error) => {
        toast.error(t("preferences.settingsPanel.toast.updateFailedTitle"), {
          description: error instanceof Error ? formatErrorMessage(error.message) : t("preferences.settingsPanel.toast.updateFailedDescription"),
        })
      },
    })
  }

  return (
    <InstanceConnectionForm instance={instance} onSave={save}>
      {({ fields, submit }) => (
        <PreferencesFormShell
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
          footer={(
            <Button type="submit" pending={isUpdating} className="min-w-32">
              {t("preferences.common.saveChanges")}
            </Button>
          )}
        >
          <div className="space-y-5">{fields}</div>
        </PreferencesFormShell>
      )}
    </InstanceConnectionForm>
  )
}

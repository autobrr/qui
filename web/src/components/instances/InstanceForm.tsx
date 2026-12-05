/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { InstanceConnectionForm } from "@/components/instances/InstanceConnectionForm"
import { MigrationHint } from "@/components/instances/MigrationHint"
import { Editor } from "@/components/kit/Editor"
import { useInstances } from "@/hooks/useInstances"
import { formatErrorMessage } from "@/lib/format-error-message"
import type { InstanceFormData } from "@/types"

interface InstanceFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}

export function InstanceForm({ open, onOpenChange, onSuccess }: InstanceFormProps) {
  const { t } = useTranslation("instances")
  const { createInstance, isCreating } = useInstances()
  const [saveError, setSaveError] = useState<string>()

  const save = (data: InstanceFormData) => {
    setSaveError(undefined)
    createInstance(data, {
      onSuccess: () => {
        toast.success(t("form.toast.instanceCreatedTitle"))
        onSuccess()
      },
      onError: (error) => setSaveError(error instanceof Error ? formatErrorMessage(error.message) : t("form.toast.createFailedDescription")),
    })
  }

  return (
    <InstanceConnectionForm onSave={save}>
      {({ fields, submit }) => (
        <Editor
          open={open}
          onOpenChange={onOpenChange}
          title={t("form.addTitle")}
          description={t("form.addDescription")}
          submitLabel={t("form.buttons.addInstance")}
          onSubmit={submit}
          pending={isCreating}
          error={saveError}
        >
          <MigrationHint />
          {fields}
        </Editor>
      )}
    </InstanceConnectionForm>
  )
}

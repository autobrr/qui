/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import { JsonEditor } from "@/components/ui/json-editor"
import { invalidateRules, updateScopedRule, type WorkflowScope } from "@/lib/workflow-scope"
import { parseImportJSON, toEditInput, toExportFormat, toExportJSON } from "@/lib/workflow-utils"
import type { AutomationRule } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Save } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface WorkflowJsonEditDialogProps {
  scope: WorkflowScope
  rule: AutomationRule
  onOpenChange: (open: boolean) => void
}

export function WorkflowJsonEditDialog({ scope, rule, onOpenChange }: WorkflowJsonEditDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const [json, setJson] = useState(() => toExportJSON(toExportFormat(rule)))
  const [error, setError] = useState<string | null>(null)

  const updateRule = useMutation({
    mutationFn: (payload: ReturnType<typeof toEditInput>) => updateScopedRule(scope, rule.id, payload),
    onSuccess: (updated) => {
      toast.success(t("preferences.workflowsOverview.toast.updatedWorkflow", { name: updated.name }))
      invalidateRules(queryClient, scope)
      onOpenChange(false)
    },
    onError: (error) => {
      setError(error instanceof Error ? error.message : t("preferences.workflowsOverview.editJsonDialog.saveFailed"))
    },
  })

  const handleSave = () => {
    const result = parseImportJSON(json)
    if (result.data === null) {
      setError(t(result.error))
      return
    }
    updateRule.mutate(toEditInput(rule, result.data))
  }

  return (
    <ResponsiveDialog
      kind="form"
      size="wide"
      bodyScroll="none"
      open
      onOpenChange={onOpenChange}
      dismissible={!updateRule.isPending}
      title={t("preferences.workflowsOverview.editJsonDialog.title", { name: rule.name })}
      description={t("preferences.workflowsOverview.editJsonDialog.description")}
      error={error && <span className="whitespace-pre-line">{error}</span>}
      footer={(
        <DialogActions>
          <Button type="button" variant="outline" disabled={updateRule.isPending} onClick={() => onOpenChange(false)}>
            {t("preferences.workflowsOverview.editJsonDialog.cancel")}
          </Button>
          <Button type="button" onClick={handleSave} disabled={!json.trim()} pending={updateRule.isPending}>
            {updateRule.isPending ? (
              t("preferences.workflowsOverview.editJsonDialog.saving")
            ) : (
              <>
                <Save />
                {t("preferences.workflowsOverview.editJsonDialog.save")}
              </>
            )}
          </Button>
        </DialogActions>
      )}
    >
      <JsonEditor
        size="fill"
        aria-label={t("preferences.workflowsOverview.editJsonDialog.title", { name: rule.name })}
        value={json}
        onChange={(value) => {
          setJson(value)
          setError(null)
        }}
      />
    </ResponsiveDialog>
  )
}

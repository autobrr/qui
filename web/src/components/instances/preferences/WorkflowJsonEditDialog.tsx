/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import { JsonEditor } from "@/components/ui/json-editor"
import { instanceReferences, mapWorkflowInstances } from "@/lib/workflow-instance-import"
import { invalidateRules, updateScopedRule, type WorkflowScope } from "@/lib/workflow-scope"
import { parseImportJSON, toEditInput, toExportFormat, toExportJSON } from "@/lib/workflow-utils"
import type { AutomationRule } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Save } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useInstanceMatches } from "./useInstanceMatches"
import { ConfirmInstanceMatches, WorkflowInstanceMatches } from "./WorkflowInstanceMatches"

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

  const result = useMemo(() => parseImportJSON(json), [json])
  const drafts = useMemo(() => scope.kind === "global" && result.data ? [result.data] : [], [scope.kind, result])
  const mapping = useInstanceMatches(drafts, undefined, rule)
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
    if (result.data === null) {
      setError(t(result.error))
      return
    }
    const mapped = mapWorkflowInstances(result.data, scope.kind === "global", mapping.matches)
    if (mapped.problem) {
      setError(t(`preferences.workflowsOverview.instanceImport.${mapped.problem}`))
      return
    }
    if (!mapping.matches && instanceReferences(rule).globalOnly) {
      setError(t("preferences.workflowsOverview.instanceImport.selectionOff"))
      return
    }
    const input = toEditInput(rule, mapped.data)
    if (mapping.required) input.enabled = false
    updateRule.mutate(input)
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
      description={mapping.required ? t("preferences.workflowsOverview.instanceImport.edit") : t("preferences.workflowsOverview.editJsonDialog.description")}
      error={error && <span className="whitespace-pre-line">{error}</span>}
      footer={(
        <DialogActions secondary={mapping.required && <ConfirmInstanceMatches mapping={mapping} disabled={updateRule.isPending} />}>
          <Button type="button" variant="outline" disabled={updateRule.isPending} onClick={() => onOpenChange(false)}>
            {t("preferences.workflowsOverview.editJsonDialog.cancel")}
          </Button>
          <Button type="button" onClick={handleSave} disabled={!json.trim() || mapping.blocked} pending={updateRule.isPending}>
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
      <div className="flex min-h-0 flex-auto flex-col gap-4 overflow-y-auto">
        <div className="flex min-h-[min(200px,30dvh)] flex-auto flex-col">
          <JsonEditor
            size="fill"
            aria-label={t("preferences.workflowsOverview.editJsonDialog.title", { name: rule.name })}
            value={json}
            onChange={(value) => {
              setJson(value)
              setError(null)
            }}
          />
        </div>
        <WorkflowInstanceMatches mapping={mapping} disabled={updateRule.isPending} editing />
      </div>
    </ResponsiveDialog>
  )
}

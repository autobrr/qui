/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { JsonEditor } from "@/components/ui/json-editor"
import { invalidateRules, updateScopedRule, type WorkflowScope } from "@/lib/workflow-scope"
import { parseImportJSON, toEditInput, toExportFormat, toExportJSON } from "@/lib/workflow-utils"
import type { AutomationRule } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2, Save } from "lucide-react"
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
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-4xl max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("preferences.workflowsOverview.editJsonDialog.title", { name: rule.name })}</DialogTitle>
          <DialogDescription>
            {t("preferences.workflowsOverview.editJsonDialog.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          <JsonEditor
            aria-label={t("preferences.workflowsOverview.editJsonDialog.title", { name: rule.name })}
            value={json}
            onChange={(value) => {
              setJson(value)
              setError(null)
            }}
          />
          {error && <p className="text-sm text-destructive whitespace-pre-line">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("preferences.workflowsOverview.editJsonDialog.cancel")}
          </Button>
          <Button onClick={handleSave} disabled={!json.trim() || updateRule.isPending}>
            {updateRule.isPending ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                {t("preferences.workflowsOverview.editJsonDialog.saving")}
              </>
            ) : (
              <>
                <Save className="h-4 w-4 mr-2" />
                {t("preferences.workflowsOverview.editJsonDialog.save")}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

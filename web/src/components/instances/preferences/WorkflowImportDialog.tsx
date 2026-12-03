/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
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
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api } from "@/lib/api"
import { invalidateWorkflows, loadWorkflowNames } from "@/lib/workflow-utils"
import { planWorkflowImport, sendWorkflowImport, type ImportLine, type ImportSource } from "@/lib/workflow-import"
import type { InstanceResponse } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { FileUp, Loader2, Upload } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { WorkflowImportResult } from "./WorkflowImportResult"

interface WorkflowImportDialogProps {
  instances: InstanceResponse[]
  onOpenChange: (open: boolean) => void
}

async function readSource(file: File): Promise<ImportSource> {
  try {
    return { label: file.name, text: await file.text() }
  } catch (error) {
    return { label: file.name, text: "", readError: error instanceof Error ? error.message : String(error) }
  }
}

export function WorkflowImportDialog({ instances, onOpenChange }: WorkflowImportDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const [files, setFiles] = useState<ImportSource[]>([])
  const [readingFiles, setReadingFiles] = useState(false)
  const [paste, setPaste] = useState("")
  const [target, setTarget] = useState(instances.length === 1 ? String(instances[0].id) : "")
  const pastedLabel = t("preferences.workflowsOverview.workflowImport.pasted")

  const runImport = useMutation({
    mutationFn: async (instanceId: number): Promise<ImportLine[]> => {
      const sources = paste.trim() ? [...files, { label: pastedLabel, text: paste }] : files
      const takenNames = await loadWorkflowNames(queryClient, instanceId)
      const steps = planWorkflowImport(sources, { instanceId, takenNames })
      try {
        return await sendWorkflowImport(steps, (id, payload) => api.createAutomation(id, payload))
      } finally {
        invalidateWorkflows(queryClient, instanceId)
      }
    },
  })

  const importedInto = instances.find(instance => instance.id === runImport.variables)?.name ?? ""
  const hasInput = files.length > 0 || paste.trim() !== ""

  const chooseFiles = async (list: FileList | null) => {
    if (!list) return
    setReadingFiles(true)
    try {
      setFiles(await Promise.all(Array.from(list).map(readSource)))
    } finally {
      setReadingFiles(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => !runImport.isPending && onOpenChange(open)}>
      <DialogContent className="md:max-w-4xl max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("preferences.workflowsOverview.workflowImport.title")}</DialogTitle>
          <DialogDescription>{t("preferences.workflowsOverview.workflowImport.description")}</DialogDescription>
        </DialogHeader>

        {runImport.data ? (
          <div key="result" className="min-h-0 flex-1 overflow-y-auto">
            <WorkflowImportResult lines={runImport.data} targetName={importedInto} />
          </div>
        ) : (
          <div key="inputs" className="flex min-h-0 flex-auto flex-col gap-4 overflow-y-auto">
            <div className="flex shrink-0 items-center gap-3">
              <Button variant="outline" size="sm" asChild>
                <label className="cursor-pointer">
                  <FileUp className="h-4 w-4 mr-2" />
                  {t("preferences.workflowsOverview.workflowImport.chooseFiles")}
                  <input
                    type="file"
                    disabled={readingFiles || runImport.isPending}
                    multiple
                    accept=".json,application/json"
                    className="sr-only"
                    aria-label={t("preferences.workflowsOverview.workflowImport.chooseFiles")}
                    onChange={event => void chooseFiles(event.target.files)}
                  />
                </label>
              </Button>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {files.length > 0 ? files.map(file => file.label).join(", ") : t("preferences.workflowsOverview.workflowImport.noFiles")}
              </span>
            </div>

            <div className="flex min-h-[calc(min(200px,30dvh)+1.375rem)] flex-auto flex-col gap-2">
              <Label>{t("preferences.workflowsOverview.workflowImport.pasteLabel")}</Label>
              <JsonEditor
                fill
                aria-label={t("preferences.workflowsOverview.workflowImport.pasteLabel")}
                placeholder={t("preferences.workflowsOverview.workflowImport.placeholder")}
                value={paste}
                onChange={setPaste}
              />
            </div>

            <div className="flex shrink-0 flex-col gap-2">
              <Label htmlFor="workflow-import-target">{t("preferences.workflowsOverview.workflowImport.targetLabel")}</Label>
              <Select value={target} onValueChange={setTarget} disabled={runImport.isPending}>
                <SelectTrigger id="workflow-import-target" className="w-full">
                  <SelectValue placeholder={t("preferences.workflowsOverview.workflowImport.targetPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {instances.map(instance => (
                    <SelectItem key={instance.id} value={String(instance.id)}>{instance.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {runImport.error && (
              <p className="shrink-0 text-sm text-destructive">{runImport.error.message}</p>
            )}
          </div>
        )}

        <DialogFooter>
          {runImport.data ? (
            <Button onClick={() => onOpenChange(false)}>{t("preferences.workflowsOverview.workflowImport.done")}</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={runImport.isPending}>
                {t("preferences.workflowsOverview.workflowImport.cancel")}
              </Button>
              <Button onClick={() => runImport.mutate(Number(target))} disabled={!target || !hasInput || readingFiles || runImport.isPending}>
                {runImport.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                {t(runImport.isPending ? "preferences.workflowsOverview.workflowImport.importing" : "preferences.workflowsOverview.workflowImport.import")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

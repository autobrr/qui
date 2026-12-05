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
import { formatCount } from "@/lib/utils"
import {
  defaultPartTarget,
  planWorkflowImport,
  readImportInputs,
  sendWorkflowImport,
  type ImportLine,
  type ImportSource,
  type ImportTarget,
  type ImportTargets,
  type PartTarget
} from "@/lib/workflow-import"
import type { RulePart } from "@/lib/workflow-rule-file"
import { createScopedRule, GLOBAL_SCOPE, instanceScope, invalidateRules, loadRuleNames, rulesQueryKey, type WorkflowScope } from "@/lib/workflow-scope"
import type { InstanceResponse } from "@/types"
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { FileUp, Upload } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { WorkflowImportResult } from "./WorkflowImportResult"

interface WorkflowImportDialogProps {
  instances: InstanceResponse[]
  onOpenChange: (open: boolean) => void
}

async function readSource(file: File, id: string): Promise<ImportSource> {
  try {
    return { id, label: file.name, text: await file.text() }
  } catch (error) {
    return { id, label: file.name, text: "", readError: error instanceof Error ? error.message : String(error) }
  }
}

type ChosenTargets = Omit<ImportTargets, "takenNames">

type ImportRequest = ChosenTargets & { sources: ImportSource[] }

function targetOf(value: string): ImportTarget {
  return value === "global" ? "global" : Number(value)
}

function partTargetOf(value: string): PartTarget {
  return value === "skip" ? "skip" : targetOf(value)
}

function scopeOf(target: ImportTarget): WorkflowScope {
  return target === "global" ? GLOBAL_SCOPE : instanceScope(target)
}

async function currentRuleNames(queryClient: QueryClient, target: ImportTarget): Promise<string[]> {
  const scope = scopeOf(target)
  await queryClient.invalidateQueries({ queryKey: rulesQueryKey(scope), exact: true, refetchType: "all" }, { throwOnError: true })
  return loadRuleNames(queryClient, scope)
}

function chosenTargets(chosen: ChosenTargets): ImportTarget[] {
  const targets = Object.values(chosen.parts).filter(target => target !== "skip")
  return [...new Set(chosen.plain === null ? targets : [chosen.plain, ...targets])]
}

export function WorkflowImportDialog({ instances, onOpenChange }: WorkflowImportDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const [files, setFiles] = useState<ImportSource[]>([])
  const filePicks = useRef(0)
  const [readingFiles, setReadingFiles] = useState(false)
  const [paste, setPaste] = useState("")
  const [target, setTarget] = useState(instances.length === 1 ? String(instances[0].id) : "")
  const [partPicks, setPartPicks] = useState<Record<string, string>>({})
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const pastedLabel = t("preferences.workflowsOverview.workflowImport.pasted")
  const sources = useMemo(
    () => (paste.trim() ? [...files, { id: "paste", label: pastedLabel, text: paste }] : files),
    [files, paste, pastedLabel]
  )
  const inputs = useMemo(() => readImportInputs(sources), [sources])
  const showPlainTarget = inputs.needsPlainTarget || !inputs.hasRuleFile
  const severalSources = new Set(inputs.parts.map(part => part.source)).size > 1
  const partPick = (key: string, part: RulePart) => partPicks[key] ?? String(defaultPartTarget(part, instances))
  const globalName = t("preferences.workflowsOverview.workflowImport.global")
  const targetName = (target: ImportTarget) => target === "global" ? globalName : instances.find(instance => instance.id === target)?.name ?? null
  const partName = (part: RulePart) => part.kind === "global" ? globalName : part.name

  const runImport = useMutation({
    mutationFn: async ({ sources, ...chosen }: ImportRequest): Promise<ImportLine[]> => {
      const targets = chosenTargets(chosen)
      const takenNames = new Map(await Promise.all(targets.map(async target => [target, await currentRuleNames(queryClient, target)] as const)))
      const steps = planWorkflowImport(sources, { ...chosen, takenNames })
      try {
        return await sendWorkflowImport(steps, (target, payload) => createScopedRule(scopeOf(target), payload), (done, total) => setProgress({ done, total }))
      } finally {
        for (const target of targets) invalidateRules(queryClient, scopeOf(target))
      }
    },
  })

  const usedTargets = runImport.variables ? chosenTargets(runImport.variables) : []
  const importedInto = usedTargets.length === 1 ? targetName(usedTargets[0]) : null
  const hasInput = files.length > 0 || paste.trim() !== ""

  const startImport = () => {
    runImport.mutate({
      sources,
      plain: showPlainTarget && target ? targetOf(target) : null,
      parts: Object.fromEntries(inputs.parts.map(part => [part.key, partTargetOf(partPick(part.key, part.part))])),
    })
  }

  const chooseFiles = async (list: FileList | null) => {
    if (!list) return
    setReadingFiles(true)
    try {
      filePicks.current += 1
      const pick = filePicks.current
      setFiles(await Promise.all(Array.from(list).map((file, index) => readSource(file, `file:${pick}:${index}`))))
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
            <WorkflowImportResult lines={runImport.data} importedInto={importedInto} targetName={targetName} />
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

            <div className={files.length > 0 ? "flex shrink-0 flex-col gap-2" : "flex min-h-[calc(min(200px,30dvh)+1.375rem)] flex-auto flex-col gap-2"}>
              <Label>{t("preferences.workflowsOverview.workflowImport.pasteLabel")}</Label>
              <JsonEditor
                size={files.length > 0 ? "short" : "fill"}
                aria-label={t("preferences.workflowsOverview.workflowImport.pasteLabel")}
                placeholder={t("preferences.workflowsOverview.workflowImport.placeholder")}
                value={paste}
                onChange={setPaste}
              />
            </div>

            {showPlainTarget && <div className="flex shrink-0 flex-col gap-2">
              <Label htmlFor="workflow-import-target">{t("preferences.workflowsOverview.workflowImport.targetLabel")}</Label>
              <Select value={target} onValueChange={setTarget} disabled={runImport.isPending}>
                <SelectTrigger id="workflow-import-target" className="w-full">
                  <SelectValue placeholder={t("preferences.workflowsOverview.workflowImport.targetPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">{globalName}</SelectItem>
                  {instances.map(instance => (
                    <SelectItem key={instance.id} value={String(instance.id)}>{instance.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>}

            {inputs.parts.length > 0 && (
              <div className="flex shrink-0 flex-col gap-2">
                <Label>{t("preferences.workflowsOverview.workflowImport.partsLabel")}</Label>
                <ul className="max-h-48 overflow-y-auto rounded-lg border divide-y">
                  {inputs.parts.map(part => (
                    <li key={part.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] items-center gap-3 px-3 py-2 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
                      <div className="min-w-0 text-sm">
                        <div className="break-words font-medium">{partName(part.part)}</div>
                        <div className="break-words text-xs text-muted-foreground">
                          {severalSources
                            ? t("preferences.workflowsOverview.workflowImport.partCountFrom", { count: part.count, source: part.source })
                            : t("preferences.workflowsOverview.workflowImport.partCount", { count: part.count })}
                        </div>
                      </div>
                      <Select
                        value={partPick(part.key, part.part)}
                        onValueChange={value => setPartPicks(picks => ({ ...picks, [part.key]: value }))}
                        disabled={runImport.isPending}
                      >
                        <SelectTrigger className="w-full" aria-label={t("preferences.workflowsOverview.workflowImport.partTarget", { name: partName(part.part) })}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="skip">{t("preferences.workflowsOverview.workflowImport.skip")}</SelectItem>
                          <SelectItem value="global">{globalName}</SelectItem>
                          {instances.map(instance => (
                            <SelectItem key={instance.id} value={String(instance.id)}>{instance.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </li>
                  ))}
                </ul>
              </div>
            )}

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
              <Button onClick={startImport} disabled={(inputs.needsPlainTarget && !target) || !hasInput || readingFiles} pending={runImport.isPending}>
                <Upload className="h-4 w-4 mr-2" />
                {runImport.isPending && progress.total > 0
                  ? t("preferences.workflowsOverview.workflowImport.importingCount", { done: formatCount(progress.done), total: formatCount(progress.total) })
                  : t(runImport.isPending ? "preferences.workflowsOverview.workflowImport.importing" : "preferences.workflowsOverview.workflowImport.import")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { LoadingNote } from "@/components/ui/loading-note"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { downloadBlob } from "@/lib/csv-export"
import type { ImportTarget } from "@/lib/workflow-import"
import { buildRuleFile, ruleFileName } from "@/lib/workflow-rule-file"
import { GLOBAL_RULES_QUERY_KEY } from "@/lib/workflow-scope"
import type { AutomationRule, InstanceResponse } from "@/types"
import { useQueries, useQuery } from "@tanstack/react-query"
import { Download } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

interface ExportRow {
  key: ImportTarget
  name: string
  rules: AutomationRule[] | undefined
  failed: boolean
  fetching: boolean
}

interface WorkflowExportDialogProps {
  instances: InstanceResponse[]
  onOpenChange: (open: boolean) => void
}

export function WorkflowExportDialog({ instances, onOpenChange }: WorkflowExportDialogProps) {
  const { t } = useTranslation("instances")
  const [unticked, setUnticked] = useState<ReadonlySet<ImportTarget>>(new Set())
  const globalQuery = useQuery({
    queryKey: GLOBAL_RULES_QUERY_KEY,
    queryFn: () => api.listGlobalAutomations(),
    staleTime: 30000,
  })
  const rulesQueries = useQueries({
    queries: instances.map(instance => ({
      queryKey: ["automations", instance.id],
      queryFn: () => api.listAutomations(instance.id),
      staleTime: 30000,
    })),
  })

  const globalRow: ExportRow = {
    key: "global",
    name: t("preferences.workflowsOverview.workflowExport.global"),
    rules: globalQuery.data,
    failed: globalQuery.isError,
    fetching: globalQuery.isFetching,
  }
  const instanceRows = instances.map((instance, index): ExportRow => ({
    key: instance.id,
    name: instance.name,
    rules: rulesQueries[index]?.data,
    failed: rulesQueries[index]?.isError ?? false,
    fetching: rulesQueries[index]?.isFetching ?? false,
  }))
  const rows = [globalRow, ...instanceRows]
  const isTicked = (row: ExportRow) => !unticked.has(row.key)
  const ticked = rows.filter(isTicked)
  const notReady = ticked.some(row => row.rules === undefined || row.fetching || row.failed)
  const total = ticked.reduce((sum, row) => sum + (row.rules?.length ?? 0), 0)

  const toggle = (key: ExportRow["key"], checked: boolean) => {
    setUnticked(current => {
      const next = new Set(current)
      if (checked) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const download = () => {
    const file = buildRuleFile(
      isTicked(globalRow) ? globalRow.rules ?? [] : null,
      instanceRows.filter(isTicked).map(row => ({ name: row.name, rules: row.rules ?? [] }))
    )
    downloadBlob(JSON.stringify(file, null, 2), ruleFileName(new Date()), "application/json")
    onOpenChange(false)
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("preferences.workflowsOverview.workflowExport.title")}</DialogTitle>
          <DialogDescription>{t("preferences.workflowsOverview.workflowExport.description")}</DialogDescription>
        </DialogHeader>

        <ul className="min-h-0 flex-1 overflow-y-auto rounded-lg border divide-y">
          {rows.map(row => (
            <li key={row.key}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                <Checkbox
                  checked={isTicked(row)}
                  onCheckedChange={checked => toggle(row.key, checked === true)}
                />
                <span className="min-w-0 flex-1 break-words text-sm">{row.name}</span>
                {row.failed ? (
                  <span className="shrink-0 text-xs text-destructive">{t("preferences.workflowsOverview.workflowExport.loadFailed")}</span>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {row.rules === undefined
                      ? <LoadingNote>{t("preferences.workflowsOverview.workflowExport.loading")}</LoadingNote>
                      : t("preferences.workflowsOverview.workflowExport.count", { count: row.rules.length })}
                  </span>
                )}
              </label>
            </li>
          ))}
        </ul>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("preferences.workflowsOverview.workflowExport.cancel")}
          </Button>
          {!notReady && total === 0 ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <Button disabled>
                    <Download className="h-4 w-4 mr-2" />
                    {t("preferences.workflowsOverview.workflowExport.downloadCount", { count: total })}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("preferences.workflowsOverview.workflowExport.nothingToDownload")}</TooltipContent>
            </Tooltip>
          ) : (
            <Button onClick={download} disabled={notReady}>
              <Download className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.workflowExport.downloadCount", { count: total })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

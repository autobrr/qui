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
import { api } from "@/lib/api"
import { downloadBlob } from "@/lib/csv-export"
import { buildRuleFile, ruleFileName } from "@/lib/workflow-rule-file"
import type { InstanceResponse } from "@/types"
import { useQueries } from "@tanstack/react-query"
import { Download } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

interface WorkflowExportDialogProps {
  instances: InstanceResponse[]
  onOpenChange: (open: boolean) => void
}

export function WorkflowExportDialog({ instances, onOpenChange }: WorkflowExportDialogProps) {
  const { t } = useTranslation("instances")
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set())
  const rulesQueries = useQueries({
    queries: instances.map(instance => ({
      queryKey: ["automations", instance.id],
      queryFn: () => api.listAutomations(instance.id),
      staleTime: 30000,
    })),
  })

  const rows = instances.map((instance, index) => ({
    instance,
    rules: rulesQueries[index]?.data,
    failed: rulesQueries[index]?.isError ?? false,
    fetching: rulesQueries[index]?.isFetching ?? false,
  }))
  const ticked = rows.filter(row => !unticked.has(row.instance.id))
  const notReady = ticked.some(row => row.rules === undefined || row.fetching || row.failed)
  const total = ticked.reduce((sum, row) => sum + (row.rules?.length ?? 0), 0)

  const toggle = (instanceId: number, checked: boolean) => {
    setUnticked(current => {
      const next = new Set(current)
      if (checked) next.delete(instanceId)
      else next.add(instanceId)
      return next
    })
  }

  const download = () => {
    const file = buildRuleFile(ticked.map(row => ({ name: row.instance.name, rules: row.rules ?? [] })))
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
            <li key={row.instance.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                <Checkbox
                  checked={!unticked.has(row.instance.id)}
                  onCheckedChange={checked => toggle(row.instance.id, checked === true)}
                />
                <span className="min-w-0 flex-1 break-words text-sm">{row.instance.name}</span>
                {row.failed ? (
                  <span className="shrink-0 text-xs text-destructive">{t("preferences.workflowsOverview.workflowExport.loadFailed")}</span>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {row.rules === undefined
                      ? t("preferences.workflowsOverview.workflowExport.loading")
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
          <Button onClick={download} disabled={notReady || total === 0}>
            <Download className="h-4 w-4 mr-2" />
            {t("preferences.workflowsOverview.workflowExport.download")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

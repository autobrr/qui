/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { GLOBAL_RULES_QUERY_KEY } from "@/lib/workflow-scope"
import { inCardOrder } from "@/lib/workflow-utils"
import type { GlobalAutomation, InstanceResponse } from "@/types"
import { useQuery } from "@tanstack/react-query"
import { Loader2, Plus } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { GlobalDryRunDialog, RunGlobalWorkflowNowDialog } from "./GlobalRuleDialogs"
import { SortableRuleList, SortableRulePreview } from "./WorkflowRuleRow"

interface GlobalWorkflowsItemProps {
  instances: InstanceResponse[]
  isToggling: boolean
  isReordering: boolean
  onReorder: (orderedIds: number[]) => void
  onToggle: (rule: GlobalAutomation, previewInstanceId: number | undefined) => void
  onDelete: (rule: GlobalAutomation) => void
  onDuplicate: (rule: GlobalAutomation) => void
  onEditJson: (rule: GlobalAutomation) => void
  onExport: (rule: GlobalAutomation) => void
  onAdd: (startInstanceId: number) => void
  onEdit: (rule: GlobalAutomation, startInstanceId: number) => void
}

function firstInstanceWhereItRuns(rule: GlobalAutomation, instances: InstanceResponse[]): number | undefined {
  const runs = instances.find(instance => !rule.willNotRunOn.some(skip => skip.instanceId === instance.id))
  return (runs ?? instances[0])?.id
}

export function GlobalWorkflowsItem({
  instances,
  isToggling,
  isReordering,
  onReorder,
  onToggle,
  onDelete,
  onDuplicate,
  onEditJson,
  onExport,
  onAdd,
  onEdit,
}: GlobalWorkflowsItemProps) {
  const { t } = useTranslation("instances")
  const [dryRunRule, setDryRunRule] = useState<{ rule: GlobalAutomation; instanceId: number } | null>(null)
  const [runNowRule, setRunNowRule] = useState<GlobalAutomation | null>(null)
  const rulesQuery = useQuery({
    queryKey: GLOBAL_RULES_QUERY_KEY,
    queryFn: () => api.listGlobalAutomations(),
    staleTime: 30000,
  })
  const rules = inCardOrder(rulesQuery.data ?? [])
  const enabledCount = rules.filter(rule => rule.enabled).length
  const firstInstanceId = instances[0]?.id
  const addButton = (
    <Button
      variant="outline"
      size="sm"
      disabled={firstInstanceId === undefined}
      onClick={() => {
        if (firstInstanceId !== undefined) onAdd(firstInstanceId)
      }}
    >
      <Plus className="h-4 w-4 mr-2" />
      {t("preferences.workflowsOverview.global.addRule")}
    </Button>
  )

  return (
    <AccordionItem value="global">
      <AccordionTrigger className="px-6 py-4 hover:no-underline group">
        <div className="flex items-center gap-3 min-w-0 w-full pr-4">
          <span className="font-medium truncate">{t("preferences.workflowsOverview.global.title")}</span>
          {rules.length > 0 && (
            <Badge variant={enabledCount > 0 ? "success" : "outline"}>
              {t("preferences.workflowsOverview.activeCount", { enabled: enabledCount, total: rules.length })}
            </Badge>
          )}
        </div>
      </AccordionTrigger>

      <AccordionContent className="px-6 pb-4">
        {rulesQuery.isError ? (
          <div className="h-[100px] flex flex-col items-center justify-center border border-destructive/30 rounded-lg bg-destructive/10 text-center p-4">
            <p className="text-sm text-destructive">{t("preferences.workflowsOverview.failedToLoadRules")}</p>
            <p className="text-xs text-destructive/70 mt-1">{t("preferences.workflowsOverview.checkConnection")}</p>
          </div>
        ) : rulesQuery.isLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm py-4">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("preferences.workflowsOverview.loadingRules")}
          </div>
        ) : rules.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
            <p className="text-sm text-muted-foreground">{t("preferences.workflowsOverview.global.empty")}</p>
            {addButton}
          </div>
        ) : (
          <div className="space-y-2">
            <SortableRuleList rules={rules} isReordering={isReordering} onReorder={onReorder}>
              {(rule, disableDrag) => {
                const previewInstanceId = firstInstanceWhereItRuns(rule, instances)
                return (
                  <SortableRulePreview
                    key={rule.id}
                    rule={rule}
                    willNotRunOn={rule.willNotRunOn}
                    onToggle={() => onToggle(rule, previewInstanceId)}
                    onEdit={previewInstanceId === undefined ? undefined : () => onEdit(rule, previewInstanceId)}
                    isToggling={isToggling || (!rule.enabled && previewInstanceId === undefined)}
                    onDelete={() => onDelete(rule)}
                    onRunDryRun={() => {
                      if (previewInstanceId !== undefined) setDryRunRule({ rule, instanceId: previewInstanceId })
                    }}
                    onRunNow={() => setRunNowRule(rule)}
                    onDuplicate={() => onDuplicate(rule)}
                    onEditJson={() => onEditJson(rule)}
                    onExport={() => onExport(rule)}
                    disableDrag={disableDrag}
                  />
                )
              }}
            </SortableRuleList>
            <div className="grid">{addButton}</div>
          </div>
        )}
      </AccordionContent>

      {dryRunRule && (
        <GlobalDryRunDialog
          rule={dryRunRule.rule}
          instances={instances}
          initialInstanceId={dryRunRule.instanceId}
          onClose={() => setDryRunRule(null)}
        />
      )}
      {runNowRule && <RunGlobalWorkflowNowDialog rule={runNowRule} onClose={() => setRunNowRule(null)} />}
    </AccordionItem>
  )
}

/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { missingReferences, ruleInstanceConditions } from "@/components/query-builder/instance-conditions"
import { ListPlaceholder } from "@/components/kit/Placeholder"
import { SectionError } from "@/components/kit/Section"
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { firstInstanceWhereItRuns, globalEditorInstanceIds, globalRulesQueryOptions } from "@/lib/workflow-scope"
import { inCardOrder } from "@/lib/workflow-utils"
import type { AutomationActivity, GlobalAutomation, InstanceResponse } from "@/types"
import { useQuery } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { useSelectionSummary } from "./useGlobalInstanceSelection"
import { GlobalDryRunDialog, RunGlobalWorkflowNowDialog } from "./GlobalRuleDialogs"
import { SortableRuleList, SortableRulePreview } from "./WorkflowRuleRow"

interface GlobalWorkflowsItemProps {
  selectionEnabled: boolean
  instances: InstanceResponse[]
  togglingIds: ReadonlySet<number>
  runningIds: ReadonlySet<number>
  onWarmEditor: (instanceId: number) => void
  onReorder: (orderedIds: number[]) => void
  onToggle: (rule: GlobalAutomation, previewInstanceId: number | undefined) => void
  onDelete: (rule: GlobalAutomation) => void
  onDuplicate: (rule: GlobalAutomation) => void
  onEditJson: (rule: GlobalAutomation) => void
  onExport: (rule: GlobalAutomation) => void
  onAdd: (startInstanceId: number) => void
  onEdit: (rule: GlobalAutomation, startInstanceId?: number) => void
  onShowResult: (instanceId: number, activity: AutomationActivity) => void
}

export function GlobalWorkflowsItem({
  selectionEnabled,
  instances,
  togglingIds,
  runningIds,
  onWarmEditor,
  onReorder,
  onToggle,
  onDelete,
  onDuplicate,
  onEditJson,
  onExport,
  onAdd,
  onEdit,
  onShowResult,
}: GlobalWorkflowsItemProps) {
  const { t } = useTranslation("instances")
  const summary = useSelectionSummary()
  const [dryRunRule, setDryRunRule] = useState<{ rule: GlobalAutomation; instanceId: number } | null>(null)
  const [runNowRule, setRunNowRule] = useState<GlobalAutomation | null>(null)
  const rulesQuery = useQuery(globalRulesQueryOptions())
  const rules = inCardOrder(rulesQuery.data ?? [])
  const enabledCount = rules.filter(rule => rule.enabled).length
  const firstInstanceId = instances[0]?.id
  const warmEditors = () => {
    for (const instanceId of globalEditorInstanceIds(rules, instances)) onWarmEditor(instanceId)
  }
  const addButton = (
    <Button
      variant="outline"
      size="sm"
      disabled={firstInstanceId === undefined}
      onPointerEnter={warmEditors}
      onFocus={warmEditors}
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
          <SectionError queries={[rulesQuery]} />
        ) : rulesQuery.isLoading ? (
          <ListPlaceholder rows={2} />
        ) : rules.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
            <p className="text-sm text-muted-foreground">{t("preferences.workflowsOverview.global.empty")}</p>
            {addButton}
          </div>
        ) : (
          <div className="space-y-2" onPointerEnter={warmEditors} onFocus={warmEditors}>
            <SortableRuleList rules={rules} onReorder={onReorder}>
              {(rule, disableDrag) => {
                const missing = selectionEnabled ? missingReferences(ruleInstanceConditions(rule)) : []
                const previewInstanceId = missing.length ? undefined : firstInstanceWhereItRuns(rule, instances)
                return (
                  <SortableRulePreview
                    key={rule.id}
                    rule={rule}
                    coverage={selectionEnabled ? summary(rule.instanceSelection) : undefined}
                    missing={missing.length ? t("preferences.workflowDialog.instanceCondition.missing", { names: missing.map(ref => ref.name ?? ref.key).join(", ") }) : undefined}
                    willNotRunOn={selectionEnabled ? rule.willNotRunOn.filter(skip => !skip.excluded && (!missing.length || skip.field !== "INSTANCE")) : rule.willNotRunOn}
                    onToggle={() => onToggle(rule, previewInstanceId)}
                    onEdit={!selectionEnabled && previewInstanceId === undefined ? undefined : () => onEdit(rule, previewInstanceId)}
                    isToggling={togglingIds.has(rule.id)}
                    isRunning={runningIds.has(rule.id)}
                    toggleDisabled={!rule.enabled && previewInstanceId === undefined}
                    onDelete={() => onDelete(rule)}
                    onRunDryRun={previewInstanceId === undefined ? undefined : () => setDryRunRule({ rule, instanceId: previewInstanceId })}
                    onRunNow={missing.length ? undefined : () => setRunNowRule(rule)}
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
          onShowResult={onShowResult}
        />
      )}
      {runNowRule && <RunGlobalWorkflowNowDialog rule={runNowRule} onClose={() => setRunNowRule(null)} onShowResult={onShowResult} />}
    </AccordionItem>
  )
}

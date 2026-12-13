/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { getRuleSkipReason } from "@/components/query-builder/constants"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { FieldHelp } from "@/components/ui/field-help"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useInstances } from "@/hooks/useInstances"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { runResultActivity } from "@/lib/workflow-activity"
import { GLOBAL_SCOPE, instanceScope, invalidateRules } from "@/lib/workflow-scope"
import { ACTION_LABEL_KEYS, getRuleActions, toDryRunInput, toRuleInput } from "@/lib/workflow-utils"
import type { AutomationActivity, AutomationRule, GlobalAutomation, GlobalRuleSkip, GlobalRunLine, InstanceResponse } from "@/types"
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useId, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { DeletePreviewCounts } from "./DeletePreviewCounts"
import { RUN_RULE_MUTATION_KEY } from "./useWorkflowRuleMutations"

interface GlobalRunInstancePickerProps {
  instances: InstanceResponse[]
  value: number
  onChange: (instanceId: number) => void
  skips?: readonly GlobalRuleSkip[]
  label?: string
  disabled?: boolean
  help?: ReactNode
  children?: ReactNode
}

export function GlobalRunInstancePicker({ instances, value, onChange, skips = [], label, disabled, help, children }: GlobalRunInstancePickerProps) {
  const { t } = useTranslation("instances")
  const id = useId()
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1", children && "lg:max-w-sm", help && "max-lg:col-span-full")}>
      <div className={children ? "flex w-full items-center gap-2" : "contents"}>
        <Label htmlFor={id}>{label ?? t("preferences.workflowsOverview.global.runOn")}</Label>
        {help && <FieldHelp>{help}</FieldHelp>}
      </div>
      <Select value={String(value)} onValueChange={next => onChange(Number(next))} disabled={disabled}>
        <SelectTrigger id={id} size="sm" className="min-w-40 max-w-full">
          <SelectValue>{disabled && !value ? "—" : undefined}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {instances.filter(instance => !skips.some(skip => skip.excluded && skip.instanceId === instance.id)).map(instance => (
            <SelectItem key={instance.id} value={String(instance.id)}>
              {instance.name}
              {skips.some(skip => skip.instanceId === instance.id) && (
                <span className="text-muted-foreground"> {t("preferences.workflowsOverview.global.wontRunHere")}</span>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {children}
    </div>
  )
}

interface GlobalDryRunDialogProps {
  rule: GlobalAutomation
  instances: InstanceResponse[]
  initialInstanceId: number
  onClose: () => void
  onShowResult: (instanceId: number, activity: AutomationActivity) => void
}

export function GlobalDryRunDialog({ rule, instances, initialInstanceId, onClose, onShowResult }: GlobalDryRunDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const [instanceId, setInstanceId] = useState(initialInstanceId)

  const dryRun = useMutation({
    mutationKey: RUN_RULE_MUTATION_KEY,
    mutationFn: ({ onInstance }: { onInstance: number; id: number }) => api.dryRunGlobalAutomation(onInstance, toDryRunInput(rule)),
    onMutate: () => toast.loading(t("preferences.workflowsOverview.toast.dryRunRunning", { name: rule.name })),
    onSuccess: (result, { onInstance }, toastId) => {
      if (result.activities?.some(activity => activity.action === "rule_skipped")) {
        toast.warning(t("preferences.runWorkflowNow.toast.skipped", { name: rule.name }), { id: toastId })
      } else {
        const activity = runResultActivity(result.activities)
        toast.success(t("preferences.workflowsOverview.toast.dryRunCompleted", { name: rule.name }), {
          id: toastId,
          action: activity && { label: t("preferences.workflowsOverview.toast.showResult"), onClick: () => onShowResult(onInstance, activity) },
        })
      }
      void queryClient.invalidateQueries({ queryKey: ["automation-activity", onInstance] })
    },
    onError: (error, _variables, toastId) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.dryRunFailed"), { id: toastId })
    },
  })

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      reversible
      closeAtOnce
      title={t("preferences.workflowsOverview.global.dryRunTitle", { name: rule.name })}
      description={t("preferences.workflowsOverview.global.dryRunDescription")}
      cancelLabel={t("preferences.runWorkflowNow.cancel")}
      confirmLabel={t("preferences.workflowsOverview.global.dryRunConfirm")}
      onConfirm={() => {
        dryRun.mutate({ onInstance: instanceId, id: rule.id })
      }}
    >
      <GlobalRunInstancePicker instances={instances} value={instanceId} onChange={setInstanceId} skips={rule.willNotRunOn} />
    </ConfirmDialog>
  )
}

type RunOutcome = GlobalRunLine["status"] | "skipped"

function outcomeOf(line: GlobalRunLine): RunOutcome {
  if (line.status !== "ran") return line.status
  return line.activities?.some(activity => activity.action === "rule_skipped") ? "skipped" : "ran"
}

function RunLine({ line, onShowResult }: { line: GlobalRunLine; onShowResult?: (instanceId: number, activity: AutomationActivity) => void }) {
  const { t } = useTranslation("instances")
  const s = "preferences.workflowsOverview.global"
  const outcome = outcomeOf(line)
  const skip = line.activities?.find(activity => activity.action === "rule_skipped")
  const actionFailed = line.activities?.some(activity => activity.outcome === "failed") ?? false
  const result = outcome === "ran" ? runResultActivity(line.activities) : undefined
  let badge = <Badge variant="success" size="sm">{t(`${s}.runStatus.ran`)}</Badge>
  let detail: string | undefined
  if (outcome === "excluded") {
    badge = <Badge variant="secondary" size="sm">{t(`${s}.runStatus.excluded`)}</Badge>
  } else if (outcome === "busy") {
    badge = <Badge variant="warning" size="sm">{t(`${s}.runStatus.busy`)}</Badge>
    detail = t("preferences.runWorkflowNow.toast.inProgress")
  } else if (outcome === "failed") {
    badge = <Badge variant="destructive" size="sm">{t(`${s}.runStatus.failed`)}</Badge>
    detail = actionFailed ? t(`${s}.runReason.actionFailed`) : t(`${s}.runReason.couldNotRun`)
  } else if (outcome === "skipped") {
    badge = <Badge variant="warning" size="sm">{t(`${s}.runStatus.skipped`)}</Badge>
    detail = getRuleSkipReason(skip?.details, t)
  }
  return (
    <li className="flex flex-col gap-1 px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 break-words text-sm font-medium">{line.instanceName}</span>
        <div className="flex shrink-0 items-center gap-2">
          {result && onShowResult && (
            <Button variant="outline" size="xs" onClick={() => onShowResult(line.instanceId, result)}>
              {t("preferences.workflowsOverview.toast.showResult")}
            </Button>
          )}
          {badge}
        </div>
      </div>
      {detail && (
        <div className="flex items-start gap-1">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground break-words">{detail}</p>
          {outcome === "failed" && !actionFailed && line.reason && (
            <CopyButton value={line.reason} label={t(`${s}.fullError`)} className="size-5 text-muted-foreground hover:text-foreground" iconClassName="h-3 w-3" />
          )}
        </div>
      )}
    </li>
  )
}

interface RunGlobalWorkflowNowDialogProps {
  rule: AutomationRule & { willNotRunOn?: GlobalRuleSkip[] }
  onClose: () => void
  onShowResult?: (instanceId: number, activity: AutomationActivity) => void
}

export function RunGlobalWorkflowNowDialog({ rule, onClose, onShowResult }: RunGlobalWorkflowNowDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const actions = getRuleActions(rule)
  const { instances } = useInstances()
  const activeInstances = (instances ?? []).filter(instance => instance.isActive)
  const excluded = new Set(rule.willNotRunOn?.filter(skip => skip.excluded).map(skip => skip.instanceId))
  const restricted = rule.instanceSelection && rule.instanceSelection.mode !== "all"
  const title = restricted ? t("preferences.runWorkflowNow.title", { name: rule.name }) : t("preferences.workflowsOverview.global.runNowTitle", { name: rule.name })
  const description = restricted ? t("preferences.runWorkflowNow.description") : t("preferences.workflowsOverview.global.runNowDescription")
  const destructive = !rule.dryRun && rule.conditions?.delete?.enabled === true
  const returnFocus = useReturnFocus()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const focusCancel = (event: Event) => {
    event.preventDefault()
    returnFocus.remember()
    cancelRef.current?.focus()
  }

  const runNow = useMutation({
    mutationFn: () => api.applyGlobalAutomationNow(rule.id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["automation-activity"] })
    },
  })
  const deletePreviews = useQueries({
    queries: activeInstances.map(instance => ({
      queryKey: ["automation-run-preview", "global", instance.id, rule.id, rule.instanceSelection],
      queryFn: () => api.previewGlobalAutomation(instance.id, { ...toRuleInput(rule), instanceSelection: rule.instanceSelection, enabled: true, previewLimit: 1 }),
      enabled: destructive && runNow.isIdle && !excluded.has(instance.id),
      staleTime: 0,
    })),
  })

  const hasBody = (runNow.isIdle && (actions.length > 0 || (destructive && activeInstances.length > 0)))
    || runNow.isPending
    || Boolean(runNow.data)

  return (
    <ResponsiveDialog
      kind="quick"
      role="alertdialog"
      size="default"
      bodyScroll="none"
      open
      onOpenChange={(open) => !open && onClose()}
      dismissible={!runNow.isPending}
      onOpenAutoFocus={focusCancel}
      onCloseAutoFocus={returnFocus.restore}
      title={runNow.isIdle
        ? title
        : t("preferences.workflowsOverview.global.runResultTitle", { name: rule.name })}
      description={runNow.data
        ? t("preferences.workflowsOverview.global.runSummary", { ran: runNow.data.instances.filter(line => outcomeOf(line) === "ran").length, total: runNow.data.instances.length })
        : rule.dryRun ? t("preferences.runWorkflowNow.dryRunDescription") : description}
      error={runNow.isError ? (runNow.error instanceof Error ? runNow.error.message : t("preferences.runWorkflowNow.toast.failed")) : undefined}
      footer={(
        <DialogActions>
          {runNow.isIdle ? (
            <>
              <Button ref={cancelRef} type="button" variant="outline" onClick={onClose}>
                {t("preferences.runWorkflowNow.cancel")}
              </Button>
              <Button type="button" variant={destructive ? "destructive" : "default"} onClick={() => runNow.mutate()}>
                {t("preferences.runWorkflowNow.confirm")}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" disabled={runNow.isPending} onClick={onClose}>
              {t("preferences.workflowsOverview.global.close")}
            </Button>
          )}
        </DialogActions>
      )}
    >
      {hasBody && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {runNow.isIdle && actions.length > 0 && (
            <div className="shrink-0 text-sm">
              <p className="font-medium">{t("preferences.runWorkflowNow.actions")}</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {actions.map(action => <li key={action}>{t(ACTION_LABEL_KEYS[action])}</li>)}
              </ul>
            </div>
          )}
          {runNow.isIdle && destructive && activeInstances.length > 0 && (
            <ul aria-live="polite" className="min-h-0 flex-1 overflow-y-auto rounded-lg border divide-y text-sm">
              {activeInstances.map((instance, index) => {
                if (excluded.has(instance.id)) {
                  return <RunLine key={instance.id} line={{ instanceId: instance.id, instanceName: instance.name, status: "excluded" }} />
                }
                const preview = deletePreviews[index]
                return (
                  <li key={instance.id} className="flex flex-col gap-1 px-3 py-2">
                    <span className="min-w-0 break-words font-medium">{instance.name}</span>
                    {preview.data ? (
                      preview.data.totalMatches > 0 || (preview.data.waitingCount ?? 0) > 0
                        ? <DeletePreviewCounts preview={preview.data} enabled name={rule.name} />
                        : <p className="text-muted-foreground">{t("preferences.runWorkflowNow.noDeletes")}</p>
                    ) : preview.isLoading ? (
                      <Skeleton className="h-4 w-64 max-w-full" />
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {runNow.isPending && (
            <>
              <p className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("preferences.runWorkflowNow.toast.running", { name: rule.name })}
              </p>
              <ul aria-busy="true" className="min-h-0 flex-1 overflow-y-auto rounded-lg border divide-y">
                {activeInstances.filter(instance => !excluded.has(instance.id)).map(instance => (
                  <li key={instance.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 break-words text-sm font-medium">{instance.name}</span>
                    <Skeleton className="h-5 w-12 rounded-full" />
                  </li>
                ))}
              </ul>
            </>
          )}
          {runNow.data && (
            <ul aria-label={t("preferences.workflowsOverview.global.runResult")} className="min-h-0 flex-1 overflow-y-auto rounded-lg border divide-y">
              {runNow.data.instances.map(line => <RunLine key={line.instanceId} line={line} onShowResult={onShowResult} />)}
            </ul>
          )}
        </div>
      )}
    </ResponsiveDialog>
  )
}

interface MoveToGlobalDialogProps {
  selectionEnabled?: boolean
  rule: AutomationRule
  instanceId: number
  instances: InstanceResponse[]
  onClose: () => void
}

export function MoveToGlobalDialog({ selectionEnabled, rule, instanceId, instances, onClose }: MoveToGlobalDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const s = "preferences.workflowsOverview.global.move"
  const instanceName = (id: number) => instances.find(instance => instance.id === id)?.name ?? ""
  const returnFocus = useReturnFocus()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const focusCancel = (event: Event) => {
    event.preventDefault()
    returnFocus.remember()
    cancelRef.current?.focus()
  }

  const move = useMutation({
    mutationFn: () => api.moveAutomationToGlobal(instanceId, rule.id),
    onSettled: () => {
      invalidateRules(queryClient, instanceScope(instanceId))
      invalidateRules(queryClient, GLOBAL_SCOPE)
    },
  })
  const moved = move.data

  return (
    <ResponsiveDialog
      kind="quick"
      role="alertdialog"
      size="sm"
      open
      onOpenChange={(open) => !open && onClose()}
      dismissible={!move.isPending}
      onOpenAutoFocus={focusCancel}
      onCloseAutoFocus={returnFocus.restore}
      title={moved ? t(`${s}.doneTitle`, { name: moved.rule.name }) : t(`${s}.title`, { name: rule.name })}
      description={moved ? t(`${s}.turnedOff`) : t(selectionEnabled ? `${s}.sourceOnly` : `${s}.description`, { instance: instanceName(instanceId) })}
      error={move.isError ? (move.error instanceof Error ? move.error.message : t(`${s}.failed`)) : undefined}
      footer={(
        <DialogActions>
          {moved ? (
            <Button type="button" variant="outline" onClick={onClose}>
              {t("preferences.workflowsOverview.global.close")}
            </Button>
          ) : (
            <>
              <Button ref={cancelRef} type="button" variant="outline" disabled={move.isPending} onClick={onClose}>
                {t("preferences.runWorkflowNow.cancel")}
              </Button>
              <Button type="button" onClick={() => move.mutate()} pending={move.isPending}>
                {t(`${s}.confirm`)}
              </Button>
            </>
          )}
        </DialogActions>
      )}
    >
      {moved && moved.sameNameRules.length > 0 && (
        <div className="space-y-2 text-sm">
          <p>{t(`${s}.sameName`)}</p>
          <ul aria-label={t(`${s}.sameName`)} className="list-disc pl-5 text-muted-foreground">
            {moved.sameNameRules.map(same => (
              <li key={same.id}>
                {t(`${s}.sameNameLine`, { name: same.name, instance: instanceName(same.instanceId) })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </ResponsiveDialog>
  )
}

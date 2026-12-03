/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRuleSkipReason } from "@/components/query-builder/constants"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { FieldHelp } from "@/components/ui/field-help"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api } from "@/lib/api"
import { GLOBAL_SCOPE, instanceScope, invalidateRules } from "@/lib/workflow-scope"
import { ACTION_LABEL_KEYS, getRuleActions, toDryRunInput } from "@/lib/workflow-utils"
import type { AutomationRule, GlobalRunLine, InstanceResponse } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useId, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface GlobalRunInstancePickerProps {
  instances: InstanceResponse[]
  value: number
  onChange: (instanceId: number) => void
  disabled?: boolean
  help?: ReactNode
}

export function GlobalRunInstancePicker({ instances, value, onChange, disabled, help }: GlobalRunInstancePickerProps) {
  const { t } = useTranslation("instances")
  const id = useId()
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Label htmlFor={id} className="shrink-0">{t("preferences.workflowsOverview.global.runOn")}</Label>
      {help && <FieldHelp>{help}</FieldHelp>}
      <Select value={String(value)} onValueChange={next => onChange(Number(next))} disabled={disabled}>
        <SelectTrigger id={id} size="sm" className="min-w-40 max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {instances.map(instance => (
            <SelectItem key={instance.id} value={String(instance.id)}>{instance.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

interface GlobalDryRunDialogProps {
  rule: AutomationRule
  instances: InstanceResponse[]
  initialInstanceId: number
  onClose: () => void
}

export function GlobalDryRunDialog({ rule, instances, initialInstanceId, onClose }: GlobalDryRunDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const [instanceId, setInstanceId] = useState(initialInstanceId)

  const dryRun = useMutation({
    mutationFn: (onInstance: number) => api.dryRunGlobalAutomation(onInstance, toDryRunInput(rule)),
    onSuccess: (result, onInstance) => {
      if (result.activities?.some(activity => activity.action === "rule_skipped")) {
        toast.warning(t("preferences.runWorkflowNow.toast.skipped", { name: rule.name }))
      } else {
        toast.success(t("preferences.workflowsOverview.toast.dryRunCompleted", { name: rule.name }))
      }
      void queryClient.invalidateQueries({ queryKey: ["automation-activity", onInstance] })
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("preferences.workflowsOverview.toast.dryRunFailed"))
    },
  })

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("preferences.workflowsOverview.global.dryRunTitle", { name: rule.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("preferences.workflowsOverview.global.dryRunDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <GlobalRunInstancePicker instances={instances} value={instanceId} onChange={setInstanceId} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t("preferences.runWorkflowNow.cancel")}</AlertDialogCancel>
          <Button
            onClick={() => {
              dryRun.mutate(instanceId)
              onClose()
            }}
          >
            {t("preferences.workflowsOverview.global.dryRunConfirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type RunOutcome = GlobalRunLine["status"] | "skipped"

function outcomeOf(line: GlobalRunLine): RunOutcome {
  if (line.status !== "ran") return line.status
  return line.activities?.some(activity => activity.action === "rule_skipped") ? "skipped" : "ran"
}

function RunLine({ line }: { line: GlobalRunLine }) {
  const { t } = useTranslation("instances")
  const s = "preferences.workflowsOverview.global"
  const outcome = outcomeOf(line)
  const skip = line.activities?.find(activity => activity.action === "rule_skipped")
  const actionFailed = line.activities?.some(activity => activity.outcome === "failed") ?? false
  let badge = <Badge variant="success" size="sm">{t(`${s}.runStatus.ran`)}</Badge>
  let detail: string | undefined
  if (outcome === "busy") {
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
        {badge}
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
  rule: AutomationRule
  onClose: () => void
}

export function RunGlobalWorkflowNowDialog({ rule, onClose }: RunGlobalWorkflowNowDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const actions = getRuleActions(rule)

  const runNow = useMutation({
    mutationFn: () => api.applyGlobalAutomationNow(rule.id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["automation-activity"] })
    },
  })

  return (
    <AlertDialog open onOpenChange={(open) => !open && !runNow.isPending && onClose()}>
      <AlertDialogContent className="max-h-[85dvh] flex flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {runNow.isIdle
              ? t("preferences.workflowsOverview.global.runNowTitle", { name: rule.name })
              : t("preferences.workflowsOverview.global.runResultTitle", { name: rule.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {runNow.data
              ? t("preferences.workflowsOverview.global.runSummary", { ran: runNow.data.instances.filter(line => outcomeOf(line) === "ran").length, total: runNow.data.instances.length })
              : rule.dryRun ? t("preferences.runWorkflowNow.dryRunDescription") : t("preferences.workflowsOverview.global.runNowDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {runNow.isIdle && actions.length > 0 && (
          <div className="text-sm">
            <p className="font-medium">{t("preferences.runWorkflowNow.actions")}</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {actions.map(action => <li key={action}>{t(ACTION_LABEL_KEYS[action])}</li>)}
            </ul>
          </div>
        )}
        {runNow.isPending && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("preferences.runWorkflowNow.toast.running", { name: rule.name })}
          </p>
        )}
        {runNow.isError && (
          <p className="text-sm text-destructive">{runNow.error instanceof Error ? runNow.error.message : t("preferences.runWorkflowNow.toast.failed")}</p>
        )}
        {runNow.data && (
          <ul aria-label={t("preferences.workflowsOverview.global.runResult")} className="min-h-0 flex-1 overflow-y-auto rounded-lg border divide-y">
            {runNow.data.instances.map(line => <RunLine key={line.instanceId} line={line} />)}
          </ul>
        )}
        <AlertDialogFooter>
          {runNow.isIdle ? (
            <>
              <AlertDialogCancel>{t("preferences.runWorkflowNow.cancel")}</AlertDialogCancel>
              <Button onClick={() => runNow.mutate()}>{t("preferences.runWorkflowNow.confirm")}</Button>
            </>
          ) : (
            <AlertDialogCancel disabled={runNow.isPending}>{t("preferences.workflowsOverview.global.close")}</AlertDialogCancel>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

interface MoveToGlobalDialogProps {
  rule: AutomationRule
  instanceId: number
  instances: InstanceResponse[]
  onClose: () => void
}

export function MoveToGlobalDialog({ rule, instanceId, instances, onClose }: MoveToGlobalDialogProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const s = "preferences.workflowsOverview.global.move"
  const instanceName = (id: number) => instances.find(instance => instance.id === id)?.name ?? ""

  const move = useMutation({
    mutationFn: () => api.moveAutomationToGlobal(instanceId, rule.id),
    onSettled: () => {
      invalidateRules(queryClient, instanceScope(instanceId))
      invalidateRules(queryClient, GLOBAL_SCOPE)
    },
  })
  const moved = move.data

  return (
    <AlertDialog open onOpenChange={(open) => !open && !move.isPending && onClose()}>
      <AlertDialogContent className="max-h-[85dvh] flex flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {moved ? t(`${s}.doneTitle`, { name: moved.rule.name }) : t(`${s}.title`, { name: rule.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {moved ? t(`${s}.turnedOff`) : t(`${s}.description`, { instance: instanceName(instanceId) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {move.isError && (
          <p className="text-sm text-destructive">{move.error instanceof Error ? move.error.message : t(`${s}.failed`)}</p>
        )}
        {moved && moved.sameNameRules.length > 0 && (
          <div className="min-h-0 flex-1 space-y-2 text-sm">
            <p>{t(`${s}.sameName`)}</p>
            <ul aria-label={t(`${s}.sameName`)} className="max-h-60 overflow-y-auto list-disc pl-5 text-muted-foreground">
              {moved.sameNameRules.map(same => (
                <li key={same.id}>
                  {t(`${s}.sameNameLine`, { name: same.name, instance: instanceName(same.instanceId) })}
                </li>
              ))}
            </ul>
          </div>
        )}
        <AlertDialogFooter>
          {moved ? (
            <AlertDialogCancel>{t("preferences.workflowsOverview.global.close")}</AlertDialogCancel>
          ) : (
            <>
              <AlertDialogCancel disabled={move.isPending}>{t("preferences.runWorkflowNow.cancel")}</AlertDialogCancel>
              <Button onClick={() => move.mutate()} disabled={move.isPending}>
                {move.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {t(`${s}.confirm`)}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

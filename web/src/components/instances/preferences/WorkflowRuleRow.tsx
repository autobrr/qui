/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRuleSkipReason } from "@/components/query-builder/constants"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { cn, parseTrackerDomains } from "@/lib/utils"
import { getRuleTagActions } from "@/lib/workflow-utils"
import type { AutomationRule, GlobalRuleSkip, InstanceResponse } from "@/types"
import type { DragEndEvent } from "@dnd-kit/core"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { AlertTriangle, ArrowDown, ArrowUp, Braces, Clock, Copy, CopyPlus, Folder, Globe, GripVertical, Loader2, MoreVertical, Move, Pause, Pencil, Play, RefreshCcw, Scale, Send, Tag, Terminal, Trash2, Zap } from "lucide-react"
import type { CSSProperties, ReactNode } from "react"
import { useTranslation } from "react-i18next"
import i18n from "../../../i18n"

function formatShareLimit(value: number | undefined, isRatio: boolean): string | null {
  if (value === undefined) return null
  if (value === -2) return i18n.t("preferences.workflowsOverview.shareLimit.global", { ns: "instances" })
  if (value === -1) return i18n.t("preferences.workflowsOverview.shareLimit.unlimited", { ns: "instances" })
  return isRatio ? value.toFixed(2) : String(value)
}

function formatSpeedLimitCompact(kiB: number): string {
  if (kiB === 0) return "∞"
  return String(kiB)
}

interface RulePreviewProps {
  rule: AutomationRule
  onToggle: () => void
  isToggling: boolean
  toggleDisabled?: boolean
  isRunning?: boolean
  dragHandle?: ReactNode
  onEdit?: () => void
  onDelete: () => void
  onRunDryRun?: () => void
  onRunNow?: () => void
  onDuplicate: () => void
  otherInstances?: InstanceResponse[]
  onCopyToInstance?: (targetInstanceId: number) => void
  onMoveToGlobal?: () => void
  onEditJson: () => void
  onExport: () => void
  pendingDeleteCount?: number
  onShowPendingDeletes?: () => void
  coverage?: string
  missing?: string
  willNotRunOn?: GlobalRuleSkip[]
}

interface SortableRuleListProps<T extends AutomationRule> {
  rules: T[]
  onReorder: (orderedIds: number[]) => void
  children: (rule: T, disableDrag: boolean) => ReactNode
}

export function SortableRuleList<T extends AutomationRule>({ rules, onReorder, children }: SortableRuleListProps<T>) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )
  const ids = rules.map(rule => rule.id)
  const disableDrag = rules.length < 2 || rules.some(isSaving)

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const fromIndex = ids.findIndex(id => id === active.id)
    const toIndex = ids.findIndex(id => id === over.id)
    if (fromIndex === -1 || toIndex === -1) return
    onReorder(arrayMove(ids, fromIndex, toIndex))
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {rules.map(rule => children(rule, disableDrag))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function isSaving(rule: AutomationRule): boolean {
  return rule.id < 0
}

interface SortableRulePreviewProps extends Omit<RulePreviewProps, "dragHandle"> {
  disableDrag: boolean
}

export function SortableRulePreview({ disableDrag, ...props }: SortableRulePreviewProps) {
  const { t } = useTranslation("instances")
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: props.rule.id,
    disabled: disableDrag,
  })

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <div ref={setNodeRef} style={style} className={cn("@container rounded-lg", isDragging && "relative z-10 opacity-70 shadow-md")}>
      <RulePreview
        {...props}
        dragHandle={(
          <Button
            type="button"
            variant="ghost"
            size="icon"
            ref={setActivatorNodeRef}
            disabled={disableDrag}
            className={cn(
              "h-7 w-7 cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground",
              disableDrag && "cursor-default"
            )}
            aria-label={t("preferences.workflowsOverview.dragToReorder")}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-4 w-4" />
          </Button>
        )}
      />
    </div>
  )
}

function WillNotRunBadge({ skips }: { skips: GlobalRuleSkip[] }) {
  const { t } = useTranslation("instances")
  const names = [...new Set(skips.map(skip => skip.instanceName))]
  const instances = names.slice(0, 2).join(", ")
  const more = names.length - 2
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="warning" size="sm" className="cursor-help">
          <AlertTriangle className="h-3 w-3" />
          {more > 0
            ? t("preferences.workflowsOverview.global.willNotRunOnMore", { instances, more })
            : t("preferences.workflowsOverview.global.willNotRunOn", { instances })}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side={skips.every(skip => skip.excluded) ? "bottom" : "top"} className="max-w-[320px]">
        <ul className="space-y-1">
          {skips.map(skip => (
            <li key={`${skip.instanceId}:${skip.field}`}>
              {t("preferences.workflowsOverview.global.willNotRunReason", { instance: skip.instanceName, reason: skip.excluded ? t("preferences.workflowsOverview.global.runStatus.excluded") : getRuleSkipReason(skip, t) })}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}

function RulePreview({
  rule,
  onToggle,
  isToggling,
  toggleDisabled = false,
  isRunning = false,
  dragHandle,
  onEdit,
  onDelete,
  onRunDryRun,
  onRunNow,
  onDuplicate,
  otherInstances = [],
  onCopyToInstance,
  onMoveToGlobal,
  onEditJson,
  onExport,
  pendingDeleteCount = 0,
  onShowPendingDeletes,
  coverage,
  missing,
  willNotRunOn = [],
}: RulePreviewProps) {
  const { t } = useTranslation("instances")
  const trackers = parseTrackerDomains(rule)
  const isAllTrackers = rule.trackerPattern === "*"
  const tagActions = getRuleTagActions(rule)
  const saving = isSaving(rule)
  const hasAnyCondition = Boolean(
    (rule.conditions?.speedLimits?.enabled && rule.conditions.speedLimits.condition) ||
    (rule.conditions?.shareLimits?.enabled && rule.conditions.shareLimits.condition) ||
    (rule.conditions?.pause?.enabled && rule.conditions.pause.condition) ||
    (rule.conditions?.resume?.enabled && rule.conditions.resume.condition) ||
    (rule.conditions?.recheck?.enabled && rule.conditions.recheck.condition) ||
    (rule.conditions?.reannounce?.enabled && rule.conditions.reannounce.condition) ||
    (rule.conditions?.delete?.enabled && rule.conditions.delete.condition) ||
    tagActions.some((action) => action.enabled && action.condition) ||
    (rule.conditions?.category?.enabled && rule.conditions.category.condition) ||
    (rule.conditions?.move?.enabled && rule.conditions.move.condition) ||
    (rule.conditions?.externalProgram?.enabled && rule.conditions.externalProgram.condition) ||
    (rule.conditions?.transferToInstance?.enabled && rule.conditions.transferToInstance.condition)
  )

  return (
    <div className={cn(
      "rounded-lg border bg-muted/40 p-3 grid grid-cols-[auto_auto_minmax(0,1fr)_auto] @xl:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2",
      !rule.enabled && "opacity-60"
    )}>
      {dragHandle ?? <div className="h-7 w-7" />}
      <Switch
        checked={rule.enabled}
        onCheckedChange={() => {
          if (!isToggling) onToggle()
        }}
        disabled={toggleDisabled || saving}
        aria-busy={isToggling || undefined}
        aria-label={t("preferences.workflowsOverview.enableWorkflow", { name: rule.name })}
        className="shrink-0"
      />
      <div className={cn("min-w-0", coverage && "@max-sm:col-span-2")}>
        <TruncatedText wrap={Boolean(coverage)} className={cn(
          "text-sm font-medium block cursor-default wrap-anywhere",
          !rule.enabled && !coverage && "text-muted-foreground"
        )}>
          {rule.name}
        </TruncatedText>
        {coverage && <p className={cn("text-xs wrap-anywhere", rule.enabled && "text-muted-foreground")}>{coverage}</p>}
        {missing && <p className="text-xs text-destructive wrap-anywhere">{missing}</p>}
      </div>
      <div className={cn(
        "order-last flex flex-wrap items-center gap-1.5 empty:hidden @xl:col-span-1 @xl:order-none @xl:justify-end",
        coverage ? "@max-sm:col-start-2 @max-sm:col-end-4 @sm:@max-xl:col-start-3 @sm:@max-xl:col-end-5" : "col-span-full"
      )}>
        {(isRunning || saving) && (
          <Badge variant="info" size="sm">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            {t(saving ? "preferences.workflowsOverview.saving" : "preferences.workflowsOverview.running")}
          </Badge>
        )}
        {rule.dryRun && (
          <Badge variant="info" size="sm">
            {t("preferences.workflowsOverview.dryRun")}
          </Badge>
        )}
        {willNotRunOn.length > 0 && <WillNotRunBadge skips={willNotRunOn} />}
        {isAllTrackers ? (
          <Badge variant="outline" className="text-10 px-1.5 h-5 cursor-default">
            {t("preferences.workflows.allTrackers")}
          </Badge>
        ) : trackers.length > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge variant="outline" className="text-10 px-1.5 h-5 cursor-help">
                {t("preferences.workflowsOverview.trackers", { count: trackers.length })}
              </Badge>
            </TooltipTrigger>
            <TooltipContent className="max-w-[250px]">
              <p className="break-all">{trackers.join(", ")}</p>
            </TooltipContent>
          </Tooltip>
        )}
        {!hasAnyCondition && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 cursor-default">
            {t("preferences.workflowsOverview.allTorrents")}
          </Badge>
        )}
        {rule.conditions?.speedLimits?.enabled && rule.conditions.speedLimits.uploadKiB !== undefined && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <ArrowUp className="h-3 w-3" />
            {formatSpeedLimitCompact(rule.conditions.speedLimits.uploadKiB)}
          </Badge>
        )}
        {rule.conditions?.speedLimits?.enabled && rule.conditions.speedLimits.downloadKiB !== undefined && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <ArrowDown className="h-3 w-3" />
            {formatSpeedLimitCompact(rule.conditions.speedLimits.downloadKiB)}
          </Badge>
        )}
        {rule.conditions?.shareLimits?.enabled && rule.conditions.shareLimits.ratioLimit !== undefined && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Scale className="h-3 w-3" />
            {formatShareLimit(rule.conditions.shareLimits.ratioLimit, true)}
          </Badge>
        )}
        {rule.conditions?.shareLimits?.enabled && rule.conditions.shareLimits.seedingTimeMinutes !== undefined && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Clock className="h-3 w-3" />
            {formatShareLimit(rule.conditions.shareLimits.seedingTimeMinutes, false)}{rule.conditions.shareLimits.seedingTimeMinutes >= 0 ? t("preferences.workflows.minuteSuffix") : ""}
          </Badge>
        )}
        {rule.conditions?.pause?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Pause className="h-3 w-3" />
            {t("preferences.workflows.pause")}
          </Badge>
        )}
        {rule.conditions?.resume?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Play className="h-3 w-3" />
            {t("preferences.workflowsOverview.resume")}
          </Badge>
        )}
        {rule.conditions?.recheck?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <RefreshCcw className="h-3 w-3" />
            {t("preferences.workflows.recheck")}
          </Badge>
        )}
        {rule.conditions?.reannounce?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <RefreshCcw className="h-3 w-3" />
            {t("preferences.workflows.reannounce")}
          </Badge>
        )}
        {rule.conditions?.delete?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default text-destructive border-destructive/50">
            <Trash2 className="h-3 w-3" />
            {rule.conditions.delete.mode === "deleteWithFilesPreserveCrossSeeds"? t("preferences.workflowsOverview.xsSafe"): rule.conditions.delete.mode === "deleteWithFilesIncludeCrossSeeds"? t("preferences.workflowsOverview.plusXs"): rule.conditions.delete.mode === "deleteWithFiles"? t("preferences.workflowsOverview.plusFiles"): ""}
          </Badge>
        )}
        {pendingDeleteCount > 0 && (
          <Badge asChild variant="warning" size="sm" className="cursor-pointer">
            <button type="button" onClick={onShowPendingDeletes}>
              <Clock className="h-3 w-3" />
              {t("preferences.pendingDeletes.count", { count: pendingDeleteCount })}
            </button>
          </Badge>
        )}
        {tagActions.some((action) => action.enabled) && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Tag className="h-3 w-3" />
            {t("preferences.workflowsOverview.tagActions", { count: tagActions.length })}
          </Badge>
        )}
        {rule.conditions?.category?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default bg-chart-3/10 border-chart-3/50">
            <Folder className="h-3 w-3" />
            {rule.conditions.category.category || t("preferences.workflowDialog.uncategorized")}
          </Badge>
        )}
        {rule.conditions?.move?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Move className="h-3 w-3" />
            {rule.conditions.move.path}
          </Badge>
        )}
        {rule.conditions?.externalProgram?.enabled && (
          <Badge variant="outline" className="text-10 px-1.5 h-5 gap-0.5 cursor-default">
            <Terminal className="h-3 w-3" />
            {t("preferences.workflowsOverview.program")}
          </Badge>
        )}
      </div>
      <div className={cn("flex items-center gap-1.5", coverage && "@max-sm:row-start-2 @max-sm:col-start-4")}>
        {onEdit && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={onEdit}
                disabled={saving}
                className="h-7 w-7"
                aria-label={t("preferences.workflowsOverview.editRule", { name: rule.name })}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("preferences.workflowsOverview.editRule", { name: rule.name })}</TooltipContent>
          </Tooltip>
        )}
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-7 w-7" disabled={saving} aria-label={t("preferences.workflowsOverview.ruleActions", { name: rule.name })}>
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("preferences.workflowsOverview.moreActions")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onRunDryRun} disabled={!onRunDryRun || isRunning}>
              <RefreshCcw className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.runDryRunNow")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onRunNow} disabled={!onRunNow || isRunning}>
              <Zap className="h-4 w-4 mr-2" />
              {t("preferences.runWorkflowNow.action")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDuplicate}>
              <CopyPlus className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.duplicate")}
            </DropdownMenuItem>
            {onCopyToInstance && otherInstances.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Send className="h-4 w-4 mr-2" />
                  {t("preferences.workflowsOverview.copyTo")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {otherInstances.map(inst => (
                    <DropdownMenuItem key={inst.id} onClick={() => onCopyToInstance(inst.id)}>
                      {inst.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {onMoveToGlobal && (
              <DropdownMenuItem onClick={onMoveToGlobal}>
                <Globe className="h-4 w-4 mr-2" />
                {t("preferences.workflowsOverview.global.moveToGlobal")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onEditJson}>
              <Braces className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.editJSON")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onExport}>
              <Copy className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.copyJSON")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
              <Trash2 className="h-4 w-4 mr-2" />
              {t("preferences.workflowsOverview.deleteMenu")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

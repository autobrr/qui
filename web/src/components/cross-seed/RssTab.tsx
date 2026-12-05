/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { RSSRunItem } from "@/components/cross-seed/RssRunItem"
import { RunFooter } from "@/components/cross-seed/RunFooter"
import { AutoResumeSwitch, SourceFilterFields, SourceTagsField } from "@/components/cross-seed/SourceCardFields"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { UnsavedMark } from "@/components/cross-seed/UnsavedMark"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect } from "@/components/ui/multi-select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  crossSeedRunsQuery,
  useActiveInstances,
  useAggregatedInstanceMetadata,
  useCrossSeedStatus,
  useFormatDateValue,
  useMissingIndexersToast,
  usePatchCrossSeedSettings
} from "@/hooks/useCrossSeedSettings"
import { MIN_RSS_INTERVAL_MINUTES, useManualRunCooldown } from "@/hooks/useManualRunCooldown"
import { api } from "@/lib/api"
import { cn, formatCount } from "@/lib/utils"
import { normalizeNumberList } from "@/lib/cross-seed-utils"
import { rssRunState } from "@/lib/run-state"
import { useSitePickOptions } from "@/lib/site-pick"
import type { CrossSeedAutomationSettings, CrossSeedRun } from "@/types"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ChevronDown, Clock, History, Play, Zap } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface RssFormState {
  enabled: boolean
  runIntervalMinutes: number
  targetInstanceIds: number[]
  targetIndexerIds: number[]
  rssSourceCategories: string[]
  rssSourceTags: string[]
  rssSourceExcludeCategories: string[]
  rssSourceExcludeTags: string[]
  rssAutomationTags: string[]
  skipAutoResumeRss: boolean
}

function seedRssForm(settings: CrossSeedAutomationSettings): RssFormState {
  return {
    enabled: settings.enabled,
    runIntervalMinutes: settings.runIntervalMinutes,
    targetInstanceIds: settings.targetInstanceIds,
    targetIndexerIds: settings.targetIndexerIds,
    rssSourceCategories: settings.rssSourceCategories ?? [],
    rssSourceTags: settings.rssSourceTags ?? [],
    rssSourceExcludeCategories: settings.rssSourceExcludeCategories ?? [],
    rssSourceExcludeTags: settings.rssSourceExcludeTags ?? [],
    rssAutomationTags: settings.rssAutomationTags,
    skipAutoResumeRss: settings.skipAutoResumeRss,
  }
}

function sameIds(a: number[], b: number[]): boolean {
  const left = [...a].sort((x, y) => x - y)
  const right = [...b].sort((x, y) => x - y)
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export function RssTab({ settings, unsavedRef }: { settings: CrossSeedAutomationSettings; unsavedRef?: UnsavedRef }) {
  const { t } = useTranslation("crossseed")
  const formatDateValue = useFormatDateValue()
  const { activeInstances } = useActiveInstances()
  const { options: indexerOptions } = useSitePickOptions("rss")
  const hasEnabledIndexers = indexerOptions.length > 0
  const { notifyMissingIndexers, handleIndexerError } = useMissingIndexersToast()
  const patchSettings = usePatchCrossSeedSettings()

  const [form, setForm] = useState<RssFormState>(() => seedRssForm(settings))
  const [dryRun, setDryRun] = useState(false)
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const [rssRunsOpen, setRssRunsOpen] = useState(false)
  const dirty = !sameForm(form, seedRssForm(settings))
  useUnsavedMark(unsavedRef, dirty)

  const { data: status, isLoading: statusLoading, refetch: refetchStatus } = useCrossSeedStatus()
  const { data: runs, refetch: refetchRuns } = useQuery(crossSeedRunsQuery)
  const { data: sourceMetadata } = useAggregatedInstanceMetadata(form.targetInstanceIds)

  const triggerRunMutation = useMutation({
    mutationFn: (payload: { dryRun?: boolean }) => api.triggerCrossSeedRun(payload),
    onSuccess: () => {
      toast.success(t("toast.automationRunStarted"))
      refetchStatus()
      refetchRuns()
    },
    onError: (error: Error) => {
      if (handleIndexerError(error, t("automation.requiresTorznabIndexer"))) {
        return
      }
      toast.error(error.message)
    },
  })

  const cancelRunMutation = useMutation({
    mutationFn: () => api.cancelCrossSeedAutomationRun(),
    onSuccess: () => {
      toast.success(t("toast.rssAutomationRunCanceled"))
      refetchStatus()
      refetchRuns()
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const handleSave = () => {
    setValidationErrors(prev => ({ ...prev, runIntervalMinutes: "", targetInstanceIds: "" }))

    if (form.enabled && form.targetInstanceIds.length === 0) {
      setValidationErrors(prev => ({ ...prev, targetInstanceIds: t("toast.selectAtLeastOneInstance") }))
      return
    }

    if (form.runIntervalMinutes < MIN_RSS_INTERVAL_MINUTES) {
      setValidationErrors(prev => ({ ...prev, runIntervalMinutes: t("validation.minInterval", { min: formatCount(MIN_RSS_INTERVAL_MINUTES) }) }))
      return
    }

    patchSettings.mutate({ ...form })
  }

  const latestRun: CrossSeedRun | null | undefined = status?.lastRun
  const automationRunning = status?.running ?? false
  const cooldown = useManualRunCooldown(form.runIntervalMinutes, latestRun?.startedAt)
  const hasTargets = form.targetInstanceIds.length > 0
  const targetsSaved = !patchSettings.isPending && sameIds(settings.targetInstanceIds ?? [], form.targetInstanceIds)
  const activeRun = automationRunning && latestRun?.status === "running" ? latestRun : undefined

  const runState = rssRunState({
    hasEnabledIndexers,
    hasTargets,
    targetsSaved,
    running: automationRunning,
    cancelPending: cancelRunMutation.isPending,
    startPending: triggerRunMutation.isPending,
    cooldown: { active: cooldown.active, minutes: cooldown.enforcedRunIntervalMinutes, remaining: cooldown.display },
    progress: activeRun && { since: formatDateValue(activeRun.startedAt), feedItems: activeRun.totalFeedItems, added: activeRun.crossSeedsAdded },
  }, t)

  const handleTriggerRun = () => {
    if (!hasEnabledIndexers) {
      notifyMissingIndexers(t("automation.requiresTorznabIndexer"))
      return
    }
    if (!hasTargets) {
      setValidationErrors(prev => ({ ...prev, targetInstanceIds: t("toast.selectAtLeastOneInstance") }))
      toast.error(t("toast.pickInstanceBeforeRunning"))
      return
    }
    if (!targetsSaved) {
      toast.error(t("toast.saveSettingsFirst"))
      return
    }
    triggerRunMutation.mutate({ dryRun })
  }

  const instanceOptions = useMemo(
    () => activeInstances.map(instance => ({ label: instance.name, value: String(instance.id) })),
    [activeInstances]
  )


  const groupedRuns = useMemo(() => {
    const result = {
      scheduled: [] as CrossSeedRun[],
      manual: [] as CrossSeedRun[],
      other: [] as CrossSeedRun[],
    }
    if (!runs) {
      return result
    }
    for (const run of runs) {
      if (run.triggeredBy === "scheduler") {
        result.scheduled.push(run)
      } else if (run.triggeredBy === "api") {
        result.manual.push(run)
      } else {
        result.other.push(run)
      }
    }
    return {
      scheduled: result.scheduled.slice(0, 5),
      manual: result.manual.slice(0, 5),
      other: result.other.slice(0, 5),
    }
  }, [runs])

  const runSummaryStats = useMemo(() => {
    if (!runs || runs.length === 0) {
      return { totalAdded: 0, totalFailed: 0, totalRuns: 0 }
    }
    return {
      totalAdded: runs.reduce((sum, run) => sum + run.crossSeedsAdded, 0),
      totalFailed: runs.reduce((sum, run) => sum + run.candidatesFailed, 0),
      totalRuns: runs.length,
    }
  }, [runs])

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("automation.title")}</CardTitle>
        <CardDescription>{t("automation.description")}</CardDescription>
        {settings.enabled && statusLoading && <Skeleton className="h-4 w-48" />}
        {settings.enabled && status?.nextRunAt && (
          <p className="text-xs text-muted-foreground">{t("automation.nextRun", { date: formatDateValue(status.nextRunAt) })}</p>
        )}
      </CardHeader>
      <CardContent className="space-y-5">

        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="automation-enabled">{t("automation.enableSwitch")}</Label>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className={cn("inline-flex", !hasEnabledIndexers && !form.enabled && "cursor-not-allowed")}>
                <Switch
                  id="automation-enabled"
                  checked={form.enabled}
                  disabled={!hasEnabledIndexers && !form.enabled}
                  onCheckedChange={value => {
                    setForm(prev => ({ ...prev, enabled: !!value }))
                    if (!value && validationErrors.targetInstanceIds) {
                      setValidationErrors(prev => ({ ...prev, targetInstanceIds: "" }))
                    }
                  }}
                />
              </span>
            </TooltipTrigger>
            {!hasEnabledIndexers && !form.enabled && (
              <TooltipContent align="end" className="max-w-xs text-xs">{t("automation.requiresTorznabIndexer")}</TooltipContent>
            )}
          </Tooltip>
        </div>

        <div className="grid gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="automation-interval">{t("automation.intervalLabel")}</Label>
              <FieldHelp>{t("automation.intervalTooltip", { min: formatCount(MIN_RSS_INTERVAL_MINUTES) })}</FieldHelp>
            </div>
            <Input
              id="automation-interval"
              type="number"
              min={MIN_RSS_INTERVAL_MINUTES}
              value={form.runIntervalMinutes}
              onChange={event => {
                setForm(prev => ({ ...prev, runIntervalMinutes: Number(event.target.value) }))
                if (validationErrors.runIntervalMinutes) {
                  setValidationErrors(prev => ({ ...prev, runIntervalMinutes: "" }))
                }
              }}
              className={validationErrors.runIntervalMinutes ? "border-destructive" : ""}
            />
            {validationErrors.runIntervalMinutes && (
              <p className="text-sm text-destructive">{validationErrors.runIntervalMinutes}</p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label>{t("automation.instancesToSearch")}</Label>
              <FieldHelp>{t("automation.instancesToSearchHelp")}</FieldHelp>
            </div>
            <MultiSelect
              options={instanceOptions}
              selected={form.targetInstanceIds.map(String)}
              onChange={values => {
                const nextIds = normalizeNumberList(values)
                setForm(prev => ({ ...prev, targetInstanceIds: nextIds }))
                if (nextIds.length > 0 && validationErrors.targetInstanceIds) {
                  setValidationErrors(prev => ({ ...prev, targetInstanceIds: "" }))
                }
              }}
              placeholder={instanceOptions.length ? t("automation.selectInstances") : t("automation.noActiveInstances")}
              disabled={!instanceOptions.length}
            />
            <p className="text-xs text-muted-foreground">
              {instanceOptions.length === 0? t("automation.noInstancesAvailable"): form.targetInstanceIds.length === 0? t("automation.pickInstance"): t("automation.instancesSelected", { count: form.targetInstanceIds.length, total: formatCount(form.targetInstanceIds.length) })}
            </p>
            {validationErrors.targetInstanceIds && (
              <p className="text-sm text-destructive">{validationErrors.targetInstanceIds}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label>{t("automation.targetIndexers")}</Label>
            <MultiSelect
              options={indexerOptions}
              selected={form.targetIndexerIds.map(String)}
              onChange={values => setForm(prev => ({ ...prev, targetIndexerIds: normalizeNumberList(values) }))}
              placeholder={indexerOptions.length ? t("automation.allEnabledIndexers") : t("automation.noIndexersConfigured")}
              disabled={!indexerOptions.length}
            />
            <p className="text-xs text-muted-foreground">
              {indexerOptions.length === 0? t("automation.noIndexersConfiguredDot"): form.targetIndexerIds.length === 0? t("automation.allIndexersEligible"): t("automation.selectedIndexersPolled", { count: form.targetIndexerIds.length, total: formatCount(form.targetIndexerIds.length) })}
            </p>
          </div>
        </div>

        <SourceFilterFields
          filters={{
            categories: form.rssSourceCategories,
            tags: form.rssSourceTags,
            excludeCategories: form.rssSourceExcludeCategories,
            excludeTags: form.rssSourceExcludeTags,
          }}
          onChange={filters => setForm(prev => ({
            ...prev,
            rssSourceCategories: filters.categories,
            rssSourceTags: filters.tags,
            rssSourceExcludeCategories: filters.excludeCategories,
            rssSourceExcludeTags: filters.excludeTags,
          }))}
          metadata={sourceMetadata}
          disabled={form.targetInstanceIds.length === 0}
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <SourceTagsField
            id="rss-automation-tags"
            suggestions={[{ label: t("rules.tagging.tagRss"), value: "rss" }]}
            selected={form.rssAutomationTags}
            onChange={rssAutomationTags => setForm(prev => ({ ...prev, rssAutomationTags }))}
            placeholder={t("rules.tagging.selectRssTags")}
            help={t("rules.tagging.rssTagsDescription")}
          />
          <AutoResumeSwitch
            id="auto-resume-rss"
            skip={form.skipAutoResumeRss}
            onSkipChange={skipAutoResumeRss => setForm(prev => ({ ...prev, skipAutoResumeRss }))}
          />
        </div>

        <Separator />

        <Collapsible open={rssRunsOpen} onOpenChange={setRssRunsOpen}>
          <div className="rounded-xl border bg-card text-card-foreground shadow-sm">
            <CollapsibleTrigger className="flex w-full items-center justify-between px-4 py-4 hover:cursor-pointer text-left hover:bg-muted/50 transition-colors rounded-xl">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">{t("automation.recentRssRuns")}</span>
                {runs && runs.length > 0 ? (
                  <Badge variant="secondary">
                    {runSummaryStats.totalFailed > 0? t("automation.runSummaryWithFailures", { count: runSummaryStats.totalRuns, added: formatCount(runSummaryStats.totalAdded), failed: formatCount(runSummaryStats.totalFailed) }): t("automation.runSummary", { count: runSummaryStats.totalRuns, added: formatCount(runSummaryStats.totalAdded) })}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">{t("automation.noRunsYet")}</span>
                )}
              </div>
              <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${rssRunsOpen ? "rotate-180" : ""}`} />
            </CollapsibleTrigger>

            <CollapsibleContent>
              <div className="px-4 pb-3 space-y-3">
                {runs && runs.length > 0 ? (
                  <div className="space-y-4">
                    {groupedRuns.scheduled.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Clock className="h-4 w-4 text-chart-2" />
                          {t("automation.scheduled")} ({formatCount(groupedRuns.scheduled.length)})
                        </div>
                        <div className="space-y-1">
                          {groupedRuns.scheduled.map(run => (
                            <RSSRunItem key={run.id} run={run} formatDateValue={formatDateValue} />
                          ))}
                        </div>
                      </div>
                    )}

                    {groupedRuns.manual.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Zap className="h-4 w-4 text-chart-4" />
                          {t("automation.manual")} ({formatCount(groupedRuns.manual.length)})
                        </div>
                        <div className="space-y-1">
                          {groupedRuns.manual.map(run => (
                            <RSSRunItem key={run.id} run={run} formatDateValue={formatDateValue} />
                          ))}
                        </div>
                      </div>
                    )}

                    {groupedRuns.other.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <History className="h-4 w-4 text-muted-foreground" />
                          {t("automation.other")} ({formatCount(groupedRuns.other.length)})
                        </div>
                        <div className="space-y-1">
                          {groupedRuns.other.map(run => (
                            <RSSRunItem key={run.id} run={run} formatDateValue={formatDateValue} />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-2 text-xs text-muted-foreground">
                    {t("automation.noRunsRecorded")}
                  </div>
                )}
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>
      </CardContent>
      <RunFooter
        state={runState}
        runLabel={t("automation.runNow")}
        runIcon={<Play className="mr-2 h-4 w-4" />}
        runPending={triggerRunMutation.isPending}
        onRun={handleTriggerRun}
        onCancel={() => cancelRunMutation.mutate()}
        cancelDialog={{ title: t("cancelDialog.title"), description: t("cancelDialog.description") }}
        options={
          <div className="flex items-center gap-2 text-xs">
            <Label htmlFor="automation-dry-run">{t("automation.dryRun")}</Label>
            <Switch id="automation-dry-run" checked={dryRun} onCheckedChange={value => setDryRun(!!value)} />
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-end gap-3">
          {dirty && <UnsavedMark />}
          <Button className="min-h-11 md:min-h-9" onClick={handleSave} pending={patchSettings.isPending}>
            {t("automation.saveSettings")}
          </Button>
        </div>
      </RunFooter>
    </Card>
  )
}

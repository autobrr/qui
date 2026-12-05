/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Field } from "@/components/kit/Field"
import { RunFooter } from "@/components/cross-seed/RunFooter"
import { AutoResumeSwitch, SourceFilterFields, SourceTagsField } from "@/components/cross-seed/SourceCardFields"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { UnsavedMark } from "@/components/cross-seed/UnsavedMark"
import { invalidateRssRunList } from "@/components/run-history/queries"
import { RssRunHistory } from "@/components/run-history/RssRunHistory"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect } from "@/components/ui/multi-select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  useActiveInstances,
  useAggregatedInstanceMetadata,
  useCrossSeedStatus,
  useFormatDateValue,
  useMissingIndexersToast,
  usePatchCrossSeedSettings
} from "@/hooks/useCrossSeedSettings"
import { MIN_RSS_INTERVAL_MINUTES, useManualRunCooldown } from "@/hooks/useManualRunCooldown"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { normalizeNumberList } from "@/lib/cross-seed-utils"
import { rssRunState } from "@/lib/run-state"
import { useSitePickOptions } from "@/lib/site-pick"
import type { CrossSeedAutomationSettings, CrossSeedRun } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Play } from "lucide-react"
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
  const dirty = !sameForm(form, seedRssForm(settings))
  useUnsavedMark(unsavedRef, dirty)

  const { data: status, isLoading: statusLoading, refetch: refetchStatus } = useCrossSeedStatus()
  const queryClient = useQueryClient()
  const { data: sourceMetadata } = useAggregatedInstanceMetadata(form.targetInstanceIds)

  const triggerRunMutation = useMutation({
    mutationFn: (payload: { dryRun?: boolean }) => api.triggerCrossSeedRun(payload),
    onSuccess: () => {
      toast.success(t("toast.automationRunStarted"))
      refetchStatus()
      void invalidateRssRunList(queryClient)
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
      void invalidateRssRunList(queryClient)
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
      setValidationErrors(prev => ({ ...prev, runIntervalMinutes: t("validation.minInterval", { min: MIN_RSS_INTERVAL_MINUTES }) }))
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
          <Field
            label={t("automation.intervalLabel")}
            help={t("automation.intervalTooltip", { min: MIN_RSS_INTERVAL_MINUTES })}
            error={validationErrors.runIntervalMinutes || undefined}
          >
            {control => (
              <Input
                {...control}
                type="number"
                min={MIN_RSS_INTERVAL_MINUTES}
                value={form.runIntervalMinutes}
                onChange={event => {
                  setForm(prev => ({ ...prev, runIntervalMinutes: Number(event.target.value) }))
                  if (validationErrors.runIntervalMinutes) {
                    setValidationErrors(prev => ({ ...prev, runIntervalMinutes: "" }))
                  }
                }}
              />
            )}
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field
            label={t("automation.instancesToSearch")}
            help={t("automation.instancesToSearchHelp")}
            description={instanceOptions.length === 0? t("automation.noInstancesAvailable"): form.targetInstanceIds.length === 0? t("automation.pickInstance"): t("automation.instancesSelected", { count: form.targetInstanceIds.length })}
            error={validationErrors.targetInstanceIds || undefined}
          >
            {control => (
              <MultiSelect
                id={control.id}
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
            )}
          </Field>

          <Field
            label={t("automation.targetIndexers")}
            description={indexerOptions.length === 0? (form.targetIndexerIds.length > 0? t("automation.noIndexersConfiguredDot"): undefined): form.targetIndexerIds.length === 0? t("automation.allIndexersEligible"): t("automation.selectedIndexersPolled", { count: form.targetIndexerIds.length })}
          >
            {control => (
              <MultiSelect
                id={control.id}
                options={indexerOptions}
                selected={form.targetIndexerIds.map(String)}
                onChange={values => setForm(prev => ({ ...prev, targetIndexerIds: normalizeNumberList(values) }))}
                placeholder={indexerOptions.length ? t("automation.allEnabledIndexers") : t("automation.noIndexersConfigured")}
                disabled={!indexerOptions.length}
              />
            )}
          </Field>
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
            suggestions={[{ label: t("rules.tagging.tagRss"), value: "rss" }]}
            selected={form.rssAutomationTags}
            onChange={rssAutomationTags => setForm(prev => ({ ...prev, rssAutomationTags }))}
            placeholder={t("rules.tagging.selectRssTags")}
            help={t("rules.tagging.rssTagsDescription")}
          />
          <AutoResumeSwitch
            skip={form.skipAutoResumeRss}
            onSkipChange={skipAutoResumeRss => setForm(prev => ({ ...prev, skipAutoResumeRss }))}
          />
        </div>

        <Separator />

        <RssRunHistory />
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

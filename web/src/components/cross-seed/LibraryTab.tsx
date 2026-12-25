/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Field } from "@/components/kit/Field"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { Disclosure } from "@/components/cross-seed/Disclosure"
import { LibraryRunStatus } from "@/components/cross-seed/LibraryRunStatus"
import { LibraryScheduleAlert } from "@/components/cross-seed/LibraryScheduleAlert"
import { RunFooter } from "@/components/cross-seed/RunFooter"
import { AutoResumeSwitch, SourceFilterFields, SourceTagsField } from "@/components/cross-seed/SourceCardFields"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { UnsavedMark } from "@/components/cross-seed/UnsavedMark"
import { LibraryRunHistory } from "@/components/run-history/LibraryRunHistory"
import { libraryRunNowKey } from "@/components/run-history/run-now"
import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { MultiSelect } from "@/components/ui/multi-select"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  CROSS_SEED_SEARCH_SETTINGS_KEY,
  CROSS_SEED_SETTINGS_KEY,
  CROSS_SEED_STATUS_KEY,
  LIBRARY_RUN_LIST_KEY,
  useActiveInstances,
  useAggregatedInstanceMetadata,
  useCrossSeedSearchSettings,
  useCrossSeedSearchStatus,
  settingsWithPatch,
  useFormatDateValue,
  useMissingIndexersToast
} from "@/hooks/useCrossSeedSettings"
import { APIError, api } from "@/lib/api"
import { normalizeNumberList, normalizeStringList, parseNonNegativeInt, searchRunEta } from "@/lib/cross-seed-utils"
import { patchCache } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { useIncognito } from "@/lib/incognito"
import { libraryRunState, type InstanceSelection } from "@/lib/run-state"
import { redOpsOnlyPick, redOpsPickWithoutKey, sitePickChange, sitePickForSave, sitePickSelected, useSitePickOptions } from "@/lib/site-pick"
import type {
  CrossSeedAutomationSettings,
  CrossSeedAutomationSettingsPatch,
  CrossSeedSearchSettings,
  CrossSeedSearchSettingsPatch,
  Instance
} from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CalendarClock, Rocket } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const MIN_SEEDED_SEARCH_INTERVAL_SECONDS = 60
const MIN_SEEDED_SEARCH_COOLDOWN_MINUTES = 720
const MIN_SCHEDULE_VALUE = 1

function NextScheduledRun({ at, running }: { at: string; running: boolean }) {
  const { t } = useTranslation("crossseed")
  const formatDateValue = useFormatDateValue()
  let text = running ? t("scan.schedule.dueAfterCurrentRun") : t("scan.schedule.dueNow")
  if (Date.parse(at) > Date.now()) text = t("scan.schedule.nextRun", { time: formatDateValue(at) })
  return <span className="text-xs text-muted-foreground">{text}</span>
}

export function LibraryTab({ settings, unsavedRef }: { settings: CrossSeedAutomationSettings; unsavedRef?: UnsavedRef }) {
  const { t } = useTranslation("crossseed")
  const searchSettingsQuery = useCrossSeedSearchSettings()
  const searchSettings = searchSettingsQuery.data
  const { instances } = useActiveInstances()
  if (!searchSettings || !instances) {
    return <Section title={t("scan.title")} queries={[searchSettingsQuery]} loadingShape="form" />
  }
  return (
    <LibraryCard
      settings={settings}
      searchSettings={searchSettings}
      instances={instances}
      unsavedRef={unsavedRef}
    />
  )
}

interface LibraryCardProps {
  settings: CrossSeedAutomationSettings
  searchSettings: CrossSeedSearchSettings
  instances: Instance[]
  unsavedRef?: UnsavedRef
}

type LibraryForm = ReturnType<typeof libraryForm>

function selectedFrom(instances: Instance[], ids: readonly number[]): Instance[] {
  return instances.filter(instance => ids.includes(instance.id))
}

function instanceNames(instances: readonly Instance[]): string {
  return instances.map(instance => instance.name).join(", ")
}

function selectionState(selected: readonly Instance[]): InstanceSelection {
  if (selected.length === 0) return "none"
  return selected.some(instance => instance.isActive) ? "ready" : "disabled"
}

function libraryForm(searchSettings: CrossSeedSearchSettings, settings: CrossSeedAutomationSettings, instances: Instance[]) {
  return {
    instanceIds: selectedFrom(instances, searchSettings.instanceIds).map(instance => instance.id),
    searchFilters: {
      categories: normalizeStringList(searchSettings.categories ?? []),
      tags: normalizeStringList(searchSettings.tags ?? []),
      excludeCategories: normalizeStringList(searchSettings.excludeCategories ?? []),
      excludeTags: normalizeStringList(searchSettings.excludeTags ?? []),
    },
    searchSitePick: { indexerIds: searchSettings.indexerIds ?? [], gazelleSites: searchSettings.gazelleSites ?? [] },
    searchIntervalSeconds: searchSettings.intervalSeconds ?? MIN_SEEDED_SEARCH_INTERVAL_SECONDS,
    searchCooldownMinutes: searchSettings.cooldownMinutes ?? MIN_SEEDED_SEARCH_COOLDOWN_MINUTES,
    seededSearchTags: settings.seededSearchTags,
    skipAutoResume: settings.skipAutoResumeSeededSearch,
    skipIndividualEpisodes: searchSettings.skipIndividualEpisodes,
    maxAddedAgeDays: searchSettings.maxAddedAgeDays,
    scheduleEnabled: searchSettings.scheduleEnabled,
    scheduleIntervalHours: searchSettings.scheduleIntervalHours,
    scheduleMaxSearches: searchSettings.scheduleMaxSearches,
    scheduleMaxAgeDays: searchSettings.scheduleMaxAgeDays,
  }
}

function LibraryCard({ settings, searchSettings, instances, unsavedRef }: LibraryCardProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const queryClient = useQueryClient()
  const formatDateValue = useFormatDateValue()
  const { handleIndexerError } = useMissingIndexersToast()

  const [form, setForm] = useState(() => libraryForm(searchSettings, settings, instances))
  const { searchFilters, searchSitePick, searchIntervalSeconds, searchCooldownMinutes, seededSearchTags, skipAutoResume, skipIndividualEpisodes, maxAddedAgeDays, scheduleEnabled, scheduleIntervalHours, scheduleMaxSearches, scheduleMaxAgeDays } = form
  const setField = <K extends keyof LibraryForm>(key: K) => (value: LibraryForm[K]) => setForm(current => ({ ...current, [key]: value }))
  const setSearchFilters = setField("searchFilters")
  const setSearchSitePick = setField("searchSitePick")
  const setSearchIntervalSeconds = setField("searchIntervalSeconds")
  const setSearchCooldownMinutes = setField("searchCooldownMinutes")
  const setSeededSearchTags = setField("seededSearchTags")
  const setSkipAutoResume = setField("skipAutoResume")
  const setSkipIndividualEpisodes = setField("skipIndividualEpisodes")
  const setMaxAddedAgeDays = setField("maxAddedAgeDays")
  const setScheduleEnabled = setField("scheduleEnabled")
  const setScheduleIntervalHours = setField("scheduleIntervalHours")
  const setScheduleMaxSearches = setField("scheduleMaxSearches")
  const setScheduleMaxAgeDays = setField("scheduleMaxAgeDays")
  const selectedInstances = selectedFrom(instances, form.instanceIds)
  const instanceIds = selectedInstances.map(instance => instance.id)
  const savedInstances = selectedFrom(instances, searchSettings.instanceIds)
  const selection = selectionState(selectedInstances)
  const savedSelection = selectionState(savedInstances)
  const dirty = !sameForm({ ...form, instanceIds }, libraryForm(searchSettings, settings, instances))
  useUnsavedMark(unsavedRef, dirty)
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})

  const { data: searchStatus, refetch: refetchSearchStatus } = useCrossSeedSearchStatus()

  const refreshRuns = () => queryClient.invalidateQueries({ queryKey: LIBRARY_RUN_LIST_KEY })

  const { data: searchMetadata, failedInstanceIds } = useAggregatedInstanceMetadata(
    selectedInstances.filter(instance => instance.isActive).map(instance => instance.id)
  )
  const instanceOptions = instances
    .filter(instance => instance.isActive || instanceIds.includes(instance.id))
    .map(instance => ({
      label: instance.isActive ? instance.name : t("scan.disabledInstance", { name: instance.name }),
      value: String(instance.id),
    }))

  const saveMutation = useMutation({
    mutationFn: async ({ global, search }: { global: CrossSeedAutomationSettingsPatch; search: CrossSeedSearchSettingsPatch }) => {
      const savedGlobal = await api.patchCrossSeedSettings(global)
      const savedSearch = await api.patchCrossSeedSearchSettings(search)
      return { search: savedSearch, global: savedGlobal }
    },
    onMutate: async ({ global, search }) => {
      const rollbackGlobal = await patchCache<CrossSeedAutomationSettings>(queryClient, CROSS_SEED_SETTINGS_KEY, (current) => settingsWithPatch(current, global))
      const rollbackSearch = await patchCache<CrossSeedSearchSettings>(queryClient, CROSS_SEED_SEARCH_SETTINGS_KEY, (current) => ({ ...current, ...search }))
      return () => {
        rollbackGlobal()
        rollbackSearch()
      }
    },
    onSuccess: ({ search, global }) => {
      queryClient.setQueryData(CROSS_SEED_SEARCH_SETTINGS_KEY, search)
      queryClient.setQueryData(CROSS_SEED_SETTINGS_KEY, global)
      void queryClient.refetchQueries({ queryKey: CROSS_SEED_STATUS_KEY })
      void refetchSearchStatus()
    },
    onError: (error: Error, _payload, rollback) => {
      rollback?.()
      toast.error(t("toast.failedToSaveSettings"), { description: incognito.reason(error.message) })
      void queryClient.invalidateQueries({ queryKey: CROSS_SEED_SEARCH_SETTINGS_KEY })
      void queryClient.invalidateQueries({ queryKey: CROSS_SEED_SETTINGS_KEY })
    },
  })

  const startSearchRunMutation = useMutation({
    mutationKey: libraryRunNowKey("manual"),
    meta: { instanceIds },
    mutationFn: (payload: Parameters<typeof api.startCrossSeedSearchRun>[0]) => api.startCrossSeedSearchRun(payload),
    onSuccess: () => {
      toast.success(t("toast.searchRunStarted"))
      void refetchSearchStatus()
      return refreshRuns()
    },
    onError: (error: Error) => {
      if (handleIndexerError(error, t("scan.searchNeedsTorznabUnlessGazelle"))) {
        return
      }
      toast.error(incognito.reason(error.message))
    },
  })

  const runScheduleNowMutation = useMutation({
    mutationKey: libraryRunNowKey("scheduled"),
    meta: { instanceIds: searchSettings.instanceIds },
    mutationFn: () => api.runCrossSeedSearchScheduleNow(),
    onSuccess: () => {
      toast.success(t("scan.schedule.runStarted"))
      void refetchSearchStatus()
      return refreshRuns()
    },
    onError: (error: Error) => {
      if (error instanceof APIError && error.status === 409) {
        toast.error(t("scan.schedule.runAlreadyActive"))
        void refetchSearchStatus()
        return
      }
      toast.error(incognito.reason(error.message))
    },
  })

  const cancelSearchRunMutation = useMutation({
    mutationFn: () => api.cancelCrossSeedSearchRun(),
    onSuccess: () => {
      toast.success(t("toast.searchRunCanceled"))
      void refetchSearchStatus()
      void refreshRuns()
    },
    onError: (error: Error) => {
      toast.error(incognito.reason(error.message))
    },
  })

  const searchRunning = searchStatus?.running ?? false
  const activeSearchRun = searchStatus?.run

  const gazelleSavedEnabled = settings.gazelleEnabled ?? false
  const gazelleSavedHasOpsKey = Boolean((settings.orpheusApiKey ?? "").trim())
  const gazelleSavedHasRedKey = Boolean((settings.redactedApiKey ?? "").trim())
  const gazelleSavedConfigured = gazelleSavedEnabled && (gazelleSavedHasOpsKey || gazelleSavedHasRedKey)
  const sitePick = useSitePickOptions("library")
  const hasEnabledIndexers = sitePick.indexers.length > 0
  const gazelleSavedFullyConfigured = sitePick.sites.length > 0 && sitePick.sites.every(site => site.active)

  const seededSearchOptions = sitePick.optionsFor(searchSitePick)
  const seededSearchSelected = sitePickSelected(searchSitePick, seededSearchOptions, sitePick.sites)
  const seededSearchPick = sitePickForSave(searchSitePick, seededSearchOptions, sitePick.sites)
  const seededSearchHasOptions = seededSearchOptions.length > 0

  const seededSearchRedOpsOnly = redOpsOnlyPick(seededSearchPick)
  const seededSearchNeedsGazelle = sitePick.loaded && redOpsPickWithoutKey(seededSearchPick, sitePick.sites)

  const runEta = searchRunEta(searchStatus, Date.now())
  const runState = libraryRunState({
    selection,
    startPending: startSearchRunMutation.isPending,
    running: searchRunning,
    cancelPending: cancelSearchRunMutation.isPending,
    needsGazelle: seededSearchNeedsGazelle,
    hasSearchSource: hasEnabledIndexers || gazelleSavedConfigured,
    scheduledRun: activeSearchRun?.kind === "scheduled",
    progress: searchRunning && activeSearchRun ? {
      processed: activeSearchRun.processed,
      total: activeSearchRun.totalTorrents,
      eta: runEta ? formatDateValue(runEta.eta) : undefined,
    } : undefined,
  }, t)
  const instancesHelp = (() => {
    if (instances.length === 0) return t("scan.addInstanceToSearch")
    if (selection === "none") return t("automation.pickInstance")
    if (selection === "disabled") return t("scan.selectionDisabled")
    return t("automation.instancesSelected", { count: instanceIds.length })
  })()
  const runScheduleNowHelp = (() => {
    if (searchRunning) return t("scan.schedule.runNowBusy")
    if (savedSelection === "none") return t("scan.schedule.runNowNoInstance")
    if (savedSelection === "disabled") return t("scan.selectionDisabled")
    return t("scan.schedule.runNowHelp", { instances: instanceNames(savedInstances) })
  })()
  const seededSearchIndexerPlaceholder = t(seededSearchHasOptions ? "scan.indexers.placeholderAllEnabled" : "scan.indexers.placeholderNoTorznabConfigured")

  const seededSearchIndexerHelpText = (() => {
    const count = seededSearchSelected.length
    if (!seededSearchHasOptions) return undefined
    if (count > 0) return t("scan.indexers.helpSelectedQueried", { count })
    return t(gazelleSavedConfigured ? "scan.indexers.helpAllEnabledNonOpsRedQueried" : "scan.indexers.helpAllEnabledTorznabQueried")
  })()

  const seededSearchGazelleStatus = useMemo(() => {
    if (!settings.gazelleEnabled) {
      return t("scan.gazelleStatus.disabled")
    }
    const ops = (settings.orpheusApiKey ?? "").trim() !== ""
    const red = (settings.redactedApiKey ?? "").trim() !== ""
    if (ops && red) return t("scan.gazelleStatus.enabledOpsRed")
    if (ops) return t("scan.gazelleStatus.enabledOpsMissingRed")
    if (red) return t("scan.gazelleStatus.enabledRedMissingOps")
    return t("scan.gazelleStatus.enabledKeysMissing")
  }, [settings, t])
  const seededSearchIntervalPresets = [60, 120, 300]

  const seededSearchFlowSummary = seededSearchSelected.length > 0 ? t("overview.seededSearch.pickedDescription") : gazelleSavedConfigured ? (gazelleSavedFullyConfigured ? t("overview.seededSearch.gazelleFullDescription") : t("overview.seededSearch.gazellePartialDescription")) : t("overview.seededSearch.noGazelleDescription")

  const validate = (withSchedule: boolean): boolean => {
    const errors: Record<string, string> = {}
    if (!seededSearchRedOpsOnly && searchIntervalSeconds < MIN_SEEDED_SEARCH_INTERVAL_SECONDS) {
      errors.searchIntervalSeconds = t("validation.minIntervalSeconds", { min: MIN_SEEDED_SEARCH_INTERVAL_SECONDS })
    }
    if (searchCooldownMinutes < MIN_SEEDED_SEARCH_COOLDOWN_MINUTES) {
      errors.searchCooldownMinutes = t("validation.minCooldown", { min: MIN_SEEDED_SEARCH_COOLDOWN_MINUTES })
    }
    if (withSchedule) {
      if (selection === "none") errors.instanceIds = t("scan.schedule.needsInstance")
      const scheduleFields = { scheduleIntervalHours, scheduleMaxSearches, scheduleMaxAgeDays }
      for (const [field, value] of Object.entries(scheduleFields)) {
        if (value < MIN_SCHEDULE_VALUE) errors[field] = t("validation.atLeast", { min: MIN_SCHEDULE_VALUE })
      }
    }
    setValidationErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleSave = () => {
    if (!validate(scheduleEnabled)) return
    saveMutation.mutate({
      global: { seededSearchTags, skipAutoResumeSeededSearch: skipAutoResume },
      search: {
        instanceIds,
        ...searchFilters,
        ...seededSearchPick,
        intervalSeconds: searchIntervalSeconds,
        cooldownMinutes: searchCooldownMinutes,
        maxAddedAgeDays,
        skipIndividualEpisodes,
        scheduleEnabled,
        scheduleIntervalHours,
        scheduleMaxSearches,
        scheduleMaxAgeDays,
      },
    }, {
      onSuccess: ({ search, global }) => setForm(current => sameForm(current, form) ? libraryForm(search, global, instances) : current),
    })
  }

  const handleStartSearchRun = () => {
    setValidationErrors({})

    if (seededSearchNeedsGazelle) {
      toast.error(t("toast.seededSearchNeedsGazelle"), {
        description: t("toast.enableGazelleDescription"),
      })
      return
    }

    if (!hasEnabledIndexers && !gazelleSavedConfigured) {
      toast.error(t("toast.seededSearchNeedsTorznabOrGazelle"), {
        description: t("toast.configureTorznabOrGazelle"),
      })
      return
    }

    if (!validate(false)) return

    startSearchRunMutation.mutate({
      instanceIds,
      ...searchFilters,
      intervalSeconds: searchIntervalSeconds,
      ...seededSearchPick,
      cooldownMinutes: searchCooldownMinutes,
      skipIndividualEpisodes,
      maxAddedAgeDays,
      seededSearchTags,
      skipAutoResumeSeededSearch: skipAutoResume,
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("scan.title")}</CardTitle>
        <CardDescription>{t("scan.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {activeSearchRun && <LibraryRunStatus run={activeSearchRun} status={searchStatus} running={searchRunning} eta={runEta} />}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field
            label={t("scan.sourceInstances")}
            help={t("scan.sourceInstancesHelp")}
            description={instancesHelp}
            error={validationErrors.instanceIds || undefined}
          >
            {control => (
              <MultiSelect
                id={control.id}
                options={instanceOptions}
                selected={instanceIds.map(String)}
                onChange={values => {
                  setField("instanceIds")(normalizeNumberList(values))
                  if (validationErrors.instanceIds) setValidationErrors(prev => ({ ...prev, instanceIds: "" }))
                }}
                placeholder={instanceOptions.length ? t("automation.selectInstances") : t("automation.noActiveInstances")}
                disabled={!instanceOptions.length}
              />
            )}
          </Field>

          <div className="space-y-2">
            <Field label={gazelleSavedConfigured ? t("scan.indexersAndRedOps") : t("scan.torznabIndexers")} description={seededSearchIndexerHelpText}>
              {control => (
                <MultiSelect
                  id={control.id}
                  options={seededSearchOptions}
                  selected={seededSearchSelected}
                  onChange={values => setSearchSitePick(sitePickChange(searchSitePick, values, seededSearchOptions, sitePick.sites))}
                  placeholder={seededSearchIndexerPlaceholder}
                  disabled={!seededSearchHasOptions || !sitePick.loaded}
                />
              )}
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{seededSearchFlowSummary}</span>
              <span className="flex flex-wrap items-center gap-x-2">
                <span>{seededSearchGazelleStatus}</span>
                <Link to="/settings" search={{ tab: "indexers" }} className="font-medium text-primary underline-offset-4 hover:underline">
                  {t("indexersMissing.manageLink")}
                </Link>
              </span>
            </div>
          </div>
        </div>

        <SourceFilterFields
          filters={searchFilters}
          onChange={setSearchFilters}
          metadata={searchMetadata}
          missingFrom={selectedFrom(instances, failedInstanceIds).map(instance => instance.name)}
          disabled={selection === "none"}
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <SourceTagsField
            suggestions={[{ label: t("rules.tagging.tagSeededSearch"), value: "seeded-search" }]}
            selected={seededSearchTags}
            onChange={setSeededSearchTags}
            placeholder={t("rules.tagging.selectSeededTags")}
            help={t("rules.tagging.seededTagsDescription")}
          />
          <AutoResumeSwitch
            skip={skipAutoResume}
            onSkipChange={setSkipAutoResume}
            help={t("rules.postInjection.seededSearchDescription")}
          />
        </div>

        <Disclosure
          title={t("scan.advanced")}
          summary={seededSearchRedOpsOnly ? t("scan.advancedSummaryNoInterval", { cooldown: searchCooldownMinutes }) : t("scan.advancedSummary", { interval: searchIntervalSeconds, cooldown: searchCooldownMinutes })}
          forceOpen={Boolean(validationErrors.searchIntervalSeconds || validationErrors.searchCooldownMinutes)}
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {!seededSearchRedOpsOnly && (
              <div className="space-y-2">
                <Field
                  label={t("scan.intervalLabel")}
                  help={t("scan.waitTimeDescription", { min: MIN_SEEDED_SEARCH_INTERVAL_SECONDS })}
                  error={validationErrors.searchIntervalSeconds || undefined}
                >
                  {control => (
                    <Input
                      {...control}
                      type="number"
                      min={MIN_SEEDED_SEARCH_INTERVAL_SECONDS}
                      value={searchIntervalSeconds}
                      onChange={event => {
                        setSearchIntervalSeconds(Number(event.target.value) || MIN_SEEDED_SEARCH_INTERVAL_SECONDS)
                        if (validationErrors.searchIntervalSeconds) {
                          setValidationErrors(prev => ({ ...prev, searchIntervalSeconds: "" }))
                        }
                      }}
                    />
                  )}
                </Field>
                <div className="flex flex-wrap gap-2">
                  {seededSearchIntervalPresets.map(seconds => (
                    <Button
                      key={seconds}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSearchIntervalSeconds(seconds)}
                    >
                      {seconds}s
                    </Button>
                  ))}
                </div>
              </div>
            )}
            <Field
              label={t("scan.cooldownLabel")}
              help={t("scan.cooldownDescription", { min: MIN_SEEDED_SEARCH_COOLDOWN_MINUTES })}
              error={validationErrors.searchCooldownMinutes || undefined}
            >
              {control => (
                <Input
                  {...control}
                  type="number"
                  min={MIN_SEEDED_SEARCH_COOLDOWN_MINUTES}
                  value={searchCooldownMinutes}
                  onChange={event => {
                    setSearchCooldownMinutes(Number(event.target.value) || MIN_SEEDED_SEARCH_COOLDOWN_MINUTES)
                    if (validationErrors.searchCooldownMinutes) {
                      setValidationErrors(prev => ({ ...prev, searchCooldownMinutes: "" }))
                    }
                  }}
                />
              )}
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <SwitchRow
              label={t("scan.skipIndividualEpisodesLabel")}
              help={t("scan.skipIndividualEpisodesDescription")}
              description={skipIndividualEpisodes && settings.seasonPackAutomationEnabled === false && t("scan.skipIndividualEpisodesAutomationOff")}
              checked={skipIndividualEpisodes}
              onCheckedChange={value => setSkipIndividualEpisodes(!!value)}
            />
            <Field label={t("scan.maxAddedAgeLabel")} help={t("scan.maxAddedAgeDescription")}>
              {control => (
                <Input
                  {...control}
                  type="number"
                  min={0}
                  value={maxAddedAgeDays}
                  onChange={event => setMaxAddedAgeDays(parseNonNegativeInt(event.target.value))}
                />
              )}
            </Field>
          </div>
        </Disclosure>

        <Separator />

        <div className="space-y-4">
          <SwitchRow
            label={t("scan.schedule.enableLabel")}
            help={t("scan.schedule.enableHelp")}
            checked={scheduleEnabled}
            onCheckedChange={value => setScheduleEnabled(!!value)}
          />
          {searchSettings.scheduleEnabled && <LibraryScheduleAlert savedSelection={savedSelection} />}
          {scheduleEnabled && (
            <div className="grid gap-4 md:grid-cols-3">
              <ScheduleNumberField
                label={t("scan.schedule.intervalLabel")}
                help={t("scan.schedule.intervalHelp")}
                value={scheduleIntervalHours}
                onChange={setScheduleIntervalHours}
                error={validationErrors.scheduleIntervalHours}
              />
              <ScheduleNumberField
                label={t("scan.schedule.maxSearchesLabel")}
                help={t("scan.schedule.maxSearchesHelp")}
                value={scheduleMaxSearches}
                onChange={setScheduleMaxSearches}
                error={validationErrors.scheduleMaxSearches}
              />
              <ScheduleNumberField
                label={t("scan.schedule.maxAgeLabel")}
                help={t("scan.schedule.maxAgeHelp")}
                value={scheduleMaxAgeDays}
                onChange={setScheduleMaxAgeDays}
                error={validationErrors.scheduleMaxAgeDays}
              />
            </div>
          )}
        </div>

        <Separator />

        <LibraryRunHistory instances={instances} />
      </CardContent>
      <RunFooter
        state={runState}
        runLabel={t("scan.startRun")}
        runIcon={<Rocket className="mr-2 h-4 w-4" />}
        runPending={startSearchRunMutation.isPending}
        runHelp={t("scan.startRunHelp")}
        onRun={handleStartSearchRun}
        onCancel={() => cancelSearchRunMutation.mutate()}
        cancelDialog={{ title: t("scan.cancelDialog.title"), description: t("scan.cancelDialog.description") }}
        options={
          <>
            {searchSettings.scheduleEnabled && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className={cn("inline-flex", (searchRunning || savedSelection !== "ready") && "cursor-not-allowed")}>
                    <Button
                      variant="outline"
                      className="min-h-11 md:min-h-9"
                      onClick={() => runScheduleNowMutation.mutate()}
                      pending={runScheduleNowMutation.isPending}
                      disabled={searchRunning || saveMutation.isPending || savedSelection !== "ready"}
                    >
                      <CalendarClock className="mr-2 h-4 w-4" />
                      {t("scan.schedule.runNow")}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent align="start" className="max-w-xs text-xs">
                  {runScheduleNowHelp}
                </TooltipContent>
              </Tooltip>
            )}
            {searchSettings.scheduleEnabled && dirty && savedSelection === "ready" && (
              <span className="basis-full text-xs text-muted-foreground">{t("scan.schedule.runNowSaved", { instances: instanceNames(savedInstances) })}</span>
            )}
            {savedSelection === "ready" && searchStatus?.nextScheduledRunAt && <NextScheduledRun at={searchStatus.nextScheduledRunAt} running={searchRunning} />}
          </>
        }
      >
        <div className="flex flex-wrap items-center justify-end gap-3 xl:shrink-0 xl:flex-nowrap">
          {dirty && <UnsavedMark />}
          <Button className="min-h-11 md:min-h-9" onClick={handleSave} pending={saveMutation.isPending}>
            {t("rules.saveChanges")}
          </Button>
        </div>
      </RunFooter>
    </Card>
  )
}

interface ScheduleNumberFieldProps {
  label: string
  help: string
  value: number
  onChange: (value: number) => void
  error?: string
}

function ScheduleNumberField({ label, help, value, onChange, error }: ScheduleNumberFieldProps) {
  return (
    <Field label={label} help={help} error={error || undefined}>
      {control => (
        <Input
          {...control}
          type="number"
          min={MIN_SCHEDULE_VALUE}
          value={value}
          onChange={event => onChange(parseNonNegativeInt(event.target.value))}
        />
      )}
    </Field>
  )
}

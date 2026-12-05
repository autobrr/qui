/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Disclosure } from "@/components/cross-seed/Disclosure"
import { LibraryRunStatus } from "@/components/cross-seed/LibraryRunStatus"
import { RunFooter } from "@/components/cross-seed/RunFooter"
import { AutoResumeSwitch, SourceFilterFields, SourceTagsField } from "@/components/cross-seed/SourceCardFields"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { UnsavedMark } from "@/components/cross-seed/UnsavedMark"
import { ListPlaceholder } from "@/components/kit/Placeholder"
import { Section } from "@/components/kit/Section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect } from "@/components/ui/multi-select"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import {
  CROSS_SEED_SEARCH_SETTINGS_KEY,
  CROSS_SEED_SETTINGS_KEY,
  CROSS_SEED_STATUS_KEY,
  useActiveInstances,
  useAggregatedInstanceMetadata,
  useCrossSeedSearchSettings,
  useCrossSeedSearchStatus,
  settingsWithPatch,
  useFormatDateValue,
  useMissingIndexersToast
} from "@/hooks/useCrossSeedSettings"
import { APIError, api } from "@/lib/api"
import { crossSeedRouteText, normalizeStringList, parseNonNegativeInt, searchRunEta } from "@/lib/cross-seed-utils"
import { patchCache } from "@/lib/optimistic"
import { cn, formatCount } from "@/lib/utils"
import { useIncognito } from "@/lib/incognito"
import { libraryRunState } from "@/lib/run-state"
import { redOpsOnlyPick, redOpsPickWithoutKey, sitePickChange, sitePickForSave, sitePickSelected, useSitePickOptions } from "@/lib/site-pick"
import type {
  CrossSeedGazelleLookupReason,
  CrossSeedGazelleSiteSummary,
  CrossSeedAutomationSettings,
  CrossSeedSearchFilters,
  CrossSeedSearchResult,
  CrossSeedAutomationSettingsPatch,
  CrossSeedSearchSettings,
  CrossSeedSearchSettingsPatch,
  Instance
} from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CalendarClock, CheckCircle2, ChevronDown, Clock, History, Loader2, Rocket, XCircle } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const MIN_SEEDED_SEARCH_INTERVAL_SECONDS = 60
const MIN_SEEDED_SEARCH_COOLDOWN_MINUTES = 720
const MIN_SCHEDULE_VALUE = 1

const gazelleReasonKeys: Partial<Record<CrossSeedGazelleLookupReason, string>> = {
  cooldown: "scan.gazelleSummary.reasons.cooldown",
  source_site: "scan.gazelleSummary.reasons.sourceSite",
  already_seeded: "scan.gazelleSummary.reasons.alreadySeeded",
  not_music: "scan.gazelleSummary.reasons.notMusic",
}

function GazelleRunSummary({ summary }: { summary: CrossSeedGazelleSiteSummary[] }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const sites = summary.map(site => {
    const notAsked = Object.entries(site.notAsked ?? {}) as Array<[CrossSeedGazelleLookupReason, number]>
    const notAskedTotal = notAsked.reduce((total, [, count]) => total + count, 0)
    const reasons = notAsked
      .map(([reason, count]) => t("scan.gazelleSummary.reasonCount", { count, reason: t(gazelleReasonKeys[reason] ?? "scan.gazelleSummary.reasons.other") }))
      .join(", ")
    const counts = t("scan.gazelleSummary.site", { name: incognito.tracker(site.name), asked: formatCount(site.asked), matched: formatCount(site.matched), failed: formatCount(site.failed) })
    return notAskedTotal > 0 ? t("scan.gazelleSummary.siteWithNotAsked", { counts, notAsked: formatCount(notAskedTotal), reasons }) : counts
  })
  return <p className="px-2 pt-0.5 text-[11px] text-muted-foreground">{t("scan.gazelleSummary.line", { sites: sites.join("; ") })}</p>
}

function RunFiltersLine({ filters }: { filters: CrossSeedSearchFilters }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const describe = (categories?: string[] | null, tags?: string[] | null) => [
    ...(categories?.length ? [t("scan.runFilters.categories", { list: categories.map(incognito.category).join(", ") })] : []),
    ...(tags?.length ? [t("scan.runFilters.tags", { list: tags.map(incognito.tag).join(", ") })] : []),
  ].join("; ")
  const include = describe(filters.categories, filters.tags)
  const exclude = describe(filters.excludeCategories, filters.excludeTags)
  if (!include && !exclude) return null
  return (
    <p className="flex flex-wrap gap-x-4 px-2 pt-0.5 text-[11px] text-muted-foreground">
      {include && <span>{t("scan.runFilters.include", { filters: include })}</span>}
      {exclude && <span>{t("scan.runFilters.exclude", { filters: exclude })}</span>}
    </p>
  )
}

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

function libraryForm(searchSettings: CrossSeedSearchSettings, settings: CrossSeedAutomationSettings, instances: Instance[]) {
  return {
    searchInstanceId: searchSettings.instanceId ?? instances[0]?.id ?? null,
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
  const { searchInstanceId, searchFilters, searchSitePick, searchIntervalSeconds, searchCooldownMinutes, seededSearchTags, skipAutoResume, skipIndividualEpisodes, maxAddedAgeDays, scheduleEnabled, scheduleIntervalHours, scheduleMaxSearches, scheduleMaxAgeDays } = form
  const setField = <K extends keyof LibraryForm>(key: K) => (value: LibraryForm[K]) => setForm(current => ({ ...current, [key]: value }))
  const setSearchInstanceId = setField("searchInstanceId")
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
  const dirty = !sameForm(form, libraryForm(searchSettings, settings, instances))
  useUnsavedMark(unsavedRef, dirty)
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const [searchResultsOpen, setSearchResultsOpen] = useState(false)

  const { data: searchStatus, refetch: refetchSearchStatus } = useCrossSeedSearchStatus()

  const searchRunsRefetchInterval =
    searchStatus?.running && searchStatus.run?.instanceId === searchInstanceId ? 5_000 : false

  const { data: searchRuns, isLoading: searchRunsLoading, refetch: refetchSearchRuns } = useQuery({
    queryKey: ["cross-seed", "search-runs", searchInstanceId],
    queryFn: () => searchInstanceId ? api.listCrossSeedSearchRuns(searchInstanceId, { limit: 10 }) : Promise.resolve([]),
    enabled: !!searchInstanceId,
    refetchInterval: searchRunsRefetchInterval,
  })

  const searchInstanceIds = useMemo(() => searchInstanceId ? [searchInstanceId] : [], [searchInstanceId])
  const { data: searchMetadata } = useAggregatedInstanceMetadata(searchInstanceIds)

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
    mutationFn: (payload: Parameters<typeof api.startCrossSeedSearchRun>[0]) => api.startCrossSeedSearchRun(payload),
    onSuccess: () => {
      toast.success(t("toast.searchRunStarted"))
      refetchSearchStatus()
      refetchSearchRuns()
    },
    onError: (error: Error) => {
      if (handleIndexerError(error, t("scan.searchNeedsTorznabUnlessGazelle"))) {
        return
      }
      toast.error(incognito.reason(error.message))
    },
  })

  const runScheduleNowMutation = useMutation({
    mutationFn: () => api.runCrossSeedSearchScheduleNow(),
    onSuccess: () => {
      toast.success(t("scan.schedule.runStarted"))
      void refetchSearchStatus()
      void refetchSearchRuns()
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
      refetchSearchStatus()
      refetchSearchRuns()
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
    hasInstance: Boolean(searchInstanceId),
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
  const seededSearchIndexerPlaceholder = t(seededSearchHasOptions ? "scan.indexers.placeholderAllEnabled" : "scan.indexers.placeholderNoTorznabConfigured")

  const seededSearchIndexerHelpText = (() => {
    const count = seededSearchSelected.length
    if (!seededSearchHasOptions) return t("scan.indexers.helpNoTorznabConfigured")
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
      errors.searchIntervalSeconds = t("validation.minIntervalSeconds", { min: formatCount(MIN_SEEDED_SEARCH_INTERVAL_SECONDS) })
    }
    if (searchCooldownMinutes < MIN_SEEDED_SEARCH_COOLDOWN_MINUTES) {
      errors.searchCooldownMinutes = t("validation.minCooldown", { min: formatCount(MIN_SEEDED_SEARCH_COOLDOWN_MINUTES) })
    }
    if (withSchedule) {
      const scheduleFields = { scheduleIntervalHours, scheduleMaxSearches, scheduleMaxAgeDays }
      for (const [field, value] of Object.entries(scheduleFields)) {
        if (value < MIN_SCHEDULE_VALUE) errors[field] = t("validation.atLeast", { min: formatCount(MIN_SCHEDULE_VALUE) })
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
        instanceId: searchInstanceId,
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

    if (!searchInstanceId) {
      toast.error(t("toast.selectInstanceToRun"))
      return
    }

    if (!validate(false)) return

    startSearchRunMutation.mutate({
      instanceId: searchInstanceId,
      ...searchFilters,
      intervalSeconds: searchIntervalSeconds,
      ...seededSearchPick,
      cooldownMinutes: searchCooldownMinutes,
      skipIndividualEpisodes,
      maxAddedAgeDays,
    })
  }

  const searchRunStats = useMemo(() => {
    if (!searchRuns || searchRuns.length === 0) {
      return { totalAdded: 0, totalFailed: 0, totalRuns: 0 }
    }
    return {
      totalAdded: searchRuns.reduce((sum, run) => sum + run.crossSeedsAdded, 0),
      totalFailed: searchRuns.reduce((sum, run) => sum + run.torrentsFailed, 0),
      totalRuns: searchRuns.length,
    }
  }, [searchRuns])

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("scan.title")}</CardTitle>
        <CardDescription>{t("scan.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {activeSearchRun && <LibraryRunStatus run={activeSearchRun} status={searchStatus} running={searchRunning} eta={runEta} />}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <Label>{t("scan.sourceInstance")}</Label>
            <Select
              value={searchInstanceId ? String(searchInstanceId) : ""}
              onValueChange={(value) => setSearchInstanceId(Number(value))}
              disabled={!instances.length}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={t("scan.selectAnInstance")} />
              </SelectTrigger>
              <SelectContent>
                {instances.map(instance => (
                  <SelectItem key={instance.id} value={String(instance.id)}>
                    {instance.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!instances.length && (
              <p className="text-xs text-muted-foreground">{t("scan.addInstanceToSearch")}</p>
            )}
          </div>

          <div className="space-y-3">
            <Label>
              {gazelleSavedConfigured ? t("scan.indexersAndRedOps") : t("scan.torznabIndexers")}
            </Label>
            <MultiSelect
              options={seededSearchOptions}
              selected={seededSearchSelected}
              onChange={values => setSearchSitePick(sitePickChange(searchSitePick, values, seededSearchOptions, sitePick.sites))}
              placeholder={seededSearchIndexerPlaceholder}
              disabled={!seededSearchHasOptions || !sitePick.loaded}
            />
            <p className="text-xs text-muted-foreground">
              {seededSearchIndexerHelpText}
            </p>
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
          disabled={!searchInstanceId}
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <SourceTagsField
            id="seeded-search-tags"
            suggestions={[{ label: t("rules.tagging.tagSeededSearch"), value: "seeded-search" }]}
            selected={seededSearchTags}
            onChange={setSeededSearchTags}
            placeholder={t("rules.tagging.selectSeededTags")}
            help={t("rules.tagging.seededTagsDescription")}
          />
          <AutoResumeSwitch
            id="auto-resume-seeded-search"
            skip={skipAutoResume}
            onSkipChange={setSkipAutoResume}
            help={t("rules.postInjection.seededSearchDescription")}
          />
        </div>

        <Disclosure
          title={t("scan.advanced")}
          summary={seededSearchRedOpsOnly ? t("scan.advancedSummaryNoInterval", { cooldown: formatCount(searchCooldownMinutes) }) : t("scan.advancedSummary", { interval: formatCount(searchIntervalSeconds), cooldown: formatCount(searchCooldownMinutes) })}
          forceOpen={Boolean(validationErrors.searchIntervalSeconds || validationErrors.searchCooldownMinutes)}
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {!seededSearchRedOpsOnly && (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="search-interval">{t("scan.intervalLabel")}</Label>
                  <FieldHelp>{t("scan.waitTimeDescription", { min: formatCount(MIN_SEEDED_SEARCH_INTERVAL_SECONDS) })}</FieldHelp>
                </div>
                <Input
                  id="search-interval"
                  type="number"
                  min={MIN_SEEDED_SEARCH_INTERVAL_SECONDS}
                  value={searchIntervalSeconds}
                  onChange={event => {
                    setSearchIntervalSeconds(Number(event.target.value) || MIN_SEEDED_SEARCH_INTERVAL_SECONDS)
                    if (validationErrors.searchIntervalSeconds) {
                      setValidationErrors(prev => ({ ...prev, searchIntervalSeconds: "" }))
                    }
                  }}
                  className={validationErrors.searchIntervalSeconds ? "border-destructive" : ""}
                />
                {validationErrors.searchIntervalSeconds && (
                  <p className="text-sm text-destructive">{validationErrors.searchIntervalSeconds}</p>
                )}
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
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="search-cooldown">{t("scan.cooldownLabel")}</Label>
                <FieldHelp>{t("scan.cooldownDescription", { min: formatCount(MIN_SEEDED_SEARCH_COOLDOWN_MINUTES) })}</FieldHelp>
              </div>
              <Input
                id="search-cooldown"
                type="number"
                min={MIN_SEEDED_SEARCH_COOLDOWN_MINUTES}
                value={searchCooldownMinutes}
                onChange={event => {
                  setSearchCooldownMinutes(Number(event.target.value) || MIN_SEEDED_SEARCH_COOLDOWN_MINUTES)
                  if (validationErrors.searchCooldownMinutes) {
                    setValidationErrors(prev => ({ ...prev, searchCooldownMinutes: "" }))
                  }
                }}
                className={validationErrors.searchCooldownMinutes ? "border-destructive" : ""}
              />
              {validationErrors.searchCooldownMinutes && (
                <p className="text-sm text-destructive">{validationErrors.searchCooldownMinutes}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="skip-individual-episodes">{t("scan.skipIndividualEpisodesLabel")}</Label>
                  <FieldHelp>{t("scan.skipIndividualEpisodesDescription")}</FieldHelp>
                </div>
                {skipIndividualEpisodes && settings.seasonPackAutomationEnabled === false && (
                  <p className="text-xs text-muted-foreground">{t("scan.skipIndividualEpisodesAutomationOff")}</p>
                )}
              </div>
              <Switch
                id="skip-individual-episodes"
                checked={skipIndividualEpisodes}
                onCheckedChange={value => setSkipIndividualEpisodes(!!value)}
              />
            </div>
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="max-added-age-days">{t("scan.maxAddedAgeLabel")}</Label>
                <FieldHelp>{t("scan.maxAddedAgeDescription")}</FieldHelp>
              </div>
              <Input
                id="max-added-age-days"
                type="number"
                min={0}
                value={maxAddedAgeDays}
                onChange={event => setMaxAddedAgeDays(parseNonNegativeInt(event.target.value))}
              />
            </div>
          </div>
        </Disclosure>

        <Separator />

        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="library-schedule-enabled">{t("scan.schedule.enableLabel")}</Label>
              <FieldHelp>{t("scan.schedule.enableHelp")}</FieldHelp>
            </div>
            <Switch id="library-schedule-enabled" checked={scheduleEnabled} onCheckedChange={value => setScheduleEnabled(!!value)} />
          </div>
          {scheduleEnabled && (
            <div className="grid gap-4 md:grid-cols-3">
              <ScheduleNumberField
                id="library-schedule-interval-hours"
                label={t("scan.schedule.intervalLabel")}
                help={t("scan.schedule.intervalHelp")}
                value={scheduleIntervalHours}
                onChange={setScheduleIntervalHours}
                error={validationErrors.scheduleIntervalHours}
              />
              <ScheduleNumberField
                id="library-schedule-max-searches"
                label={t("scan.schedule.maxSearchesLabel")}
                help={t("scan.schedule.maxSearchesHelp")}
                value={scheduleMaxSearches}
                onChange={setScheduleMaxSearches}
                error={validationErrors.scheduleMaxSearches}
              />
              <ScheduleNumberField
                id="library-schedule-max-age-days"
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

        <Collapsible open={searchResultsOpen} onOpenChange={setSearchResultsOpen}>
          <div className="rounded-xl border bg-card text-card-foreground shadow-sm">
            <CollapsibleTrigger className="flex w-full items-center justify-between px-4 py-4 hover:cursor-pointer text-left hover:bg-muted/50 transition-colors rounded-xl">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">{t("scan.recentRuns")}</span>
                {searchRunsLoading ? (
                  <Skeleton className="h-4 w-24" />
                ) : searchRunStats.totalRuns > 0 ? (
                  <Badge variant="secondary">
                    {searchRunStats.totalFailed > 0? t("scan.runSummaryWithFailures", { count: searchRunStats.totalRuns, added: formatCount(searchRunStats.totalAdded), failed: formatCount(searchRunStats.totalFailed) }): t("scan.runSummary", { count: searchRunStats.totalRuns, added: formatCount(searchRunStats.totalAdded) })}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">{t("scan.noRunsYet")}</span>
                )}
              </div>
              <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${searchResultsOpen ? "rotate-180" : ""}`} />
            </CollapsibleTrigger>

            <CollapsibleContent>
              <div className="px-4 pb-3 space-y-2">
                {searchRunsLoading ? (
                  <ListPlaceholder rows={3} />
                ) : searchRuns && searchRuns.length > 0 ? (
                  <div className="space-y-1">
                    {searchRuns.map(run => {
                      const sourceName = instances.find(instance => instance.id === run.instanceId)?.name ?? String(run.instanceId)
                      const routeLabel = (result: CrossSeedSearchResult) => {
                        if (!result.crossSeedInstanceName) return null
                        const text = crossSeedRouteText(t, sourceName, result.crossSeedInstanceName, result.status === "added")
                        return <TruncatedText className="min-w-0 text-muted-foreground/80">{text}</TruncatedText>
                      }
                      const successResults = run.results?.filter(r => r.status === "added") ?? []
                      const failedResults = run.results?.filter(r => r.status === "failed") ?? []
                      const skippedResults = run.results?.filter(r => r.status === "skipped") ?? []
                      const hasResults = (run.results?.length ?? 0) > 0
                      return (
                        <Collapsible key={run.id}>
                          <CollapsibleTrigger asChild disabled={!hasResults}>
                            <div className={`flex items-center justify-between gap-2 p-2 rounded bg-muted/30 text-sm ${hasResults ? "hover:bg-muted/50 cursor-pointer" : ""}`}>
                              <div className="flex items-center gap-2 min-w-0">
                                {run.status === "success" && <CheckCircle2 className="h-3 w-3 text-primary shrink-0" />}
                                {run.status === "running" && <Loader2 className="h-3 w-3 animate-spin text-info shrink-0" />}
                                {run.status === "failed" && <XCircle className="h-3 w-3 text-destructive shrink-0" />}
                                {run.status === "canceled" && <Clock className="h-3 w-3 text-muted-foreground shrink-0" />}
                                <Badge variant="outline" size="sm" className="shrink-0">
                                  {run.kind === "scheduled" ? t("scan.runKind.scheduled") : t("scan.runKind.manual")}
                                </Badge>
                                <span className="text-xs text-muted-foreground">
                                  {t("scan.torrentsCount", { count: run.totalTorrents, total: run.status === "running" ? `${formatCount(run.processed)}/${formatCount(run.totalTorrents)}` : formatCount(run.totalTorrents) })}
                                </span>
                                {run.errorMessage && (
                                  <TruncatedText className="min-w-0 text-xs text-muted-foreground">
                                    {t("scan.runError", { message: incognito.reason(run.errorMessage) })}
                                  </TruncatedText>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <Badge variant="secondary">{t("scan.crossSeedsAddedBadge", { count: run.crossSeedsAdded })}</Badge>
                                {run.torrentsFailed > 0 && (
                                  <Badge variant="destructive">{t("scan.failedCount", { count: run.torrentsFailed })}</Badge>
                                )}
                                <span className="text-xs text-muted-foreground">{formatDateValue(run.startedAt)}</span>
                                {hasResults && <ChevronDown className="h-3 w-3 text-muted-foreground" />}
                              </div>
                            </div>
                          </CollapsibleTrigger>
                          {(run.waitingTorrents ?? 0) > 0 && (
                            <p className="px-2 pt-0.5 text-[11px] text-muted-foreground">
                              {t("scan.stoppedAtLimit", { limit: formatCount(run.searchLimit ?? 0), count: run.waitingTorrents, waiting: formatCount(run.waitingTorrents ?? 0) })}
                            </p>
                          )}
                          <RunFiltersLine filters={run.filters} />
                          {run.gazelleSummary && run.gazelleSummary.length > 0 && <GazelleRunSummary summary={run.gazelleSummary} />}
                          {hasResults && (
                            <CollapsibleContent>
                              <div className="pl-5 pr-2 py-2 space-y-1 border-l-2 border-muted ml-1.5 mt-1 max-h-48 overflow-y-auto">
                                {successResults.map((result, i) => (
                                  <div key={`success-${result.torrentHash}-${i}`} className="flex items-center gap-2 text-xs">
                                    <Badge variant="default" size="sm" className="shrink-0 w-24 justify-center"><TruncatedText>{result.indexerName ? incognito.tracker(result.indexerName) : t("common:status.unknown")}</TruncatedText></Badge>
                                    <TruncatedText className="min-w-0 text-muted-foreground">{incognito.torrentName({ hash: result.torrentHash, name: result.torrentName })}</TruncatedText>
                                    {routeLabel(result)}
                                  </div>
                                ))}
                                {successResults.length === 0 && failedResults.length === 0 && skippedResults.length === 0 && run.results && run.results.length > 0 && (
                                  <span className="text-xs text-muted-foreground">{t("scan.noResultsWithDetails")}</span>
                                )}
                                {skippedResults.length > 0 && (
                                  <div className="mt-2 pt-2 border-t border-border/50 space-y-1">
                                    <span className="text-10 text-muted-foreground font-medium">{t("scan.skippedLabel")}</span>
                                    {skippedResults.map((result, i) => (
                                      <div key={`skipped-${result.torrentHash}-${i}`} className="flex flex-col gap-0.5 text-xs">
                                        <div className="flex items-center gap-2">
                                          <Badge variant="secondary" size="sm" className="shrink-0 w-24 justify-center"><TruncatedText>{result.indexerName ? incognito.tracker(result.indexerName) : t("common:status.unknown")}</TruncatedText></Badge>
                                          <TruncatedText className="min-w-0 text-muted-foreground">{incognito.torrentName({ hash: result.torrentHash, name: result.torrentName })}</TruncatedText>
                                          {routeLabel(result)}
                                        </div>
                                        {result.message && (
                                          <span className="text-muted-foreground/70 pl-[104px] text-10">{incognito.reason(result.message)}</span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {failedResults.length > 0 && (
                                  <div className="mt-2 pt-2 border-t border-border/50 space-y-1">
                                    <span className="text-10 text-muted-foreground font-medium">{t("scan.failed")}</span>
                                    {failedResults.map((result, i) => (
                                      <div key={`failed-${result.torrentHash}-${i}`} className="flex flex-col gap-0.5 text-xs">
                                        <div className="flex items-center gap-2">
                                          <Badge variant="destructive" size="sm" className="shrink-0 w-24 justify-center"><TruncatedText>{result.indexerName ? incognito.tracker(result.indexerName) : t("common:status.unknown")}</TruncatedText></Badge>
                                          <TruncatedText className="min-w-0 text-muted-foreground">{incognito.torrentName({ hash: result.torrentHash, name: result.torrentName })}</TruncatedText>
                                          {routeLabel(result)}
                                        </div>
                                        <span className="text-muted-foreground/70 pl-[104px] text-10">{result.message ? incognito.reason(result.message) : t("scan.noMessageProvided")}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </CollapsibleContent>
                          )}
                        </Collapsible>
                      )
                    })}
                  </div>
                ) : (
                  <div className="text-center py-2 text-xs text-muted-foreground">
                    {t("scan.noSearchRunsRecorded")}
                  </div>
                )}
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>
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
                  <span className={cn("inline-flex", searchRunning && "cursor-not-allowed")}>
                    <Button
                      variant="outline"
                      className="min-h-11 md:min-h-9"
                      onClick={() => runScheduleNowMutation.mutate()}
                      pending={runScheduleNowMutation.isPending}
                      disabled={searchRunning || saveMutation.isPending}
                    >
                      <CalendarClock className="mr-2 h-4 w-4" />
                      {t("scan.schedule.runNow")}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent align="start" className="max-w-xs text-xs">
                  {t(searchRunning ? "scan.schedule.runNowBusy" : "scan.schedule.runNowHelp")}
                </TooltipContent>
              </Tooltip>
            )}
            {searchStatus?.nextScheduledRunAt && <NextScheduledRun at={searchStatus.nextScheduledRunAt} running={searchRunning} />}
          </>
        }
      >
        <div className="flex flex-wrap items-center justify-end gap-3">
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
  id: string
  label: string
  help: string
  value: number
  onChange: (value: number) => void
  error?: string
}

function ScheduleNumberField({ id, label, help, value, onChange, error }: ScheduleNumberFieldProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <FieldHelp>{help}</FieldHelp>
      </div>
      <Input
        id={id}
        type="number"
        min={MIN_SCHEDULE_VALUE}
        value={value}
        onChange={event => onChange(parseNonNegativeInt(event.target.value))}
        className={error ? "border-destructive" : ""}
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Disclosure } from "@/components/cross-seed/Disclosure"
import { SeasonPackCategoryRulesEditor } from "@/components/cross-seed/SeasonPackCategoryRulesEditor"
import { SeasonPackRunsPanel } from "@/components/cross-seed/SeasonPackRunsPanel"
import { SourceTagsField } from "@/components/cross-seed/SourceCardFields"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { TabSaveFooter } from "@/components/cross-seed/UnsavedMark"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect } from "@/components/ui/multi-select"
import { Switch } from "@/components/ui/switch"
import {
  useActiveInstances,
  useAggregatedInstanceMetadata,
  useFormatDateValue,
  usePatchCrossSeedSettings,
  seasonPackRunsQuery
} from "@/hooks/useCrossSeedSettings"
import { buildCategorySelectOptions } from "@/lib/category-utils"
import { changedSecret } from "@/lib/cross-seed-utils"
import type { CrossSeedAutomationSettings, SeasonPackCategoryRule } from "@/types"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

interface SeasonPackFormState {
  seasonPackEnabled: boolean
  seasonPackAutomationEnabled: boolean
  seasonPackSkipRepackCompare: boolean
  seasonPackSimplifyHdrCompare: boolean
  seasonPackSimplifyWebCompare: boolean
  seasonPackSkipYearCompare: boolean
  seasonPackCoverageThreshold: number
  seasonPackTags: string[]
  seasonPackCategory: string
  seasonPackCategoryRules: SeasonPackCategoryRule[]
  seasonPackTvdbApiKey: string
  seasonPackTvdbPin: string
}

function seedSeasonPackForm(settings: CrossSeedAutomationSettings): SeasonPackFormState {
  return {
    seasonPackEnabled: settings.seasonPackEnabled,
    seasonPackAutomationEnabled: settings.seasonPackAutomationEnabled,
    seasonPackSkipRepackCompare: settings.seasonPackSkipRepackCompare,
    seasonPackSimplifyHdrCompare: settings.seasonPackSimplifyHdrCompare,
    seasonPackSimplifyWebCompare: settings.seasonPackSimplifyWebCompare,
    seasonPackSkipYearCompare: settings.seasonPackSkipYearCompare,
    seasonPackCoverageThreshold: settings.seasonPackCoverageThreshold,
    seasonPackTags: settings.seasonPackTags,
    seasonPackCategory: settings.seasonPackCategory,
    seasonPackCategoryRules: settings.seasonPackCategoryRules ?? [],
    seasonPackTvdbApiKey: settings.seasonPackTvdbApiKey ?? "",
    seasonPackTvdbPin: settings.seasonPackTvdbPin ?? "",
  }
}

function savedSecret(current: string, sent: string, saved: string | undefined): string {
  return current === sent ? saved ?? "" : current
}

export function SeasonPacksTab({ settings, unsavedRef }: { settings: CrossSeedAutomationSettings; unsavedRef?: UnsavedRef }) {
  const { t } = useTranslation("crossseed")
  const formatDateValue = useFormatDateValue()
  const patchSettings = usePatchCrossSeedSettings()
  const { activeInstanceIds } = useActiveInstances()
  const { data: metadata } = useAggregatedInstanceMetadata(activeInstanceIds)

  const [form, setForm] = useState<SeasonPackFormState>(() => seedSeasonPackForm(settings))
  const dirty = !sameForm(form, seedSeasonPackForm(settings))
  useUnsavedMark(unsavedRef, dirty)

  const {
    data: seasonPackRuns = [],
    isLoading: seasonPackRunsLoading,
    error: seasonPackRunsError,
    refetch: refetchSeasonPackRuns,
  } = useQuery(seasonPackRunsQuery)
  const refreshSeasonPackRuns = useMutation({ mutationFn: () => refetchSeasonPackRuns(), networkMode: "always" })

  const fallbackCategorySelectOptions = useMemo(
    () => buildCategorySelectOptions(metadata?.categories ?? {}, form.seasonPackCategory ? [form.seasonPackCategory] : []),
    [form.seasonPackCategory, metadata?.categories]
  )

  const inactive = !form.seasonPackEnabled && !form.seasonPackAutomationEnabled
  const relaxedCount = [form.seasonPackSkipRepackCompare, form.seasonPackSimplifyHdrCompare, form.seasonPackSimplifyWebCompare, form.seasonPackSkipYearCompare].filter(Boolean).length

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("rules.seasonPack.title")}</CardTitle>
          <CardDescription>{t("rules.seasonPack.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="season-pack-enabled">{t("rules.seasonPack.enable")}</Label>
              <FieldHelp>{t("rules.seasonPack.enableDescription")}</FieldHelp>
            </div>
            <Switch
              id="season-pack-enabled"
              checked={form.seasonPackEnabled}
              onCheckedChange={value => setForm(prev => ({ ...prev, seasonPackEnabled: !!value }))}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="season-pack-automation-enabled">{t("rules.seasonPack.enableAutomation")}</Label>
              <FieldHelp>{t("rules.seasonPack.enableAutomationDescription")}</FieldHelp>
            </div>
            <Switch
              id="season-pack-automation-enabled"
              checked={form.seasonPackAutomationEnabled}
              onCheckedChange={value => setForm(prev => ({ ...prev, seasonPackAutomationEnabled: !!value }))}
            />
          </div>
          {inactive ? (
            <p className="pt-3 border-t border-border/50 text-sm text-muted-foreground">{t("rules.seasonPack.offHint")}</p>
          ) : (
            <>
              <div className="space-y-2 pt-3 border-t border-border/50">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="season-pack-threshold">{t("rules.seasonPack.coverageThreshold")}</Label>
                  <FieldHelp>{t("rules.seasonPack.coverageThresholdDescription")}</FieldHelp>
                </div>
                <Input
                  id="season-pack-threshold"
                  type="number"
                  min={1}
                  max={100}
                  className="w-32"
                  value={Math.round(form.seasonPackCoverageThreshold * 100)}
                  onChange={event => {
                    const parsed = Number(event.target.value)
                    if (!Number.isNaN(parsed)) {
                      setForm(prev => ({ ...prev, seasonPackCoverageThreshold: Math.max(1, Math.min(100, parsed)) / 100 }))
                    }
                  }}
                />
              </div>

              <Disclosure
                title={t("rules.seasonPack.matchingTitle")}
                summary={relaxedCount === 0 ? t("rules.seasonPack.tolerancesNone") : t("rules.seasonPack.tolerancesRelaxed", { count: relaxedCount })}
              >
                <p className="text-xs text-muted-foreground">{t("rules.seasonPack.matchingDescription")}</p>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="season-pack-skip-repack-compare">{t("rules.seasonPack.ignoreRepackProper")}</Label>
                    <FieldHelp>{t("rules.seasonPack.ignoreRepackProperDescription")}</FieldHelp>
                  </div>
                  <Switch
                    id="season-pack-skip-repack-compare"
                    checked={form.seasonPackSkipRepackCompare}
                    onCheckedChange={value => setForm(prev => ({ ...prev, seasonPackSkipRepackCompare: !!value }))}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="season-pack-simplify-hdr-compare">{t("rules.seasonPack.simplifyHdr")}</Label>
                    <FieldHelp>{t("rules.seasonPack.simplifyHdrDescription")}</FieldHelp>
                  </div>
                  <Switch
                    id="season-pack-simplify-hdr-compare"
                    checked={form.seasonPackSimplifyHdrCompare}
                    onCheckedChange={value => setForm(prev => ({ ...prev, seasonPackSimplifyHdrCompare: !!value }))}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="season-pack-simplify-web-compare">{t("rules.seasonPack.simplifyWeb")}</Label>
                    <FieldHelp>{t("rules.seasonPack.simplifyWebDescription")}</FieldHelp>
                  </div>
                  <Switch
                    id="season-pack-simplify-web-compare"
                    checked={form.seasonPackSimplifyWebCompare}
                    onCheckedChange={value => setForm(prev => ({ ...prev, seasonPackSimplifyWebCompare: !!value }))}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="season-pack-skip-year-compare">{t("rules.seasonPack.ignoreYear")}</Label>
                    <FieldHelp>{t("rules.seasonPack.ignoreYearDescription")}</FieldHelp>
                  </div>
                  <Switch
                    id="season-pack-skip-year-compare"
                    checked={form.seasonPackSkipYearCompare}
                    onCheckedChange={value => setForm(prev => ({ ...prev, seasonPackSkipYearCompare: !!value }))}
                  />
                </div>
              </Disclosure>

              <div className="grid gap-4 md:grid-cols-2 pt-3 border-t border-border/50">
                <div className="space-y-2">
                  <Label htmlFor="season-pack-tvdb-api-key">{t("rules.seasonPack.tvdbApiKey")}</Label>
                  <Input
                    id="season-pack-tvdb-api-key"
                    type="password"
                    value={form.seasonPackTvdbApiKey}
                    onChange={event => setForm(prev => ({ ...prev, seasonPackTvdbApiKey: event.target.value }))}
                    placeholder={t("rules.seasonPack.pasteTvdbApiKey")}
                    autoComplete="off"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="season-pack-tvdb-pin">{t("rules.seasonPack.tvdbPin")}</Label>
                  <Input
                    id="season-pack-tvdb-pin"
                    type="password"
                    value={form.seasonPackTvdbPin}
                    onChange={event => setForm(prev => ({ ...prev, seasonPackTvdbPin: event.target.value }))}
                    placeholder={t("rules.seasonPack.pasteTvdbPin")}
                    autoComplete="off"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("rules.seasonPack.tvdbDescription")}
              </p>

              <div className="space-y-4 pt-3 border-t border-border/50">
                <SeasonPackCategoryRulesEditor
                  value={form.seasonPackCategoryRules}
                  onChange={rules => setForm(prev => ({ ...prev, seasonPackCategoryRules: rules }))}
                  categoryMetadata={metadata?.categories ?? {}}
                />
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="season-pack-category">{t("rules.seasonPack.categoryRouting.fallbackLabel")}</Label>
                    <FieldHelp>
                      {t("rules.seasonPack.categoryRouting.fallbackDescriptionBefore")}<code>tv-hd</code>{t("rules.seasonPack.categoryRouting.fallbackDescriptionAfter")}
                    </FieldHelp>
                  </div>
                  <MultiSelect
                    options={fallbackCategorySelectOptions}
                    selected={form.seasonPackCategory ? [form.seasonPackCategory] : []}
                    onChange={values => setForm(prev => ({ ...prev, seasonPackCategory: values[0] ?? "" }))}
                    onCreateOption={value => setForm(prev => ({ ...prev, seasonPackCategory: value }))}
                    placeholder={t("rules.categories.selectOrTypeCategory")}
                    className="max-w-sm"
                    creatable
                    single
                  />
                </div>
                <SourceTagsField
                  suggestions={[{ label: t("rules.tagging.tagSeasonPack"), value: "season-pack" }]}
                  selected={form.seasonPackTags}
                  onChange={seasonPackTags => setForm(prev => ({ ...prev, seasonPackTags }))}
                  placeholder={t("rules.tagging.selectSeasonPackTags")}
                  className="max-w-sm"
                />
              </div>
            </>
          )}
        </CardContent>
        <TabSaveFooter dirty={dirty} pending={patchSettings.isPending} onSave={() => patchSettings.mutate({
          ...form,
          seasonPackTvdbApiKey: changedSecret(form.seasonPackTvdbApiKey, settings.seasonPackTvdbApiKey),
          seasonPackTvdbPin: changedSecret(form.seasonPackTvdbPin, settings.seasonPackTvdbPin),
        }, {
          onSuccess: (saved) => setForm(prev => sameForm(prev, form) ? seedSeasonPackForm(saved) : ({
            ...prev,
            seasonPackTvdbApiKey: savedSecret(prev.seasonPackTvdbApiKey, form.seasonPackTvdbApiKey, saved.seasonPackTvdbApiKey),
            seasonPackTvdbPin: savedSecret(prev.seasonPackTvdbPin, form.seasonPackTvdbPin, saved.seasonPackTvdbPin),
          })),
        })} label={t("rules.saveChanges")} />
      </Card>
      <Card>
        <CardContent>
          <SeasonPackRunsPanel
            runs={seasonPackRuns}
            isLoading={seasonPackRunsLoading}
            isRefreshing={refreshSeasonPackRuns.isPending}
            error={seasonPackRunsError}
            onRefresh={() => refreshSeasonPackRuns.mutate()}
            formatDateValue={formatDateValue}
          />
        </CardContent>
      </Card>
    </>
  )
}

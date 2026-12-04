/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CategoryMappingRulesEditor } from "@/components/cross-seed/CategoryMappingRulesEditor"
import { Disclosure } from "@/components/cross-seed/Disclosure"
import { TitleRescueSetting } from "@/components/cross-seed/TitleRescueSetting"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { TabSaveFooter } from "@/components/cross-seed/UnsavedMark"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldHelp } from "@/components/ui/field-help"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  useActiveInstances,
  useAggregatedInstanceMetadata,
  usePatchCrossSeedSettings
} from "@/hooks/useCrossSeedSettings"
import type { CategoryMappingRule, CrossSeedAutomationSettings } from "@/types"
import { useState } from "react"
import { useTranslation } from "react-i18next"

interface MatchingFormState {
  categoryMappingRules: CategoryMappingRule[]
  findIndividualEpisodes: boolean
  rescueTitleMismatches: boolean
  skipRecheck: boolean
  skipPieceBoundarySafetyCheck: boolean
}

function seedMatchingForm(settings: CrossSeedAutomationSettings): MatchingFormState {
  return {
    categoryMappingRules: settings.categoryMappingRules ?? [],
    findIndividualEpisodes: settings.findIndividualEpisodes,
    rescueTitleMismatches: settings.rescueTitleMismatches,
    skipRecheck: settings.skipRecheck,
    skipPieceBoundarySafetyCheck: settings.skipPieceBoundarySafetyCheck,
  }
}

export function MatchingTab({ settings, unsavedRef }: { settings: CrossSeedAutomationSettings; unsavedRef?: UnsavedRef }) {
  const { t } = useTranslation("crossseed")
  const patchSettings = usePatchCrossSeedSettings()
  const { activeInstanceIds } = useActiveInstances()
  const { data: metadata } = useAggregatedInstanceMetadata(activeInstanceIds)

  const [form, setForm] = useState<MatchingFormState>(() => seedMatchingForm(settings))
  const dirty = !sameForm(form, seedMatchingForm(settings))
  useUnsavedMark(unsavedRef, dirty)
  const riskySafety = form.skipRecheck || form.skipPieceBoundarySafetyCheck

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("tabs.matching")}</CardTitle>
        <CardDescription>{t("rules.tabDescriptions.matching")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-lg border border-border/70 bg-muted/40 p-4 space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium leading-none">{t("rules.matching.categoryMapping.title")}</p>
            <p className="text-xs text-muted-foreground">{t("rules.matching.categoryMapping.description")}</p>
          </div>
          <CategoryMappingRulesEditor
            value={form.categoryMappingRules}
            onChange={rules => setForm(prev => ({ ...prev, categoryMappingRules: rules }))}
            categoryMetadata={metadata?.categories ?? {}}
          />
        </div>

        <div className="rounded-lg border border-border/70 bg-muted/40 p-4 space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium leading-none">{t("rules.safety.title")}</p>
            <p className="text-xs text-muted-foreground">{t("rules.safety.description")}</p>
          </div>
          <TitleRescueSetting
            checked={form.rescueTitleMismatches && !form.skipRecheck}
            disabledReason={form.skipRecheck ? t("rules.safety.rescueNeedsRecheck") : undefined}
            onCheckedChange={rescueTitleMismatches => setForm(prev => ({ ...prev, rescueTitleMismatches }))}
          />
          <Disclosure
            title={t("rules.safety.advanced")}
            summary={(
              <span className={riskySafety ? "text-warning" : undefined}>
                {riskySafety ? t("rules.safety.advancedRisky") : t("rules.safety.advancedSafe")}
              </span>
            )}
            defaultOpen={riskySafety}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="skip-recheck">{t("rules.safety.skipRecheck")}</Label>
                <FieldHelp>{t("rules.safety.skipRecheckDescription")}</FieldHelp>
              </div>
              <Switch
                id="skip-recheck"
                checked={form.skipRecheck}
                onCheckedChange={value => setForm(prev => ({ ...prev, skipRecheck: !!value }))}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label
                  htmlFor="skip-piece-boundary-check"
                  className={form.skipPieceBoundarySafetyCheck ? "text-warning" : "text-success"}
                >
                  {form.skipPieceBoundarySafetyCheck ? t("rules.safety.pieceBoundaryDisabled") : t("rules.safety.pieceBoundaryEnabled")}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {form.skipPieceBoundarySafetyCheck ? t("rules.safety.pieceBoundaryDisabledDescription") : t("rules.safety.pieceBoundaryEnabledDescription")}
                </p>
              </div>
              <Switch
                id="skip-piece-boundary-check"
                checked={!form.skipPieceBoundarySafetyCheck}
                onCheckedChange={value => setForm(prev => ({ ...prev, skipPieceBoundarySafetyCheck: !value }))}
              />
            </div>
          </Disclosure>
        </div>

        <div className="rounded-lg border border-border/70 bg-muted/40 p-4 space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium leading-none">{t("rules.matching.title")}</p>
            <p className="text-xs text-muted-foreground">{t("rules.matching.description")}</p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="global-find-individual-episodes">{t("rules.matching.crossSeedEpisodes")}</Label>
            <Switch
              id="global-find-individual-episodes"
              checked={form.findIndividualEpisodes}
              onCheckedChange={value => setForm(prev => ({ ...prev, findIndividualEpisodes: !!value }))}
            />
          </div>
        </div>
      </CardContent>
      <TabSaveFooter dirty={dirty} pending={patchSettings.isPending} onSave={() => patchSettings.mutate(form, {
        onSuccess: (saved) => setForm(current => sameForm(current, form) ? seedMatchingForm(saved) : current),
      })} label={t("rules.saveChanges")} />
    </Card>
  )
}

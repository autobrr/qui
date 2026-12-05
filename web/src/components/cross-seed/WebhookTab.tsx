/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Info } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { SourceFilterFields, SourceTagsField } from "@/components/cross-seed/SourceCardFields"
import { sameForm, useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { Section } from "@/components/kit/Section"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  useActiveInstances,
  useAggregatedInstanceMetadata,
  usePatchCrossSeedSettings
} from "@/hooks/useCrossSeedSettings"
import type { CrossSeedAutomationSettings } from "@/types"

interface WebhookFormState {
  webhookSourceCategories: string[]
  webhookSourceTags: string[]
  webhookSourceExcludeCategories: string[]
  webhookSourceExcludeTags: string[]
  webhookTags: string[]
  skipAutoResumeWebhook: boolean
}

function seedWebhookForm(settings: CrossSeedAutomationSettings): WebhookFormState {
  return {
    webhookSourceCategories: settings.webhookSourceCategories ?? [],
    webhookSourceTags: settings.webhookSourceTags ?? [],
    webhookSourceExcludeCategories: settings.webhookSourceExcludeCategories ?? [],
    webhookSourceExcludeTags: settings.webhookSourceExcludeTags ?? [],
    webhookTags: settings.webhookTags,
    skipAutoResumeWebhook: settings.skipAutoResumeWebhook,
  }
}

export function WebhookTab({ settings, unsavedRef }: { settings: CrossSeedAutomationSettings; unsavedRef?: UnsavedRef }) {
  const { t } = useTranslation("crossseed")
  const patchSettings = usePatchCrossSeedSettings()
  const { activeInstanceIds } = useActiveInstances()
  const { data: sourceMetadata } = useAggregatedInstanceMetadata(activeInstanceIds)

  const [form, setForm] = useState<WebhookFormState>(() => seedWebhookForm(settings))
  const dirty = !sameForm(form, seedWebhookForm(settings))
  useUnsavedMark(unsavedRef, dirty)

  return (
    <Section
      title={t("webhook.title")}
      description={t("webhook.description")}
      submit={{ label: t("rules.saveChanges"), pending: patchSettings.isPending, dirty, onSubmit: () => patchSettings.mutate({ ...form }) }}
    >
      <section className="space-y-4">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">{t("webhook.filters.heading")}</h3>
          <p className="text-sm text-muted-foreground">{t("webhook.filters.description")}</p>
        </div>
        <SourceFilterFields
          filters={{
            categories: form.webhookSourceCategories,
            tags: form.webhookSourceTags,
            excludeCategories: form.webhookSourceExcludeCategories,
            excludeTags: form.webhookSourceExcludeTags,
          }}
          onChange={filters => setForm(prev => ({
            ...prev,
            webhookSourceCategories: filters.categories,
            webhookSourceTags: filters.tags,
            webhookSourceExcludeCategories: filters.excludeCategories,
            webhookSourceExcludeTags: filters.excludeTags,
          }))}
          metadata={sourceMetadata}
        />
        <Alert variant="info" role="note">
          <Info className="h-4 w-4" />
          <AlertTitle>{t("webhook.seasonPacksOnly.title")}</AlertTitle>
          <AlertDescription>{t("webhook.seasonPacksOnly.description")}</AlertDescription>
        </Alert>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-medium">{t("rules.postInjection.title")}</h3>
        <SourceTagsField
          id="webhook-tags"
          suggestions={[
            { label: t("rules.tagging.tagWebhook"), value: "webhook" },
            { label: t("rules.tagging.tagAutobrr"), value: "autobrr" },
          ]}
          selected={form.webhookTags}
          onChange={webhookTags => setForm(prev => ({ ...prev, webhookTags }))}
          placeholder={t("rules.tagging.selectWebhookTags")}
          help={t("rules.tagging.webhookTagsDescription")}
        />
        <SwitchRow
          label={t("sourceCard.autoResume")}
          help={t("sourceCard.autoResumeHelp")}
          checked={!form.skipAutoResumeWebhook}
          onCheckedChange={resume => setForm(prev => ({ ...prev, skipAutoResumeWebhook: !resume }))}
        />
      </section>
    </Section>
  )
}

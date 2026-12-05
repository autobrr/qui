/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Field } from "@/components/kit/Field"
import { FormPlaceholder, ListPlaceholder } from "@/components/kit/Placeholder"
import { SectionError } from "@/components/kit/Section"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { MultiSelect } from "@/components/ui/multi-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { useInstances } from "@/hooks/useInstances"
import { api } from "@/lib/api"
import { buildCategorySelectOptions, buildTagSelectOptions } from "@/lib/category-utils"
import { patchCache } from "@/lib/optimistic"
import { sitePickChange, sitePickSelected, useSitePickOptions } from "@/lib/site-pick"
import { cn } from "@/lib/utils"
import type { Instance, InstanceCrossSeedCompletionSettings, SitePick } from "@/types"
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import { AlertCircle, Loader2, Power } from "lucide-react"
import { useMemo, useState } from "react"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"
import { formToSettings, MAX_COMPLETION_DELAY_SECONDS, settingsToForm, type CompletionFormState, type CompletionSave } from "./completion-form"
import { OverviewCardHeading } from "./OverviewCardHeading"

const TOGGLE_KEY = ["cross-seed", "completion", "toggle"] as const
const SAVE_KEY = ["cross-seed", "completion", "save"] as const
const settingsKey = (instanceId: number) => ["cross-seed", "completion", instanceId] as const

function sameAsSaved(form: CompletionFormState, saved: InstanceCrossSeedCompletionSettings): boolean {
  return JSON.stringify(settingsToForm({ ...formToSettings(form), instanceId: saved.instanceId })) === JSON.stringify(settingsToForm(saved))
}

export function CompletionOverview() {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const { instances, isLoading: instancesLoading } = useInstances()
  const [expandedInstances, setExpandedInstances] = useState<string[]>([])
  const [formMap, setFormMap] = useState<Record<number, CompletionFormState>>({})

  const activeInstances = useMemo(
    () => (instances ?? []).filter((inst) => inst.isActive),
    [instances]
  )

  const settingsQueries = useQueries({
    queries: activeInstances.map((instance) => ({
      queryKey: settingsKey(instance.id),
      queryFn: () => api.getInstanceCompletionSettings(instance.id),
      staleTime: 30000,
    })),
  })

  const sitePick = useSitePickOptions("completion")
  const hasSites = sitePick.options.length > 0

  const metadataQueries = useQueries({
    queries: activeInstances.map((instance) => ({
      queryKey: ["instance-metadata", instance.id],
      queryFn: async () => {
        const [categories, tags] = await Promise.all([
          api.getCategories(instance.id),
          api.getTags(instance.id),
        ])
        return { categories, tags }
      },
      staleTime: 5 * 60 * 1000,
    })),
  })

  const setEnabledInForm = (instanceId: number, enabled: boolean) => {
    setFormMap((prev) => prev[instanceId] ? { ...prev, [instanceId]: { ...prev[instanceId], enabled } } : prev)
  }

  const applySaved = (data: InstanceCrossSeedCompletionSettings, { id }: CompletionSave) => {
    queryClient.setQueryData(settingsKey(id), data)
    setFormMap((prev) => ({ ...prev, [id]: settingsToForm(data) }))
  }

  const showSaveError = (error: Error) => {
    toast.error(t("preferences.completionOverview.toast.saveFailed"), {
      description: error.message || undefined,
    })
  }

  const toggleMutation = useMutation({
    mutationKey: TOGGLE_KEY,
    mutationFn: ({ id, settings }: CompletionSave) => api.updateInstanceCompletionSettings(id, settings),
    onMutate: async ({ id, settings }) => {
      setEnabledInForm(id, settings.enabled)
      const rollback = await patchCache<InstanceCrossSeedCompletionSettings>(queryClient, settingsKey(id), (current) => ({ ...current, enabled: settings.enabled }))
      return () => {
        rollback()
        setEnabledInForm(id, !settings.enabled)
      }
    },
    onError: (error, _save, rollback) => {
      rollback?.()
      showSaveError(error)
    },
    onSuccess: (data, { id }) => {
      queryClient.setQueryData(settingsKey(id), data)
      setEnabledInForm(id, data.enabled)
    },
    onSettled: (_data, _error, { id }) => queryClient.invalidateQueries({ queryKey: settingsKey(id) }),
  })

  const saveMutation = useMutation({
    mutationKey: SAVE_KEY,
    mutationFn: ({ id, settings }: CompletionSave) => api.updateInstanceCompletionSettings(id, settings),
    onSuccess: applySaved,
    onError: showSaveError,
    onSettled: (_data, _error, { id }) => queryClient.invalidateQueries({ queryKey: settingsKey(id) }),
  })

  const toggling = usePendingIds(TOGGLE_KEY)
  const saving = usePendingIds(SAVE_KEY)

  const handleToggleEnabled = (instance: Instance, enabled: boolean, queryIndex: number) => {
    if (toggling.has(instance.id)) return
    const query = settingsQueries[queryIndex]
    if (query?.isError || (!query?.data && !formMap[instance.id])) {
      toast.error(t("preferences.completionOverview.cannotToggle"))
      return
    }

    const currentForm = formMap[instance.id] ?? settingsToForm(query?.data)
    toggleMutation.mutate({
      id: instance.id,
      settings: formToSettings({ ...currentForm, enabled }),
    })
  }

  const handleFormChange = (
    instanceId: number,
    field: keyof CompletionFormState,
    value: string[] | SitePick | boolean | number,
    currentForm: CompletionFormState
  ) => {
    setFormMap((prev) => ({
      ...prev,
      [instanceId]: {
        ...(prev[instanceId] ?? currentForm),
        [field]: value,
      },
    }))
  }

  const handleSave = (instance: Instance, queryIndex: number) => {
    const query = settingsQueries[queryIndex]
    if (query?.isError || (!query?.data && !formMap[instance.id])) {
      toast.error(t("preferences.completionOverview.cannotSave"))
      return
    }

    const form = formMap[instance.id] ?? settingsToForm(query?.data)
    saveMutation.mutate({
      id: instance.id,
      settings: formToSettings(form),
    })
  }

  if (instancesLoading) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.completionOverview.title")} description={t("preferences.completionOverview.description")} />
        </CardHeader>
        <CardContent>
          <ListPlaceholder />
        </CardContent>
      </Card>
    )
  }

  if (!instances || instances.length === 0) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.completionOverview.title")} description={t("preferences.completionOverview.noInstancesDescription")} />
        </CardHeader>
      </Card>
    )
  }

  if (activeInstances.length === 0) {
    return (
      <Card>
        <CardHeader>
          <OverviewCardHeading title={t("preferences.completionOverview.title")} description={t("preferences.completionOverview.noActiveInstances")} />
        </CardHeader>
      </Card>
    )
  }

  return (
    <Card className="pb-0">
      <CardHeader>
        <OverviewCardHeading
          title={t("preferences.completionOverview.title")}
          description={t("preferences.completionOverview.description")}
          help={<Trans ns="instances" i18nKey="preferences.completionOverview.tooltip" components={{ strong: <span className="font-semibold" /> }} />}
        />
      </CardHeader>

      <CardContent className="p-0">
        <Accordion
          type="multiple"
          value={expandedInstances}
          onValueChange={setExpandedInstances}
          className="border-t"
        >
          {activeInstances.map((instance, index) => {
            const query = settingsQueries[index]
            const metadataQuery = metadataQueries[index]
            const isLoading = query?.isLoading ?? false
            const isError = query?.isError ?? false
            const isMetadataError = metadataQuery?.isError ?? false
            const form = formMap[instance.id] ?? settingsToForm(query?.data)
            const siteOptions = sitePick.optionsFor(form.sitePick)
            const selectedSites = sitePickSelected(form.sitePick, siteOptions, sitePick.sites)
            const isEnabled = form.enabled
            const edited = formMap[instance.id]
            const isDirty = edited !== undefined && query?.data !== undefined && !sameAsSaved(edited, query.data)
            const isSaving = saving.has(instance.id)
            const isToggling = toggling.has(instance.id)

            const categoryOptions = buildCategorySelectOptions(
              metadataQuery?.data?.categories ?? {},
              form.categories,
              form.excludeCategories
            )
            const tagOptions = buildTagSelectOptions(
              metadataQuery?.data?.tags ?? [],
              form.tags,
              form.excludeTags
            )

            return (
              <AccordionItem key={instance.id} value={String(instance.id)}>
                <AccordionTrigger className="px-6 py-4 hover:no-underline group">
                  <div className="flex items-center justify-between w-full pr-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-medium truncate">{instance.name}</span>
                      {isDirty && <Badge variant="warning" size="sm" className="shrink-0">{t("crossseed:form.unsavedShort")}</Badge>}
                      {isError && (
                        <AlertCircle className="h-4 w-4 text-destructive" />
                      )}
                    </div>

                    <div className="flex items-center gap-4">
                      <div
                        className="flex items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isLoading ? (
                          <Skeleton className="h-5 w-9 rounded-full" />
                        ) : (
                          <>
                            {isToggling && <span className="animate-appear"><Loader2 aria-hidden="true" className="size-3.5 animate-spin text-muted-foreground" /></span>}
                            <span className={cn(
                              "text-xs font-medium",
                              isEnabled ? "text-success" : "text-muted-foreground"
                            )}>
                              {isEnabled ? t("preferences.completionOverview.on") : t("preferences.completionOverview.off")}
                            </span>
                            <Switch
                              aria-label={instance.name}
                              checked={isEnabled}
                              onCheckedChange={(enabled) => handleToggleEnabled(instance, enabled, index)}
                              disabled={isSaving || isError}
                              aria-busy={isToggling || undefined}
                              className="scale-90"
                            />
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </AccordionTrigger>

                <AccordionContent className="px-6 pb-4">
                  <div className="space-y-4">
                    {isError && query && <SectionError queries={[query]} />}

                    {isLoading && <FormPlaceholder fields={3} />}

                    {!isError && !isLoading && isEnabled && (
                      <>
                        {isMetadataError && (
                          <div className="flex items-center gap-2 p-3 rounded-lg border border-warning/30 bg-warning/10">
                            <AlertCircle className="h-4 w-4 text-warning shrink-0" />
                            <p className="text-sm text-warning">
                              {t("preferences.completionOverview.metadataWarning")}
                            </p>
                          </div>
                        )}
                        {sitePick.isError && (
                          <div className="flex items-center gap-2 p-3 rounded-lg border border-warning/30 bg-warning/10">
                            <AlertCircle className="h-4 w-4 text-warning shrink-0" />
                            <p className="text-sm text-warning">
                              {t("preferences.completionOverview.indexerWarning")}
                            </p>
                          </div>
                        )}
                        {!sitePick.isError && !sitePick.isPending && !hasSites && (
                          <div className="flex items-center gap-2 p-3 rounded-lg border border-warning/30 bg-warning/10">
                            <AlertCircle className="h-4 w-4 text-warning shrink-0" />
                            <p className="text-sm text-warning">
                              {t("preferences.completionOverview.noIndexersWarning")}
                            </p>
                          </div>
                        )}

                        <div className="grid gap-4 md:grid-cols-2">
                          <div className="rounded-md border border-border/50 bg-muted/30 p-3 space-y-3">
                            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("preferences.completionOverview.includeFilters")}</p>
                            <Field label={t("preferences.completionOverview.categories")} description={form.categories.length === 0? t("preferences.completionOverview.allCategoriesIncluded"): t("preferences.completionOverview.selectedCategories", { count: form.categories.length })}>
                              {(control) => (
                                <MultiSelect
                                  id={control.id}
                                  options={categoryOptions}
                                  selected={form.categories}
                                  onChange={(values) => handleFormChange(instance.id, "categories", values, form)}
                                  placeholder={t("preferences.completionOverview.allCategories")}
                                  creatable
                                  disabled={isSaving}
                                />
                              )}
                            </Field>
                            <Field label={t("preferences.completionOverview.tags")} description={form.tags.length === 0? t("preferences.completionOverview.allTagsIncluded"): t("preferences.completionOverview.selectedTags", { count: form.tags.length })}>
                              {(control) => (
                                <MultiSelect
                                  id={control.id}
                                  options={tagOptions}
                                  selected={form.tags}
                                  onChange={(values) => handleFormChange(instance.id, "tags", values, form)}
                                  placeholder={t("preferences.completionOverview.allTags")}
                                  creatable
                                  disabled={isSaving}
                                />
                              )}
                            </Field>
                          </div>

                          <div className="rounded-md border border-border/50 bg-muted/30 p-3 space-y-3">
                            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("preferences.completionOverview.excludeFilters")}</p>
                            <Field label={t("preferences.completionOverview.categories")} description={t("preferences.completionOverview.skipCategoriesDescription")}>
                              {(control) => (
                                <MultiSelect
                                  id={control.id}
                                  options={categoryOptions}
                                  selected={form.excludeCategories}
                                  onChange={(values) => handleFormChange(instance.id, "excludeCategories", values, form)}
                                  placeholder={t("preferences.completionOverview.none")}
                                  creatable
                                  disabled={isSaving}
                                />
                              )}
                            </Field>
                            <Field label={t("preferences.completionOverview.tags")} description={t("preferences.completionOverview.skipTagsDescription")}>
                              {(control) => (
                                <MultiSelect
                                  id={control.id}
                                  options={tagOptions}
                                  selected={form.excludeTags}
                                  onChange={(values) => handleFormChange(instance.id, "excludeTags", values, form)}
                                  placeholder={t("preferences.completionOverview.none")}
                                  creatable
                                  disabled={isSaving}
                                />
                              )}
                            </Field>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-x-6 gap-y-4 rounded-md border border-border/50 bg-muted/30 p-3">
                          <div className="min-w-0 flex-[3_1_20rem]">
                            <Field
                              label={t("preferences.completionOverview.indexers")}
                              description={selectedSites.length === 0? t("preferences.completionOverview.allIndexersSearched"): t("preferences.completionOverview.selectedIndexers", { count: selectedSites.length })}
                            >
                              {(control) => (
                                <MultiSelect
                                  id={control.id}
                                  options={siteOptions}
                                  selected={selectedSites}
                                  onChange={(values) => handleFormChange(instance.id, "sitePick", sitePickChange(form.sitePick, values, siteOptions, sitePick.sites), form)}
                                  placeholder={t("preferences.completionOverview.allIndexers")}
                                  disabled={isSaving || !sitePick.loaded || siteOptions.length === 0}
                                />
                              )}
                            </Field>
                          </div>
                          <div className="flex-[1_1_auto] space-y-4">
                            <Field
                              label={t("preferences.completionOverview.searchDelay")}
                              help={t("preferences.completionOverview.searchDelayDescription")}
                            >
                              {(control) => (
                                <Input
                                  {...control}
                                  type="number"
                                  min={0}
                                  max={MAX_COMPLETION_DELAY_SECONDS}
                                  step={1}
                                  value={form.delaySeconds}
                                  onChange={(event) => {
                                    const raw = event.target.value
                                    const parsed = raw === "" ? 0 : Number(raw)
                                    if (!Number.isFinite(parsed)) return
                                    const clamped = Math.min(MAX_COMPLETION_DELAY_SECONDS, Math.max(0, Math.floor(parsed)))
                                    handleFormChange(instance.id, "delaySeconds", clamped, form)
                                  }}
                                  disabled={isSaving}
                                  className="h-10 w-24 text-right"
                                />
                              )}
                            </Field>
                            <SwitchRow
                              label={t("preferences.completionOverview.bypassTorznabCache")}
                              help={t("preferences.completionOverview.bypassTorznabCacheDescription")}
                              checked={form.bypassTorznabCache}
                              onCheckedChange={(checked) => handleFormChange(instance.id, "bypassTorznabCache", checked, form)}
                              disabled={isSaving}
                            />
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <Button
                            onClick={() => handleSave(instance, index)}
                            pending={isSaving}
                            disabled={!isDirty || isToggling}
                            size="sm"
                          >
                            {isDirty ? t("preferences.completionOverview.saveChanges") : t("preferences.completionOverview.saved")}
                          </Button>
                        </div>
                      </>
                    )}

                    {!isError && !isLoading && !isEnabled && (
                      <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed rounded-lg">
                        <p className="text-sm text-muted-foreground">
                          {t("preferences.completionOverview.enableAutoSearchMessage")}
                        </p>
                        <Button variant="outline" size="sm" onClick={() => handleToggleEnabled(instance, true, index)}>
                          <Power />
                          {t("preferences.completionOverview.enableAction")}
                        </Button>
                      </div>
                    )}
                  </div>
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      </CardContent>
    </Card>
  )
}

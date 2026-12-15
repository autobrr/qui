/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { buildCategoryTree, type CategoryNode } from "@/components/torrents/CategoryTree"
import { ReannounceEnableWarningAlert, ReannounceEnableWarningDialog } from "@/components/instances/preferences/ReannounceEnableWarning"
import { ReannounceOutcomeFilter } from "@/components/instances/preferences/ReannounceOutcomeFilter"
import { useReannounceOutcomeFilter } from "@/components/instances/preferences/use-reannounce-outcome-filter"
import { reannounceCategoriesQueryOptions, reannounceTagsQueryOptions, useSaveReannounceSettings } from "@/components/instances/preferences/use-reannounce-settings"
import { FormPlaceholder } from "@/components/kit/Placeholder"
import { SectionError } from "@/components/kit/Section"
import { CopyButton } from "@/components/ui/copy-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect, type Option } from "@/components/ui/multi-select"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useInstances } from "@/hooks/useInstances"
import { useInstanceTrackers } from "@/hooks/useInstanceTrackers"
import { buildTrackerCustomizationMaps, trackerGroupKey, useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { api } from "@/lib/api"
import { DEFAULT_REANNOUNCE_SETTINGS } from "@/lib/instance-validation"
import { pickTrackerIconDomain } from "@/lib/tracker-icons"
import { cn, formatErrorReason, normalizeTrackerDomains } from "@/lib/utils"
import { REANNOUNCE_CONSTRAINTS, type InstanceReannounceActivity, type InstanceReannounceSettings } from "@/types"
import { useQuery } from "@tanstack/react-query"
import { ChevronDown, HardDrive, Info, RefreshCcw } from "lucide-react"
import { useEffect, useMemo, useState, type ComponentProps } from "react"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

interface TrackerReannounceFormProps {
  instanceId: number
  onInstanceChange?: (instanceId: number) => void
  onSuccess?: () => void
  variant?: "card" | "embedded"
  formId?: string
}

const GLOBAL_SCAN_INTERVAL_SECONDS = 7

type MonitorScopeField = keyof Pick<InstanceReannounceSettings, "categories" | "tags" | "trackers">

interface PersistSettingsCallbacks {
  onSuccess?: () => void
  onError?: (error: unknown) => void
}

export function TrackerReannounceForm({ instanceId, onInstanceChange, onSuccess, variant = "card", formId }: TrackerReannounceFormProps) {
  const { t } = useTranslation("instances")
  const { instances, isBootSnapshot, error, refetch } = useInstances()
  const saveMutation = useSaveReannounceSettings()
  const { formatISOTimestamp } = useDateTimeFormatters()

  const translateReason = (reason: string | undefined) => {
    if (!reason) return ""
    if (reason === "debounced during cooldown window") return t("preferences.reannounceOverview.reasons.debouncedCooldown")
    if (reason === "debounced during retry interval window") return t("preferences.reannounceOverview.reasons.debouncedRetry")
    if (reason === "service not started") return t("preferences.reannounceOverview.reasons.serviceNotStarted")
    if (reason === "tracker healthy") return t("preferences.reannounceOverview.reasons.trackerHealthy")
    if (reason === "reannounce job succeeded") return t("preferences.reannounceOverview.reasons.jobSucceeded")

    const startedMatch = reason.match(/^reannounce job started \(max (\d+) retries\)$/)
    if (startedMatch) {
      return t("preferences.reannounceOverview.reasons.jobStarted", { count: parseInt(startedMatch[1], 10) })
    }

    return reason
  }
  const instance = useMemo(
    () => (isBootSnapshot ? undefined : instances?.find((item) => item.id === instanceId)),
    [instances, instanceId, isBootSnapshot]
  )
  const activeInstances = useMemo(
    () => (instances ?? []).filter((inst) => inst.isActive),
    [instances]
  )
  const [settings, setSettings] = useState<InstanceReannounceSettings>(() => cloneSettings(instance?.reannounceSettings))
  const [activeTab, setActiveTab] = useState("settings")
  const [pendingEnableSettings, setPendingEnableSettings] = useState<InstanceReannounceSettings | null>(null)
  const [showEnableDialog, setShowEnableDialog] = useState(false)

  useEffect(() => {
    setSettings(cloneSettings(instance?.reannounceSettings))
  }, [instance?.reannounceSettings])

  useEffect(() => {
    setPendingEnableSettings(null)
    setShowEnableDialog(false)
  }, [instanceId])

  const trackersQuery = useInstanceTrackers(instanceId, { enabled: !!instance })
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: trackerIcons } = useTrackerIcons()

  const categoriesQuery = useQuery({
    ...reannounceCategoriesQueryOptions(instanceId),
    enabled: !!instance,
  })

  const tagsQuery = useQuery({
    ...reannounceTagsQueryOptions(instanceId),
    enabled: !!instance,
  })

  const trackerCustomizationMaps = useMemo(
    () => buildTrackerCustomizationMaps(trackerCustomizations),
    [trackerCustomizations]
  )

  const trackerOptions: Option[] = useMemo(() => {
    if (!trackersQuery.data) return []

    const { domainToCustomization } = trackerCustomizationMaps
    const trackers = Object.keys(trackersQuery.data)
    const processed: Option[] = []
    const seenGroups = new Set<string>()

    for (const tracker of trackers) {
      const groupKey = trackerGroupKey(tracker, domainToCustomization)
      if (seenGroups.has(groupKey)) continue
      seenGroups.add(groupKey)

      const customization = domainToCustomization.get(tracker.toLowerCase())

      if (customization) {
        const iconDomain = pickTrackerIconDomain(trackerIcons, customization.domains)
        processed.push({
          label: customization.displayName,
          value: customization.domains.join(","),
          icon: <TrackerIconImage tracker={iconDomain} trackerIcons={trackerIcons} />,
        })
      } else {
        processed.push({
          label: tracker,
          value: tracker,
          icon: <TrackerIconImage tracker={tracker} trackerIcons={trackerIcons} />,
        })
      }
    }

    processed.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))

    return processed
  }, [trackersQuery.data, trackerCustomizationMaps, trackerIcons])

  const selectedTrackerValues = useMemo(() => {
    const { domainToCustomization } = trackerCustomizationMaps
    const result: string[] = []
    const seen = new Set<string>()

    for (const domain of normalizeTrackerDomains(settings.trackers)) {
      const customization = domainToCustomization.get(domain)
      const value = customization ? customization.domains.join(",") : domain
      if (seen.has(value)) continue
      seen.add(value)
      result.push(value)
    }

    return result
  }, [settings.trackers, trackerCustomizationMaps])

  const categoryOptions: Option[] = useMemo(() => {
    if (!categoriesQuery.data) return []

    const tree = buildCategoryTree(categoriesQuery.data, {})
    const flattened: Option[] = []

    const visitNodes = (nodes: CategoryNode[]) => {
      for (const node of nodes) {
        flattened.push({
          label: node.name,
          value: node.name,
        })
        visitNodes(node.children)
      }
    }

    visitNodes(tree)
    return flattened
  }, [categoriesQuery.data])

  const tagOptions: Option[] = useMemo(() => {
    if (!tagsQuery.data) return []
    return tagsQuery.data
      .map((tag) => ({
        label: tag,
        value: tag,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))
  }, [tagsQuery.data])

  const appendUniqueValue = (field: MonitorScopeField, rawValue: string) => {
    const trimmed = rawValue.trim()
    if (!trimmed) return
    const normalized = trimmed.toLowerCase()
    setSettings((prev) => {
      const values = prev[field]
      if (field === "trackers") {
        const next = normalizeTrackerDomains([...values, trimmed])
        return {
          ...prev,
          trackers: next,
        }
      }
      if (values.some((entry) => entry.toLowerCase() === normalized)) {
        return prev
      }
      return {
        ...prev,
        [field]: [...values, trimmed],
      }
    })
  }

  const persistSettings = (
    nextSettings: InstanceReannounceSettings,
    successMessage = t("preferences.reannounceOverview.form.settingsSaved"),
    callbacks?: PersistSettingsCallbacks
  ) => {
    if (!instance) {
      toast.error(t("preferences.reannounceOverview.form.instanceMissing"), {
        description: t("preferences.dialog.instanceNotAvailable"),
      })
      callbacks?.onError?.(new Error("instance missing"))
      return
    }

    saveMutation.mutate(
      { id: instanceId, instance, settings: sanitizeSettings(nextSettings) },
      {
        onSuccess: () => {
          toast.success(t("preferences.reannounceOverview.form.updated"), { description: successMessage })
          callbacks?.onSuccess?.()
          onSuccess?.()
        },
        onError: (error) => {
          toast.error(t("preferences.reannounceOverview.form.updateFailed"), {
            description: error instanceof Error ? error.message : t("preferences.reannounceOverview.form.unableToUpdate"),
          })
          callbacks?.onError?.(error)
        },
      }
    )
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const sanitized = sanitizeSettings(settings)
    const wasEnabled = instance?.reannounceSettings?.enabled ?? DEFAULT_REANNOUNCE_SETTINGS.enabled

    if (!wasEnabled && sanitized.enabled) {
      setPendingEnableSettings(sanitized)
      setShowEnableDialog(true)
      return
    }

    persistSettings(sanitized)
  }

  const confirmEnable = () => {
    if (!pendingEnableSettings) return
    return new Promise<void>((resolve, reject) => {
      persistSettings(pendingEnableSettings, t("preferences.reannounceOverview.form.settingsSaved"), {
        onSuccess: () => {
          setPendingEnableSettings(null)
          resolve()
        },
        onError: (error) => {
          reject(error)
        },
      })
    })
  }

  const handleEnableDialogChange = (open: boolean) => {
    setShowEnableDialog(open)
    if (!open) {
      setPendingEnableSettings(null)
    }
  }

  const handleToggleEnabled = (enabled: boolean) => {
    setSettings((prev) => ({ ...prev, enabled }))
  }

  useActivityStream(variant !== "embedded" && Boolean(instance && settings.enabled))

  const outcome = useReannounceOutcomeFilter(instanceId)

  const activityQuery = useQuery({
    queryKey: ["instance-reannounce-activity", instanceId],
    queryFn: () => api.getInstanceReannounceActivity(instanceId, 100),
    enabled: variant !== "embedded" && Boolean(instance && settings.enabled),
  })

  if (isBootSnapshot) {
    return error
      ? <SectionError queries={[{ isLoading: false, isLoadingError: true, error, refetch }]} />
      : <FormPlaceholder fields={4} />
  }

  if (!instance) {
    return <p className="text-sm text-muted-foreground">{t("preferences.dialog.instanceNotAvailable")}</p>
  }

  const allActivityEvents: InstanceReannounceActivity[] = activityQuery.data ?? []
  const activityEvents = allActivityEvents.filter((event) => outcome.matches(event.outcome)).reverse()
  const activityEnabled = Boolean(instance && settings.enabled)

  const outcomeBadges: Record<InstanceReannounceActivity["outcome"], Pick<ComponentProps<typeof Badge>, "variant" | "className">> = {
    succeeded: { variant: "success" },
    failed: { variant: "outline", className: "bg-destructive/10 text-destructive border-destructive/30" },
    skipped: { variant: "outline", className: "bg-muted text-muted-foreground border-border/60" },
    started: { variant: "info" },
  }

  const headerContent = (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h3 className={cn(variant === "card" ? "text-lg font-semibold" : "text-base font-medium")}>
              {variant === "card"
                ? t("preferences.reannounceOverview.form.automaticTitle")
                : t("preferences.reannounceOverview.form.settingsTitle")}
            </h3>
            {variant === "card" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                </TooltipTrigger>
                <TooltipContent className="max-w-[300px]">
                  <p>{t("preferences.reannounceOverview.tooltip")}</p>
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          {variant === "card" && (
            <p className="text-sm text-muted-foreground">
              <Trans
                ns="instances"
                i18nKey="preferences.reannounceOverview.description"
                components={{ strong: <strong /> }}
              />
              {" "}
              {t("preferences.reannounceOverview.form.backgroundScanRunsEvery", { seconds: GLOBAL_SCAN_INTERVAL_SECONDS })}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 bg-muted/50 p-2 rounded-lg border shrink-0">
          <Label htmlFor="tracker-monitoring" className="font-medium text-sm cursor-pointer">
            {settings.enabled
              ? t("preferences.reannounceOverview.form.enabled")
              : t("preferences.reannounceOverview.form.disabled")}
          </Label>
          <Switch
            id="tracker-monitoring"
            checked={settings.enabled}
            onCheckedChange={handleToggleEnabled}
            disabled={saveMutation.isPending}
          />
        </div>
      </div>

      {variant === "card" && activeInstances.length > 1 && onInstanceChange && (
        <div className="flex items-center gap-3 pt-2 border-t border-border/40">
          <Label className="text-sm text-muted-foreground shrink-0">{t("preferences.reannounceOverview.form.instance")}</Label>
          <Select
            value={String(instanceId)}
            onValueChange={(value) => onInstanceChange?.(Number(value))}
            disabled={!onInstanceChange}
          >
            <SelectTrigger className="w-[200px]">
              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                <HardDrive className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                <span className="truncate">
                  <SelectValue placeholder={t("preferences.reannounceOverview.form.selectInstance")} />
                </span>
              </div>
            </SelectTrigger>
            <SelectContent>
              {activeInstances.map((inst) => (
                <SelectItem key={inst.id} value={String(inst.id)}>
                  <span className="truncate">{inst.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  )

  const settingsContent = (
    <div className="space-y-6">
      {!instance.reannounceSettings?.enabled && <ReannounceEnableWarningAlert />}

      {!settings.enabled ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          {t("preferences.reannounceOverview.form.offHint")}
        </p>
      ) : (
        <>
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">{t("preferences.reannounceOverview.form.timingBehavior")}</h3>
              <Separator className="flex-1" />
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
              <NumberField
                id="initial-wait"
                label={t("preferences.reannounceOverview.form.initialWait")}
                help={t("preferences.reannounceOverview.form.initialWaitDescription")}
                min={REANNOUNCE_CONSTRAINTS.MIN_INITIAL_WAIT}
                value={settings.initialWaitSeconds}
                onChange={(value) => setSettings((prev) => ({ ...prev, initialWaitSeconds: value }))}
              />
              <NumberField
                id="reannounce-interval"
                label={t("preferences.reannounceOverview.form.retryInterval")}
                help={t("preferences.reannounceOverview.form.retryIntervalDescription")}
                min={REANNOUNCE_CONSTRAINTS.MIN_INTERVAL}
                value={settings.reannounceIntervalSeconds}
                onChange={(value) => setSettings((prev) => ({ ...prev, reannounceIntervalSeconds: value }))}
              />
            </div>

            <Collapsible className="rounded-lg border">
              <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium outline-none transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50">
                <span className="flex-1">{t("preferences.reannounceOverview.form.advanced")}</span>
                <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="space-y-4 border-t p-3">
                  <div className="grid gap-6 sm:grid-cols-2">
                    <NumberField
                      id="max-age"
                      label={t("preferences.reannounceOverview.form.maxTorrentAge")}
                      help={t("preferences.reannounceOverview.form.maxTorrentAgeDescription")}
                      min={REANNOUNCE_CONSTRAINTS.MIN_MAX_AGE}
                      value={settings.maxAgeSeconds}
                      onChange={(value) => setSettings((prev) => ({ ...prev, maxAgeSeconds: value }))}
                    />
                    <NumberField
                      id="max-retries"
                      label={t("preferences.reannounceOverview.form.maxRetries")}
                      help={t("preferences.reannounceOverview.form.maxRetriesDescription")}
                      min={REANNOUNCE_CONSTRAINTS.MIN_MAX_RETRIES}
                      max={REANNOUNCE_CONSTRAINTS.MAX_MAX_RETRIES}
                      value={settings.maxRetries}
                      onChange={(value) => setSettings((prev) => ({ ...prev, maxRetries: value }))}
                    />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/40">
                    <div className="flex items-center gap-2">
                      <Label htmlFor="quick-retry">{t("preferences.reannounceOverview.form.quickRetry")}</Label>
                      <FieldHelp>{t("preferences.reannounceOverview.form.quickRetryTooltip")}</FieldHelp>
                    </div>
                    <Switch
                      id="quick-retry"
                      checked={settings.aggressive}
                      onCheckedChange={(aggressive) => setSettings((prev) => ({ ...prev, aggressive }))}
                    />
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">{t("preferences.reannounceOverview.form.scopeFiltering")}</h3>
              <Separator className="flex-1" />
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/40">
                <div className="space-y-0.5">
                  <Label htmlFor="monitor-all" className="text-base">{t("preferences.reannounceOverview.form.monitorAllStalled")}</Label>
                  <p className="text-sm text-muted-foreground">
                    {t("preferences.reannounceOverview.form.monitorAllDescriptionEnabled")}<br />
                    {t("preferences.reannounceOverview.form.monitorAllDescriptionDisabled")}
                  </p>
                </div>
                <Switch
                  id="monitor-all"
                  checked={settings.monitorAll}
                  onCheckedChange={(v) => {
                    setSettings((prev) => {
                      const next = { ...prev, monitorAll: v }
                      if (v) {
                        next.excludeCategories = true
                        next.excludeTags = true
                        next.excludeTrackers = true
                      }
                      return next
                    })
                  }}
                />
              </div>


              <div className="grid gap-6 pt-2 animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="scope-categories">{t("preferences.reannounceOverview.form.categories")}</Label>
                    <Tabs
                      value={settings.excludeCategories ? "exclude" : "include"}
                      onValueChange={(v) => setSettings((prev) => ({ ...prev, excludeCategories: v === "exclude" }))}
                      className="h-7"
                    >
                      <TabsList className="h-7">
                        <TabsTrigger
                          value="include"
                          className="text-xs h-5 px-2"
                          disabled={settings.monitorAll}
                        >
                          {t("preferences.reannounceOverview.form.include")}
                        </TabsTrigger>
                        <TabsTrigger value="exclude" className="text-xs h-5 px-2">{t("preferences.reannounceOverview.form.exclude")}</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  </div>
                  <MultiSelect
                    options={categoryOptions}
                    selected={settings.categories}
                    onChange={(values) => setSettings((prev) => ({ ...prev, categories: values }))}
                    placeholder={t("preferences.reannounceOverview.form.selectCategories")}
                    creatable
                    onCreateOption={(value) => appendUniqueValue("categories", value)}
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="scope-tags">{t("preferences.reannounceOverview.form.tags")}</Label>
                    <Tabs
                      value={settings.excludeTags ? "exclude" : "include"}
                      onValueChange={(v) => setSettings((prev) => ({ ...prev, excludeTags: v === "exclude" }))}
                      className="h-7"
                    >
                      <TabsList className="h-7">
                        <TabsTrigger
                          value="include"
                          className="text-xs h-5 px-2"
                          disabled={settings.monitorAll}
                        >
                          {t("preferences.reannounceOverview.form.include")}
                        </TabsTrigger>
                        <TabsTrigger value="exclude" className="text-xs h-5 px-2">{t("preferences.reannounceOverview.form.exclude")}</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  </div>
                  <MultiSelect
                    options={tagOptions}
                    selected={settings.tags}
                    onChange={(values) => setSettings((prev) => ({ ...prev, tags: values }))}
                    placeholder={t("preferences.reannounceOverview.form.selectTags")}
                    creatable
                    onCreateOption={(value) => appendUniqueValue("tags", value)}
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="scope-trackers">{t("preferences.reannounceOverview.form.trackerDomains")}</Label>
                    <Tabs
                      value={settings.excludeTrackers ? "exclude" : "include"}
                      onValueChange={(v) => setSettings((prev) => ({ ...prev, excludeTrackers: v === "exclude" }))}
                      className="h-7"
                    >
                      <TabsList className="h-7">
                        <TabsTrigger
                          value="include"
                          className="text-xs h-5 px-2"
                          disabled={settings.monitorAll}
                        >
                          {t("preferences.reannounceOverview.form.include")}
                        </TabsTrigger>
                        <TabsTrigger value="exclude" className="text-xs h-5 px-2">{t("preferences.reannounceOverview.form.exclude")}</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  </div>
                  <MultiSelect
                    options={trackerOptions}
                    selected={selectedTrackerValues}
                    onChange={(values) => setSettings((prev) => ({ ...prev, trackers: normalizeTrackerDomains(values) }))}
                    placeholder={t("preferences.reannounceOverview.form.selectTrackerDomains")}
                    creatable
                    onCreateOption={(value) => appendUniqueValue("trackers", value)}
                    hideCheckIcon
                  />
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {!formId && (
        <div className="flex justify-end pt-4">
          <Button type="submit" pending={saveMutation.isPending}>
            {t("preferences.reannounceOverview.form.saveChanges")}
          </Button>
        </div>
      )}
    </div>
  )

  const activityContent = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h3 className="text-sm font-medium leading-none">{t("preferences.reannounceOverview.recentActivity")}</h3>
          <p className="text-sm text-muted-foreground">
            {activityEnabled
              ? t("preferences.reannounceOverview.form.activityEnabled")
              : t("preferences.reannounceOverview.form.activityDisabled")}
          </p>
        </div>
      </div>

      <ReannounceOutcomeFilter filter={outcome} events={allActivityEvents}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={activityQuery.isFetching}
              onClick={() => activityQuery.refetch()}
              aria-label={t("preferences.reannounceOverview.form.refresh")}
              className="ml-auto shrink-0"
            >
              <RefreshCcw className={cn("h-3.5 w-3.5", activityQuery.isFetching && "animate-spin")} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("preferences.reannounceOverview.form.refresh")}</TooltipContent>
        </Tooltip>
      </ReannounceOutcomeFilter>

      {activityQuery.isError ? (
        <div className="h-[150px] flex flex-col items-center justify-center border border-destructive/30 rounded-lg bg-destructive/10 text-center p-4">
          <p className="text-sm text-destructive">{t("preferences.reannounceOverview.failedToLoadActivity")}</p>
          <p className="text-xs text-destructive/70 mt-1">
            {t("preferences.reannounceOverview.checkConnectionToInstance")}
          </p>
        </div>
      ) : activityQuery.isLoading ? (
        <div className="h-[300px] flex items-center justify-center border rounded-lg bg-muted/40">
          <p className="text-sm text-muted-foreground">{t("preferences.reannounceOverview.loadingActivity")}</p>
        </div>
      ) : activityEvents.length === 0 ? (
        <div className="h-[300px] flex flex-col items-center justify-center border border-dashed rounded-lg bg-muted/40 text-center p-6">
          <p className="text-sm text-muted-foreground">{allActivityEvents.length > 0 ? t("preferences.reannounceOverview.noMatchingEventsFound") : t("preferences.reannounceOverview.noActivityRecordedYet")}</p>
          {activityEnabled && allActivityEvents.length === 0 && (
            <p className="text-xs text-muted-foreground/60 mt-1">
              {t("preferences.reannounceOverview.eventsWillAppear")}
            </p>
          )}
        </div>
      ) : (
        <ScrollArea className="h-[400px] rounded-md border bg-muted/20">
          <div className="divide-y divide-border">
            {activityEvents.map((event, index) => {
              const reason = translateReason(event.reason)
              return (
                <div key={`${event.hash}-${index}-${event.timestamp}`} className="p-4 hover:bg-muted/30 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="font-medium text-sm truncate max-w-[300px] sm:max-w-[400px] cursor-help">
                              {event.torrentName || event.hash}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p className="font-semibold">{event.torrentName || "N/A"}</p>
                          </TooltipContent>
                        </Tooltip>
                        <Badge variant={outcomeBadges[event.outcome].variant} className={cn("capitalize text-10 px-1.5 py-0 h-5", outcomeBadges[event.outcome].className)}>
                          {t(`preferences.reannounceOverview.outcomes.${event.outcome}`)}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <div className="flex items-center gap-1 bg-muted/60 px-1.5 py-0.5 rounded">
                          <span className="font-mono">{event.hash.substring(0, 7)}</span>
                          <CopyButton value={event.hash} label={t("preferences.activityRunDialog.hash")} className="size-5 text-muted-foreground hover:text-foreground" iconClassName="h-3 w-3" />
                        </div>
                        <span className="text-muted-foreground/40">•</span>
                        <span>{formatISOTimestamp(event.timestamp)}</span>
                      </div>

                      {(event.trackers || event.reason) && (
                        <div className="mt-2 space-y-1 bg-muted/40 p-2 rounded text-xs">
                          {event.trackers && (
                            <div className="flex items-start gap-2">
                              <span className="font-medium text-muted-foreground shrink-0">{t("preferences.reannounceOverview.form.trackersLabel")}</span>
                              <span className="text-foreground break-all">{event.trackers}</span>
                            </div>
                          )}
                          {reason && (
                            <div className="flex items-start gap-2">
                              <span className="font-medium text-muted-foreground shrink-0">{t("preferences.reannounceOverview.form.reasonLabel")}</span>
                              {formatErrorReason(reason) !== reason ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="text-foreground break-all cursor-help">{formatErrorReason(reason)}</span>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-md">
                                    <p className="break-all">{reason}</p>
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                <span className="text-foreground break-all">{reason}</span>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  )

  const enableWarningDialog = (
    <ReannounceEnableWarningDialog
      open={showEnableDialog}
      onOpenChange={handleEnableDialogChange}
      onConfirm={confirmEnable}
      confirming={saveMutation.isPending}
    />
  )

  if (variant === "embedded") {
    return (
      <>
        <form id={formId} onSubmit={handleSubmit} className="space-y-6">
          {headerContent}
          {settingsContent}
        </form>
        {enableWarningDialog}
      </>
    )
  }

  return (
    <>
      <form id={formId} onSubmit={handleSubmit}>
        <Card className="w-full">
          <CardHeader className="space-y-4">
            {headerContent}
          </CardHeader>
          <CardContent>
            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
              <div className="flex items-center justify-between mb-4">
                <TabsList className="grid w-full grid-cols-2 lg:w-[400px]">
                  <TabsTrigger value="settings">{t("preferences.reannounceOverview.form.settingsTab")}</TabsTrigger>
                  <TabsTrigger value="activity">{t("preferences.reannounceOverview.form.activityTab")}</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="settings" className="mt-0">
                {settingsContent}
              </TabsContent>
              <TabsContent value="activity" className="mt-0">
                {activityContent}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </form>
      {enableWarningDialog}
    </>
  )
}

interface NumberFieldProps {
  id: string
  label: string
  help: string
  value: number
  min: number
  max?: number
  onChange: (value: number) => void
}

function NumberField({ id, label, help, value, min, max, onChange }: NumberFieldProps) {
  const [inputValue, setInputValue] = useState<string>(() => String(value))

  useEffect(() => {
    setInputValue(String(value))
  }, [value])

  const sanitizeAndCommit = (rawValue: string) => {
    const parsed = Math.floor(Number(rawValue))
    let sanitized = !rawValue.trim() || !Number.isFinite(parsed) ? Math.max(min, value) : Math.max(min, parsed)
    if (max !== undefined) {
      sanitized = Math.min(max, sanitized)
    }
    if (sanitized !== value) {
      onChange(sanitized)
    }
    setInputValue(String(sanitized))
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Label htmlFor={id}>{label}</Label>
        <FieldHelp>{help}</FieldHelp>
      </div>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={inputValue}
        onChange={(event) => {
          const nextValue = event.target.value
          setInputValue(nextValue)

          const parsed = Math.floor(Number(nextValue))
          if (!nextValue.trim() || !Number.isFinite(parsed)) {
            return
          }
          onChange(parsed)
        }}
        onBlur={(event) => sanitizeAndCommit(event.target.value)}
        className="h-9"
      />
    </div>
  )
}

function cloneSettings(settings?: InstanceReannounceSettings): InstanceReannounceSettings {
  if (!settings) {
    return { ...DEFAULT_REANNOUNCE_SETTINGS }
  }
  return {
    enabled: settings.enabled,
    initialWaitSeconds: settings.initialWaitSeconds,
    reannounceIntervalSeconds: settings.reannounceIntervalSeconds,
    maxAgeSeconds: settings.maxAgeSeconds,
    maxRetries: settings.maxRetries,
    monitorAll: settings.monitorAll,
    excludeCategories: settings.excludeCategories,
    categories: [...settings.categories],
    excludeTags: settings.excludeTags,
    tags: [...settings.tags],
    excludeTrackers: settings.excludeTrackers,
    trackers: normalizeTrackerDomains(settings.trackers),
    aggressive: settings.aggressive,
  }
}

function sanitizeSettings(settings: InstanceReannounceSettings): InstanceReannounceSettings {
  const clamp = (value: number, fallback: number, min: number, max?: number) => {
    const parsed = Number.isFinite(value) ? Math.floor(value) : fallback
    const clamped = Math.max(min, parsed)
    return max !== undefined ? Math.min(max, clamped) : clamped
  }
  const normalizeList = (values: string[]) => values.map((value) => value.trim()).filter(Boolean)

  return {
    enabled: settings.enabled,
    initialWaitSeconds: clamp(settings.initialWaitSeconds, DEFAULT_REANNOUNCE_SETTINGS.initialWaitSeconds, REANNOUNCE_CONSTRAINTS.MIN_INITIAL_WAIT),
    reannounceIntervalSeconds: clamp(settings.reannounceIntervalSeconds, DEFAULT_REANNOUNCE_SETTINGS.reannounceIntervalSeconds, REANNOUNCE_CONSTRAINTS.MIN_INTERVAL),
    maxAgeSeconds: clamp(settings.maxAgeSeconds, DEFAULT_REANNOUNCE_SETTINGS.maxAgeSeconds, REANNOUNCE_CONSTRAINTS.MIN_MAX_AGE),
    maxRetries: clamp(settings.maxRetries, DEFAULT_REANNOUNCE_SETTINGS.maxRetries, REANNOUNCE_CONSTRAINTS.MIN_MAX_RETRIES, REANNOUNCE_CONSTRAINTS.MAX_MAX_RETRIES),
    monitorAll: settings.monitorAll,
    excludeCategories: settings.excludeCategories,
    categories: normalizeList(settings.categories),
    excludeTags: settings.excludeTags,
    tags: normalizeList(settings.tags),
    excludeTrackers: settings.excludeTrackers,
    trackers: normalizeTrackerDomains(settings.trackers),
    aggressive: settings.aggressive,
  }
}

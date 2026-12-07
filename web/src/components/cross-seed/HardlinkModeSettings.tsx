/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CrossSeedRouteForm, type RouteDraft } from "@/components/cross-seed/CrossSeedRouteForm"
import { countRoutedTorrents, RouteProtectionConfirmDialog } from "@/components/cross-seed/RouteProtectionConfirm"
import { useUnsavedMark, type UnsavedRef } from "@/components/cross-seed/unsaved"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useCrossSeedRoutes } from "@/hooks/useCrossSeedRoutes"
import { useInstances } from "@/hooks/useInstances"
import { api } from "@/lib/api"
import type { CrossSeedRouteStatus, Instance } from "@/types"
import { ChevronDown } from "lucide-react"
import { useCallback, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

function reflinkAllowed(instance: Instance): boolean {
  return instance.capabilities.write && instance.filesystemMode === "local"
}

function baseDirKey(dir: string): string {
  return dir.trim().normalize("NFC").replace(/(?<=.)([\\/])[\\/]+/g, "$1").replace(/(?<=.)[\\/]+$/, "")
}

export function HardlinkModeSettings({ unsavedRef }: { unsavedRef?: UnsavedRef }) {
  const { t } = useTranslation("crossseed")
  const { instances, updateInstance } = useInstances()
  const { data: routes = [] } = useCrossSeedRoutes()
  const [expandedInstances, setExpandedInstances] = useState<string[]>([])
  const [dirtyMap, setDirtyMap] = useState<Record<number, boolean>>({})
  const [routeDrafts, setRouteDrafts] = useState<Record<number, RouteDraft | null>>({})
  const [savingId, setSavingId] = useState<number | null>(null)
  type InstanceFormState = {
    useHardlinks: boolean
    useReflinks: boolean
    hardlinkBaseDir: string
    hardlinkDirPreset: "flat" | "by-tracker" | "by-instance"
    fallbackToRegularMode: boolean
  }
  const [formMap, setFormMap] = useState<Record<number, InstanceFormState>>({})
  const [isOpen, setIsOpen] = useState<boolean | undefined>(undefined)
  const [checking, setChecking] = useState(false)
  const [pendingSave, setPendingSave] = useState<{ instance: Instance; crossSeedName: string; routedTorrents: number | null; expected: CrossSeedRouteStatus } | null>(null)

  const activeInstances = useMemo(
    () => (instances ?? []).filter((inst) => inst.isActive),
    [instances]
  )

  if (isOpen === undefined && instances !== undefined) {
    setIsOpen(activeInstances.length <= 3)
  }

  useUnsavedMark(unsavedRef, Object.values(dirtyMap).some(Boolean) || Object.values(routeDrafts).some(draft => draft !== null))

  const instanceName = (id: number) => instances?.find(other => other.id === id)?.name ?? ""

  const getForm = useCallback((instance: Instance) => {
    return formMap[instance.id] ?? {
      useHardlinks: instance.useHardlinks,
      useReflinks: instance.useReflinks,
      hardlinkBaseDir: instance.hardlinkBaseDir || "",
      hardlinkDirPreset: instance.hardlinkDirPreset || "flat",
      fallbackToRegularMode: instance.fallbackToRegularMode ?? false,
    }
  }, [formMap])

  const handleFormChange = <K extends keyof InstanceFormState>(
    instanceId: number,
    field: K,
    value: InstanceFormState[K],
    currentForm: InstanceFormState
  ) => {
    setFormMap((prev) => ({
      ...prev,
      [instanceId]: {
        ...currentForm,
        [field]: value,
      },
    }))
    setDirtyMap((prev) => ({ ...prev, [instanceId]: true }))
  }

  const handleModeChange = (
    instanceId: number,
    mode: "regular" | "hardlink" | "reflink",
    currentForm: InstanceFormState
  ) => {
    setFormMap((prev) => ({
      ...prev,
      [instanceId]: {
        ...currentForm,
        useHardlinks: mode === "hardlink",
        useReflinks: mode === "reflink",
      },
    }))
    setDirtyMap((prev) => ({ ...prev, [instanceId]: true }))
  }

  const handleSave = (instance: Instance) => {
    const form = getForm(instance)

    if ((form.useHardlinks && !instance.capabilities.write) || (form.useReflinks && !reflinkAllowed(instance))) {
      const mode = form.useReflinks ? "reflink" : "hardlink"
      toast.error(t("toast.cannotEnableMode", { mode }), {
        description: t("toast.noLocalFilesystemAccess", { name: instance.name }),
      })
      return
    }

    if ((form.useHardlinks || form.useReflinks) && !form.hardlinkBaseDir.trim()) {
      const mode = form.useReflinks ? "reflink" : "hardlink"
      toast.error(t("toast.cannotEnableMode", { mode }), {
        description: t("toast.baseDirRequired"),
      })
      return
    }

    if (form.useHardlinks || form.useReflinks) {
      setChecking(true)
      void api.getCrossSeedRoute(instance.id)
        .then(route => {
          const kept = form.hardlinkBaseDir.split(",").map(baseDirKey)
          const removed = route?.rows.filter(row => !kept.includes(baseDirKey(row.baseDir))) ?? []
          if (!route || !removed.length) return saveInstance(instance)
          const crossSeedName = instances?.find(i => i.id === route.crossSeedInstanceId)?.name ?? ""
          setPendingSave({ instance, crossSeedName, routedTorrents: countRoutedTorrents(removed), expected: route })
        })
        .catch((error: Error) => toast.error(t("routeConfirm.routeReadFailed", { source: instance.name }), { description: error.message }))
        .finally(() => setChecking(false))
      return
    }
    saveInstance(instance)
  }

  const saveInstance = (instance: Instance, settled?: { resolve: () => void; reject: (error: unknown) => void }) => {
    const form = getForm(instance)
    setSavingId(instance.id)
    updateInstance({
      id: instance.id,
      data: {
        name: instance.name,
        host: instance.host,
        username: instance.username,
        useHardlinks: form.useHardlinks,
        useReflinks: form.useReflinks,
        hardlinkBaseDir: form.hardlinkBaseDir,
        hardlinkDirPreset: form.hardlinkDirPreset,
        fallbackToRegularMode: form.fallbackToRegularMode,
      },
    }, {
      onSuccess: () => {
        toast.success(t("toast.settingsSaved"), {
          description: instance.name,
        })
        setDirtyMap((prev) => ({ ...prev, [instance.id]: false }))
        settled?.resolve()
      },
      onError: (error) => {
        toast.error(t("toast.failedToSaveSettings"), {
          description: error instanceof Error ? error.message : t("toast.unknownError"),
        })
        settled?.reject(error)
      },
      onSettled: () => setSavingId((current) => current === instance.id ? null : current),
    })
  }

  if (!activeInstances.length) {
    return (
      <Collapsible className="rounded-lg border border-border/70 bg-muted/40">
        <CollapsibleTrigger className="flex w-full items-center justify-between p-4 font-medium [&[data-state=open]>svg]:rotate-180">
          <span>{t("rules.hardlinkReflink")}</span>
          <ChevronDown className="h-4 w-4 transition-transform duration-200" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t border-border/70 p-4 pt-4 space-y-4">
            <p className="text-sm text-muted-foreground">{t("rules.noActiveInstances")}</p>
          </div>
        </CollapsibleContent>
      </Collapsible>
    )
  }

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className="rounded-lg border border-border/70 bg-muted/40">
      <CollapsibleTrigger className="flex w-full items-center justify-between p-4 font-medium [&[data-state=open]>svg]:rotate-180">
        <span>{t("rules.hardlinkReflink")}</span>
        <ChevronDown className="h-4 w-4 transition-transform duration-200" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="text-xs text-muted-foreground px-4">
          {t("rules.hardlinkDescription")}{" "}
          <strong>{t("rules.reflinkNote")}</strong>
        </p>
        <div className="border-t border-border/70 p-4 space-y-4">

          <Accordion
            type="multiple"
            value={expandedInstances}
            onValueChange={setExpandedInstances}
            className="space-y-2"
          >
            {activeInstances.map((instance) => {
              const form = getForm(instance)
              const isDirty = dirtyMap[instance.id] ?? false
              const routeDraft = routeDrafts[instance.id] ?? null
              const saving = savingId === instance.id
              const routesTo = routes.find(route => route.sourceInstanceId === instance.id)
              const receivesFrom = routes.filter(route => route.crossSeedInstanceId === instance.id).map(route => instanceName(route.sourceInstanceId))
              const canEnableModes = instance.capabilities.write
              const canEnableReflink = reflinkAllowed(instance)

              return (
                <AccordionItem
                  key={instance.id}
                  value={String(instance.id)}
                  className="border border-border/70 rounded-lg bg-background/50"
                >
                  <AccordionTrigger className="px-4 py-3 hover:no-underline">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 flex-1 min-w-0">
                      <span className="font-medium truncate min-w-0 max-w-full">{instance.name}</span>
                      {form.useHardlinks && (
                        <Badge variant="outline" className="shrink-0 bg-chart-2/10 border-chart-2/30">
                          {t("rules.hardlink")}
                        </Badge>
                      )}
                      {form.useReflinks && (
                        <Badge variant="outline" className="shrink-0 bg-chart-5/10 border-chart-5/30">
                          {t("rules.reflink")}
                        </Badge>
                      )}
                      {!canEnableModes && (
                        <Badge variant="outline" className="shrink-0 bg-muted text-muted-foreground border-muted-foreground/30">
                          {t("rules.noLocalAccess")}
                        </Badge>
                      )}
                      {routesTo && (
                        <Badge variant="info" size="sm" className="min-w-0 max-w-full">
                          <TruncatedText openOnTap={false}>{t("routeForm.routesTo", { name: instanceName(routesTo.crossSeedInstanceId) })}</TruncatedText>
                        </Badge>
                      )}
                      {receivesFrom.length > 0 && (
                        <Badge variant="info" size="sm" className="min-w-0 max-w-full">
                          <TruncatedText openOnTap={false}>{t("routeForm.receivesFrom", { names: receivesFrom.join(", ") })}</TruncatedText>
                        </Badge>
                      )}
                      {(isDirty || routeDraft !== null) && (
                        <Badge variant="warning" size="sm" className="shrink-0">
                          {t("form.unsavedShort")}
                        </Badge>
                      )}
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="px-4 pb-4">
                    <div className="space-y-4 pt-2">
                      <div className="space-y-2">
                        <Label>{t("rules.crossSeedMode")}</Label>
                        {!canEnableModes && (
                          <p className="text-xs text-muted-foreground">
                            {t("rules.enableLocalFilesystem")}
                          </p>
                        )}
                        <RadioGroup
                          value={form.useReflinks ? "reflink" : form.useHardlinks ? "hardlink" : "regular"}
                          onValueChange={(value) => handleModeChange(instance.id, value as "regular" | "hardlink" | "reflink", form)}
                          disabled={saving || checking}
                          className="space-y-2"
                        >
                          <div className="flex items-start gap-3">
                            <RadioGroupItem value="regular" id={`mode-regular-${instance.id}`} className="mt-0.5" />
                            <div className="space-y-0.5 flex-1">
                              <Label htmlFor={`mode-regular-${instance.id}`} className="cursor-pointer">{t("rules.regular")}</Label>
                              <p className="text-xs text-muted-foreground">{t("rules.regularDescription")}</p>
                            </div>
                          </div>
                          <div className="flex items-start gap-3">
                            <RadioGroupItem
                              value="hardlink"
                              id={`mode-hardlink-${instance.id}`}
                              className="mt-0.5"
                              disabled={!canEnableModes}
                            />
                            <div className="space-y-0.5 flex-1">
                              <Label htmlFor={`mode-hardlink-${instance.id}`} className={`cursor-pointer ${!canEnableModes ? "text-muted-foreground" : ""}`}>{t("rules.hardlink")}</Label>
                              <p className="text-xs text-muted-foreground">{t("rules.hardlinkDescription2")}</p>
                            </div>
                          </div>
                          <div className="flex items-start gap-3">
                            <RadioGroupItem
                              value="reflink"
                              id={`mode-reflink-${instance.id}`}
                              className="mt-0.5"
                              disabled={!canEnableReflink}
                            />
                            <div className="space-y-0.5 flex-1">
                              <Label htmlFor={`mode-reflink-${instance.id}`} className={`cursor-pointer ${!canEnableReflink ? "text-muted-foreground" : ""}`}>{t("rules.reflink")}</Label>
                              <p className="text-xs text-muted-foreground">{t("rules.reflinkDescription")}</p>
                            </div>
                          </div>
                        </RadioGroup>
                      </div>

                      {(form.useHardlinks || form.useReflinks) && (
                        <>
                          <Separator />

                          <div className="space-y-4">
                            <div className="space-y-2">
                              <div className="flex items-center gap-1.5">
                                <Label>{t("rules.baseDirectories")}</Label>
                                <FieldHelp>{t("rules.baseDirectoriesDescription")}</FieldHelp>
                              </div>
                              <Input
                                placeholder={t("rules.baseDirectoriesPlaceholder")}
                                value={form.hardlinkBaseDir}
                                onChange={(e) => handleFormChange(instance.id, "hardlinkBaseDir", e.target.value, form)}
                                disabled={checking}
                              />
                            </div>

                            <div className="space-y-2">
                              <Label>{t("rules.directoryOrganization")}</Label>
                              <Select
                                value={form.hardlinkDirPreset}
                                onValueChange={(value: "flat" | "by-tracker" | "by-instance") =>
                                  handleFormChange(instance.id, "hardlinkDirPreset", value, form)
                                }
                                disabled={checking}
                              >
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="flat">{t("rules.flat")}</SelectItem>
                                  <SelectItem value="by-tracker">{t("rules.byTracker")}</SelectItem>
                                  <SelectItem value="by-instance">{t("rules.byInstance")}</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="flex items-center gap-3">
                              <Checkbox
                                id={`fallback-${instance.id}`}
                                checked={form.fallbackToRegularMode}
                                onCheckedChange={(checked) =>
                                  handleFormChange(instance.id, "fallbackToRegularMode", checked === true, form)
                                }
                                disabled={checking}
                              />
                              <div className="flex items-center gap-1.5">
                                <Label htmlFor={`fallback-${instance.id}`} className="cursor-pointer">
                                  {t("rules.fallbackToRegular")}
                                </Label>
                                <FieldHelp>
                                  {t("rules.fallbackDescription", { mode: form.useReflinks ? t("rules.reflink") : t("rules.hardlink") })}
                                </FieldHelp>
                              </div>
                            </div>
                          </div>
                        </>
                      )}

                      {isDirty && (
                        <Button
                          size="sm"
                          onClick={() => handleSave(instance)}
                          pending={saving}
                          disabled={checking || savingId !== null}
                        >
                          {t("rules.saveInstance", { instance: instance.name })}
                        </Button>
                      )}

                      <CrossSeedRouteForm
                        instance={instance}
                        localWrite={canEnableReflink}
                        draft={routeDraft}
                        onDraftChange={(draft) => setRouteDrafts(prev => ({ ...prev, [instance.id]: draft }))}
                      />
                    </div>
                  </AccordionContent>
                </AccordionItem>
              )
            })}
          </Accordion>
        </div>
      </CollapsibleContent>
      <RouteProtectionConfirmDialog
        open={pendingSave !== null}
        onOpenChange={(open) => !open && setPendingSave(null)}
        sourceName={pendingSave?.instance.name ?? ""}
        crossSeedName={pendingSave?.crossSeedName ?? ""}
        routedTorrents={pendingSave?.routedTorrents}
        confirmLabel={t("rules.saveInstance", { instance: pendingSave?.instance.name ?? "" })}
        retryCheck={pendingSave ? { sourceId: pendingSave.instance.id, expected: pendingSave.expected } : undefined}
        onConfirm={() => pendingSave ? new Promise<void>((resolve, reject) => saveInstance(pendingSave.instance, { resolve, reject })) : undefined}
      />
    </Collapsible>
  )
}

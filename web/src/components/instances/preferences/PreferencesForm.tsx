/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TabsContent } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useInstancePreferences } from "@/hooks/useInstancePreferences"
import { api, APIError } from "@/lib/api"
import { formatErrorMessage } from "@/lib/format-error-message"
import type { AppPreferences, PreferenceField } from "@/types"
import { useQueryClient } from "@tanstack/react-query"
import { memo, useState, type FormEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { preferenceTabLabels } from "./labels"
import { changedValues, type PreferenceDraft, type PreferenceValues } from "./preferenceDraft"
import { PreferenceSection } from "./PreferenceSection"
import { labelsOf, networkBindingKey, preferenceTabsOf, preferenceViewKey } from "./preferenceView"
import { PreferencesFormShell } from "./PreferencesFormShell"
import { NetworkBindingWidget, preferenceWidgets } from "./PreferenceWidgets"

const WIDE_CONTROLS = new Set<PreferenceField["control"]>(["switch", "list", "watchFolders"])

const NETWORK_BINDING_PARTS = new Set(["current_interface_address", "current_interface_name"])

const FOLDED_SECTIONS = new Set(["libtorrent"])

type PreferenceTab = PreferenceField["tab"]

interface PreferencesFormProps {
  instanceId: number
  fields: PreferenceField[] | undefined
  placeholder: ReactNode
  draft: PreferenceDraft
  onChange: (key: string, value: unknown) => void
  onSaved: (changed: PreferenceValues) => void
}

export function PreferencesForm({ fields, placeholder, ...props }: PreferencesFormProps) {
  return fields ? <LoadedPreferencesForm fields={fields} {...props} /> : placeholder
}

function LoadedPreferencesForm({ instanceId, fields, draft, onChange, onSaved }: Omit<PreferencesFormProps, "placeholder"> & { fields: PreferenceField[] }) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const { updatePreferences, isUpdating } = useInstancePreferences(instanceId, { enabled: false })
  const [filters, setFilters] = useState<Partial<Record<PreferenceTab, string>>>({})
  const { saved, values } = draft
  const changed = changedValues(draft)
  const changedCount = Object.keys(changed).length

  const byKey = new Map(fields.map(field => [field.key, field]))
  const valueOf = (field: PreferenceField) => !field.readOnly && field.key in values ? values[field.key] : field.value
  const parentOf = (field: PreferenceField) => field.dependsOn ? byKey.get(field.dependsOn) : undefined
  const isEnabled = (field: PreferenceField): boolean => {
    const parent = parentOf(field)
    return !parent || (valueOf(parent) === true && isEnabled(parent))
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (changedCount === 0) return
    try {
      await updatePreferences(changed as Partial<AppPreferences>)
    } catch (error) {
      const held = error instanceof APIError && error.code === "torrent_held"
      const reason = error instanceof Error ? formatErrorMessage(error.message) : undefined
      toast.error(t("preferences.toast.saveFailed"), {
        description: held ? t("preferences.toast.held") : reason,
      })
      return
    }
    onSaved(changed)
    void queryClient.invalidateQueries({ queryKey: preferenceViewKey(instanceId) })
    void queryClient.invalidateQueries({ queryKey: networkBindingKey(instanceId) })
    toast.success(t("preferences.toast.saved"))
  }

  const renderField = (field: PreferenceField) => field.optionSource === "networkInterfaces" ? (
    <div key={field.key} className="md:col-span-2">
      <NetworkBindingWidget
        instanceId={instanceId}
        interfaceLabels={labelsOf(field)!}
        addressLabels={preferenceTabLabels.advanced.fields.current_interface_address}
        iface={String(values.current_network_interface ?? "")}
        address={String(values.current_interface_address ?? "")}
        interfaceName={values.current_network_interface === byKey.get("current_network_interface")?.value
          ? String(byKey.get("current_interface_name")?.value ?? "")
          : ""}
        onChange={onChange}
      />
    </div>
  ) : (
    <PreferenceRow
      key={field.key}
      instanceId={instanceId}
      field={field}
      value={valueOf(field)}
      disabled={field.readOnly === true}
      onChange={onChange}
    />
  )

  return preferenceTabsOf(fields).map(tab => {
    const tabLabels = preferenceTabLabels[tab]
    const filter = (filters[tab] ?? "").trim().toLocaleLowerCase()
    const matchesLabel = (labelKey: string) => t(labelKey).toLocaleLowerCase().includes(filter)
    const matches = (field: PreferenceField) => {
      const labels = labelsOf(field)
      return labels !== undefined && (!filter || matchesLabel(labels.labelKey) ||
        (field.optionSource === "networkInterfaces" && matchesLabel(preferenceTabLabels.advanced.fields.current_interface_address.labelKey)))
    }
    const shown = new Set<string>()
    for (const field of fields) {
      if (field.tab !== tab || !matches(field)) continue
      shown.add(field.key)
      for (let parent = filter ? parentOf(field) : undefined; parent; parent = parentOf(parent)) {
        shown.add(parent.key)
      }
    }
    const sections = new Map<string, PreferenceField[]>()
    for (const field of fields) {
      if (field.tab === tab && !NETWORK_BINDING_PARTS.has(field.key) && (field.readOnly || isEnabled(field)) && shown.has(field.key)) {
        sections.set(field.section, [...sections.get(field.section) ?? [], field])
      }
    }

    return (
      <TabsContent key={tab} value={tab} className="mt-6 flex min-h-0 flex-1 flex-col overflow-hidden">
        <PreferencesFormShell
          onSubmit={save}
          footer={(
            <Button type="submit" pending={isUpdating} disabled={changedCount === 0} className="min-w-32">
              {changedCount > 0 ? t("preferences.common.saveCount", { count: changedCount }) : t("preferences.common.saveChanges")}
            </Button>
          )}
        >
          <div className="space-y-8">
            <Input
              type="search"
              value={filters[tab] ?? ""}
              onChange={(event) => setFilters(previous => ({ ...previous, [tab]: event.target.value }))}
              placeholder={t("preferences.dialog.filterPlaceholder")}
              aria-label={t("preferences.dialog.filterPlaceholder")}
              className="md:max-w-sm"
            />
            {sections.size === 0 && (
              <p className="text-sm text-muted-foreground">{t("preferences.dialog.filterEmpty")}</p>
            )}
            {[...sections].map(([section, sectionFields]) => {
              const sectionLabels = tabLabels.sections[section]
              return (
                <PreferenceSection
                  key={section}
                  labelKey={sectionLabels?.labelKey}
                  descriptionKey={sectionLabels?.descriptionKey}
                  folded={FOLDED_SECTIONS.has(section) && !filter}
                  count={sectionFields.length}
                >
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {sectionFields.map(renderField)}
                  </div>
                  {section === "emailNotification" && (
                    <SendTestEmailButton instanceId={instanceId} disabled={saved.mail_notification_enabled !== true} />
                  )}
                  {section === "runExternalProgram" && (
                    <AutorunPlaceholders supportsTorrentAdded={byKey.has("autorun_on_torrent_added_enabled")} />
                  )}
                </PreferenceSection>
              )
            })}
          </div>
        </PreferencesFormShell>
      </TabsContent>
    )
  })
}

interface PreferenceRowProps {
  instanceId: number
  field: PreferenceField
  value: unknown
  disabled: boolean
  onChange: (key: string, value: unknown) => void
}

const PreferenceRow = memo(function PreferenceRow({ instanceId, field, value, disabled, onChange }: PreferenceRowProps) {
  const { t } = useTranslation("instances")
  const Widget = preferenceWidgets[field.control]
  const labels = labelsOf(field)!
  return (
    <div className={WIDE_CONTROLS.has(field.control) ? "md:col-span-2" : undefined}>
      <Widget
        id={`preference-${field.key}`}
        instanceId={instanceId}
        field={field}
        labels={labels}
        value={value}
        onChange={next => onChange(field.key, next)}
        disabled={disabled}
      />
      {field.readOnly && labels.readOnlyNoteKey && <p className="mt-1 text-xs text-muted-foreground">{t(labels.readOnlyNoteKey)}</p>}
    </div>
  )
})

function SendTestEmailButton({ instanceId, disabled }: { instanceId: number; disabled: boolean }) {
  const { t } = useTranslation("instances")
  const { data: capabilities } = useInstanceCapabilities(instanceId)
  const [isSending, setIsSending] = useState(false)
  if (!capabilities?.supportsTestEmail) return null

  const send = async () => {
    setIsSending(true)
    try {
      await api.sendTestEmail(instanceId)
      toast.success(t("preferences.toast.testEmailQueued"), { description: t("preferences.toast.testEmailQueuedDescription") })
    } catch (error) {
      toast.error(t("preferences.toast.testEmailFailed"), {
        description: error instanceof Error ? formatErrorMessage(error.message) : undefined,
      })
    } finally {
      setIsSending(false)
    }
  }

  return (
    <Tooltip disabled={!disabled}>
      <TooltipTrigger asChild>
        <span className="inline-flex" tabIndex={disabled ? 0 : undefined}>
          <Button type="button" variant="outline" disabled={disabled} pending={isSending} onClick={send}>
            {t("preferences.fields.sendTestEmail")}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("preferences.fields.sendTestEmailSaveFirst")}</TooltipContent>
    </Tooltip>
  )
}

const LEGACY_AUTORUN_PLACEHOLDERS = [
  { token: "%N", labelKey: "preferences.fileManagement.placeholderLabels.torrentName" },
  { token: "%L", labelKey: "preferences.fileManagement.placeholderLabels.category" },
  { token: "%G", labelKey: "preferences.fileManagement.placeholderLabels.tags" },
  { token: "%F", labelKey: "preferences.fileManagement.placeholderLabels.contentPath" },
  { token: "%R", labelKey: "preferences.fileManagement.placeholderLabels.rootPath" },
  { token: "%D", labelKey: "preferences.fileManagement.placeholderLabels.savePath" },
  { token: "%C", labelKey: "preferences.fileManagement.placeholderLabels.numberOfFiles" },
  { token: "%Z", labelKey: "preferences.fileManagement.placeholderLabels.torrentSize" },
  { token: "%T", labelKey: "preferences.fileManagement.placeholderLabels.currentTracker" },
  { token: "%I", labelKey: "preferences.fileManagement.placeholderLabels.infoHashV1" },
]

const MODERN_AUTORUN_PLACEHOLDERS = [
  ...LEGACY_AUTORUN_PLACEHOLDERS.slice(0, -1),
  { token: "%I", labelKey: "preferences.fileManagement.placeholderLabels.infoHashV1Optional" },
  { token: "%J", labelKey: "preferences.fileManagement.placeholderLabels.infoHashV2Optional" },
  { token: "%K", labelKey: "preferences.fileManagement.placeholderLabels.torrentId" },
]

function AutorunPlaceholders({ supportsTorrentAdded }: { supportsTorrentAdded: boolean }) {
  const { t } = useTranslation("instances")
  const placeholders = supportsTorrentAdded ? MODERN_AUTORUN_PLACEHOLDERS : LEGACY_AUTORUN_PLACEHOLDERS
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t("preferences.fileManagement.supportedPlaceholders")}</p>
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs text-muted-foreground sm:grid-cols-2">
        {placeholders.map(item => (
          <div key={item.token}>
            <code className="font-mono text-foreground">{item.token}</code> {t(item.labelKey)}
          </div>
        ))}
      </div>
    </div>
  )
}

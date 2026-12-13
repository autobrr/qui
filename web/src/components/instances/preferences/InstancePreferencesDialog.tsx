/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DeleteInstanceDialog } from "@/components/instances/DeleteInstanceDialog"
import { FormPlaceholder } from "@/components/kit/Placeholder"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TruncatedText } from "@/components/ui/truncated-text"
import { valuesOf } from "@/hooks/useInstancePreferences"
import { useInstances, useInstancesChecking } from "@/hooks/useInstances"
import { formatErrorMessage } from "@/lib/format-error-message"
import { instanceConnection, type InstanceConnection } from "@/lib/instances"
import { cn } from "@/lib/utils"
import type { Instance, PreferenceField } from "@/types"
import { Cog, Download, Gauge, Globe, KeyRound, MoreVertical, Power, Radar, RefreshCw, Rss, Server, Settings, SlidersHorizontal, Trash2, Wifi, type LucideIcon } from "lucide-react"
import { lazy, Suspense, useReducer, useState } from "react"

import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { InstanceSettingsPanel } from "./InstanceSettingsPanel"
import { InstanceSSHPanel } from "./InstanceSSHPanel"
import { preferenceTabLabels } from "./labels"
import { changedTabs, changedValues, draftOf, preferenceDraftReducer, type PreferenceValues } from "./preferenceDraft"
import { loadPreferencesForm, PREFERENCE_VIEW_FRESH_MS, preferenceTabsOf, usePreferenceView } from "./preferenceView"

const PreferencesForm = lazy(() => loadPreferencesForm().then(m => ({ default: m.PreferencesForm })))

const NO_VALUES: PreferenceValues = {}

const OWN_TABS = new Set(["instance", "ssh"])

const CONNECTION_BADGE = {
  off: { variant: "outline", labelKey: "card.status.disabled" },
  connecting: { variant: "warning", labelKey: "card.status.connecting" },
  connected: { variant: "success", labelKey: "card.status.connected" },
  disconnected: { variant: "destructive", labelKey: "card.status.disconnected" },
} as const satisfies Record<InstanceConnection, { variant: "outline" | "warning" | "success" | "destructive"; labelKey: string }>

const TAB_ICONS: Record<PreferenceField["tab"], LucideIcon> = {
  behavior: SlidersHorizontal,
  downloads: Download,
  connection: Wifi,
  speed: Gauge,
  bittorrent: Radar,
  rss: Rss,
  webui: Globe,
  advanced: Settings,
}

interface InstancePreferencesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  instanceName: string
  instance?: Instance
  defaultTab?: string
}

interface PreferenceTabsProps {
  instanceId: number
  instance?: Instance
  isBootSnapshot?: boolean
  instanceError?: Error | null
  isFetchingInstance?: boolean
  onRetryInstance?: () => void
  defaultTab?: string
  onEnable: (then: () => void) => void
}

function PreferenceTabs({
  instanceId,
  instance,
  isBootSnapshot,
  instanceError,
  isFetchingInstance,
  onRetryInstance,
  defaultTab,
  onEnable,
}: PreferenceTabsProps) {
  const { t } = useTranslation("instances")
  const view = usePreferenceView(instanceId)
  const [openedAt] = useState(Date.now)
  const [tab, setTab] = useState(defaultTab ?? "instance")
  const [draft, dispatch] = useReducer(preferenceDraftReducer, null)
  const fields = view.data && view.dataUpdatedAt >= openedAt - PREFERENCE_VIEW_FRESH_MS ? view.data : undefined
  const tabs = fields ? preferenceTabsOf(fields) : []
  const start = fields ? valuesOf(fields) : NO_VALUES
  const current = draftOf(draft, start)
  const dirtyTabs = fields ? changedTabs(fields, changedValues(current)) : new Set<string>()
  const failed = !fields && view.isError
  const instanceOff = instance?.isActive === false

  const failure = failed && (instanceOff ? (
    <span className="flex shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground sm:text-sm" role="alert">
      {t("preferences.dialog.disabledFallback")}
      <Button variant="ghost" size="sm" onClick={() => onEnable(() => void view.refetch())}>
        <Power />
        {t("preferences.dialog.actions.enableInstance")}
      </Button>
    </span>
  ) : (
    <span className="flex shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground sm:text-sm" role="alert">
      {formatErrorMessage(view.error?.message)}
      <Button variant="ghost" size="sm" pending={view.isFetching} onClick={() => view.refetch()}>
        <RefreshCw />
        {t("preferences.dialog.retry")}
      </Button>
    </span>
  ))

  const placeholder = !OWN_TABS.has(tab) && (
    <TabsContent value={tab} className="mt-6 flex min-h-0 flex-1 flex-col">
      {failed ? <div className="py-8">{failure}</div> : <FormPlaceholder fields={6} className="md:pr-4" />}
    </TabsContent>
  )

  const instanceFallback = instanceError ? (
    <div className="py-8">
      <span className="flex shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground sm:text-sm" role="alert">
        {formatErrorMessage(instanceError.message)}
        <Button variant="ghost" size="sm" pending={isFetchingInstance} onClick={onRetryInstance}>
          <RefreshCw />
          {t("preferences.dialog.retry")}
        </Button>
      </span>
    </div>
  ) : (
    <FormPlaceholder fields={6} className="md:pr-4" />
  )

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex w-full min-h-0 flex-1 flex-col">
      <div className="relative shrink-0">
        <TabsList className="flex w-full justify-start overflow-x-auto h-11 sm:h-9">
          <TabsTrigger value="instance" className={cn("flex items-center gap-1.5 shrink-0", tabs.length === 0 && "flex-none")}>
            <Server className="h-4 w-4" />
            <span className="text-xs sm:text-sm">{t("preferences.dialog.tabs.instance")}</span>
          </TabsTrigger>
          <TabsTrigger value="ssh" className={cn("flex items-center gap-1.5 shrink-0", tabs.length === 0 && "flex-none")}>
            <KeyRound className="h-4 w-4" />
            <span className="text-xs sm:text-sm">{t("preferences.dialog.tabs.ssh")}</span>
            {instance?.sshUsername && (
              <Badge size="sm" variant={instance.sshHostKeyPinned ? "success" : "warning"}>
                {instance.sshHostKeyPinned ? t("preferences.dialog.tabs.sshState.ready") : t("preferences.dialog.tabs.sshState.unpinned")}
              </Badge>
            )}
          </TabsTrigger>
          <div className="h-6 w-px bg-muted-foreground/50 mx-1 sm:mx-2 self-center shrink-0" />
          {tabs.map(tab => {
            const Icon = TAB_ICONS[tab]
            return (
              <TabsTrigger key={tab} value={tab} className="flex items-center gap-1.5 shrink-0">
                <Icon className="h-4 w-4" />
                <span className="text-xs sm:text-sm">{t(preferenceTabLabels[tab].labelKey)}</span>
                {dirtyTabs.has(tab) && (
                  <>
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                    <span className="sr-only">{t("preferences.dialog.unsavedChanges")}</span>
                  </>
                )}
              </TabsTrigger>
            )
          })}
          {!fields && (failed ? failure : (
            <span className="flex shrink-0 items-center gap-6 px-3" role="status" aria-label={t("preferences.dialog.loadingFallback")}>
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3.5 w-14" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3.5 w-10" />
              <Skeleton className="h-3.5 w-16" />
            </span>
          ))}
        </TabsList>
      </div>

      <TabsContent value="instance" className="mt-6 flex min-h-0 flex-1 flex-col">
        <div className="space-y-1 mb-6 shrink-0">
          <h3 className="text-lg font-medium">{t("preferences.dialog.sections.instanceConfig.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("preferences.dialog.sections.instanceConfig.description")}</p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {isBootSnapshot ? (
            instanceFallback
          ) : instance ? (
            <InstanceSettingsPanel key={instance.id} instance={instance} />
          ) : (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {t("preferences.dialog.instanceNotAvailable")}
            </p>
          )}
        </div>
      </TabsContent>

      <TabsContent value="ssh" className="mt-6 flex min-h-0 flex-1 flex-col">
        <div className="space-y-1 mb-6 shrink-0">
          <h3 className="text-lg font-medium">{t("preferences.dialog.sections.ssh.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("preferences.dialog.sections.ssh.description")}</p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {isBootSnapshot ? (
            instanceFallback
          ) : instance ? (
            <InstanceSSHPanel key={instance.id} instance={instance} />
          ) : (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {t("preferences.dialog.instanceNotAvailable")}
            </p>
          )}
        </div>
      </TabsContent>

      <Suspense fallback={placeholder}>
        <PreferencesForm
          key={instanceId}
          instanceId={instanceId}
          fields={fields}
          placeholder={placeholder}
          draft={current}
          onChange={(key, value) => fields && dispatch({ type: "set", key, value, fields, start })}
          onSaved={(changed) => dispatch({ type: "saved", changed, start })}
        />
      </Suspense>
    </Tabs>
  )
}

export function InstancePreferencesDialog({
  open,
  onOpenChange,
  instanceId,
  instanceName,
  instance,
  defaultTab,
}: InstancePreferencesDialogProps) {
  const { t } = useTranslation("instances")
  const { instances, isBootSnapshot, error, isFetching, refetch, setInstanceStatus, isDeleting, isUpdatingStatus, updatingStatusId } = useInstances()
  const checking = useInstancesChecking()
  const listed = instances?.find(i => i.id === instanceId)
  const currentInstance = listed ?? instance
  const displayInstanceName = currentInstance?.name ?? instanceName
  const [removal, setRemoval] = useState({ open: false, session: 0 })
  const connection = listed && instanceConnection(listed, checking.has(listed.id))

  const setActive = (isActive: boolean, then?: () => void) => {
    if (!currentInstance) return
    setInstanceStatus({ id: currentInstance.id, isActive }, {
      onSuccess: () => then?.(),
      onError: (error) => {
        toast.error(t("card.toast.statusUpdateFailedTitle"), {
          description: error instanceof Error ? formatErrorMessage(error.message) : t("card.toast.statusUpdateFailedDescription"),
        })
      },
    })
  }

  const isStatusUpdating = currentInstance && isUpdatingStatus && updatingStatusId === currentInstance.id

  return (
    <>
      <ResponsiveDialog
        kind="form"
        size="xl"
        bodyScroll="none"
        open={open}
        onOpenChange={onOpenChange}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        headerStart={<Cog className="size-5 shrink-0" aria-hidden="true" />}
        title={t("preferences.dialog.title")}
        headerAction={currentInstance && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="mr-2 -mt-1.5"
                aria-label={t("preferences.dialog.actions.instanceActions")}
              >
                <MoreVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => setActive(!currentInstance.isActive)}
                disabled={isStatusUpdating}
              >
                <Power className={cn("mr-2 h-4 w-4", !currentInstance.isActive && "text-destructive")} />
                {isStatusUpdating ? t("preferences.dialog.actions.updating") : currentInstance.isActive ? t("preferences.dialog.actions.disableInstance") : t("preferences.dialog.actions.enableInstance")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setRemoval(previous => ({ open: true, session: previous.session + 1 }))}
                disabled={isDeleting}
                className="text-destructive"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t("preferences.dialog.actions.deleteInstance")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        description={(
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{t("preferences.dialog.configureDescription")}</span>
            <span className="inline-flex min-w-0 items-center gap-2">
              <strong><TruncatedText className="max-w-xs inline-block align-bottom">{displayInstanceName}</TruncatedText></strong>
              {connection && (
                <Badge size="sm" variant={CONNECTION_BADGE[connection].variant}>{t(CONNECTION_BADGE[connection].labelKey)}</Badge>
              )}
            </span>
          </span>
        )}
      >
        <PreferenceTabs
          key={instanceId}
          instanceId={instanceId}
          instance={currentInstance}
          isBootSnapshot={isBootSnapshot}
          instanceError={error}
          isFetchingInstance={isFetching}
          onRetryInstance={() => void refetch()}
          defaultTab={defaultTab}
          onEnable={(then) => setActive(true, then)}
        />
      </ResponsiveDialog>

      {currentInstance && removal.session > 0 && (
        <DeleteInstanceDialog
          key={removal.session}
          instance={{ id: currentInstance.id, name: displayInstanceName }}
          open={removal.open}
          onOpenChange={(next) => setRemoval(previous => ({ ...previous, open: next }))}
          onDeleted={() => onOpenChange(false)}
        />
      )}
    </>
  )
}

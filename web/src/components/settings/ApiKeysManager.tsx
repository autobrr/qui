/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { EmptyTile } from "@/components/kit/EmptyTile"
import { BottomSheet } from "@/components/kit/ResponsiveDialog"
import { Section } from "@/components/kit/Section"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { AccessMapLegend } from "@/components/settings/ApiKeyAccessMap"
import { ApiKeyRow, NewApiKeyNotice } from "@/components/settings/ApiKeyList"
import { apiKeysQuery, applicationInfoQuery } from "@/components/settings/settings-queries"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useInstances } from "@/hooks/useInstances"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { api } from "@/lib/api"
import {
  API_KEY_TEMPLATE_IDS,
  API_KEY_TEMPLATE_LABELS,
  holdsLevel,
  isAreaRefusedByInstanceLimit,
  keyAccessReducer,
  matchingTemplate,
  PERMISSION_AREA_LABELS,
  PERMISSION_AREAS,
  PERMISSION_LEVEL_LABELS,
  PERMISSION_LEVELS,
  permissionsToSave,
  type ApiKeyPermission,
  type ApiKeyTemplateId
} from "@/lib/api-key-permissions"
import { withBasePath } from "@/lib/base-url"
import { cn } from "@/lib/utils"
import type { ApiKey, ApiKeyRequest, InstanceResponse } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, ChevronDown, ExternalLink, Plus } from "lucide-react"
import { useId, useReducer, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const KEYS_KEY = apiKeysQuery.queryKey
const DELETE_KEY = ["apiKeys", "delete"]

function getApiErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

type TemplatePick = ApiKeyTemplateId | "custom"

const PICKS: readonly TemplatePick[] = [...API_KEY_TEMPLATE_IDS, "custom"]

function usePickText() {
  const { t } = useTranslation("settings")
  return (pick: TemplatePick) => pick === "custom"
    ? { name: t("apiKeys.templates.custom.name"), description: t("apiKeys.templates.custom.description") }
    : { name: t(API_KEY_TEMPLATE_LABELS[pick].nameKey), description: t(API_KEY_TEMPLATE_LABELS[pick].descriptionKey) }
}

interface TemplatePickerProps {
  labelId: string
  picked: TemplatePick | null
  onPick: (pick: TemplatePick) => void
}

function TemplatePicker({ labelId, picked, onPick }: TemplatePickerProps) {
  const { t } = useTranslation("settings")
  const pickText = usePickText()
  const isPhone = useIsPhone()
  const [drawerOpen, setDrawerOpen] = useState(false)

  const option = (pick: TemplatePick, onClick: () => void, className: string) => (
    <button key={pick} type="button" aria-pressed={picked === pick} className={className} onClick={onClick}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{pickText(pick).name}</span>
        <span className="text-xs text-muted-foreground">{pickText(pick).description}</span>
      </span>
      {picked === pick && <Check aria-hidden className="size-4 shrink-0 text-primary" />}
    </button>
  )

  if (isPhone) {
    return (
      <>
        <BottomSheet
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title={t("apiKeys.templates.pick")}
          trigger={
            <Button type="button" variant="outline" aria-describedby={labelId} className="w-full justify-between">
              <span className="truncate">{picked ? pickText(picked).name : t("apiKeys.templates.pick")}</span>
              <ChevronDown aria-hidden className="size-4 shrink-0 opacity-60" />
            </Button>
          }
        >
          <ul className="-mx-2">
            {PICKS.map(pick => (
              <li key={pick}>
                {option(pick, () => {
                  onPick(pick)
                  setDrawerOpen(false)
                }, "flex min-h-11 w-full items-center gap-3 rounded-sm px-2 py-2 text-left hover:bg-accent/60")}
              </li>
            ))}
          </ul>
        </BottomSheet>
        {picked && <p className="text-xs text-muted-foreground">{pickText(picked).description}</p>}
      </>
    )
  }

  return (
    <div role="group" aria-labelledby={labelId} className="grid gap-1.5 sm:grid-cols-2">
      {PICKS.map(pick => option(
        pick,
        () => onPick(pick),
        cn(
          "flex w-full items-start gap-3 rounded-lg border px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50",
          picked === pick && "border-primary bg-primary/5"
        )
      ))}
    </div>
  )
}

function PermissionGrid({ permissions, instanceIds, onToggle }: { permissions: readonly ApiKeyPermission[]; instanceIds: readonly number[]; onToggle: (permission: ApiKeyPermission) => void }) {
  const { t } = useTranslation("settings")
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,3.5rem)] items-center gap-x-2 gap-y-2 text-sm">
      <span />
      {PERMISSION_LEVELS.map((level) => (
        <span key={level} className="text-center text-xs capitalize text-muted-foreground">{t(PERMISSION_LEVEL_LABELS[level].labelKey)}</span>
      ))}
      {PERMISSION_AREAS.map(({ area, levels }) => {
        const refused = isAreaRefusedByInstanceLimit(area, instanceIds)
        const areaLabel = t(PERMISSION_AREA_LABELS[area].labelKey)
        return [
          <span key={area} className={cn("break-words", refused && "text-muted-foreground opacity-50")}>{areaLabel}</span>,
          ...PERMISSION_LEVELS.map((level) => {
            if (!levels.includes(level)) {
              return <span key={`${area}-${level}`} />
            }
            const includedByWrite = level !== "write" && holdsLevel(permissions, area, "write")
            return (
              <Checkbox
                key={`${area}-${level}`}
                aria-label={t("apiKeys.permissions.entry", { area: areaLabel, level: t(PERMISSION_LEVEL_LABELS[level].labelKey) })}
                className="justify-self-center"
                checked={!refused && (includedByWrite || holdsLevel(permissions, area, level))}
                disabled={refused || includedByWrite}
                onCheckedChange={() => onToggle({ area, level })}
              />
            )
          }),
        ]
      })}
    </div>
  )
}

interface ApiKeyFormProps {
  initial?: ApiKey
  instances?: InstanceResponse[]
  isPending: boolean
  submitLabel: string
  onSubmit: (data: ApiKeyRequest) => void
}

function ApiKeyForm({ initial, instances, isPending, submitLabel, onSubmit }: ApiKeyFormProps) {
  const { t } = useTranslation("settings")
  const templateLabelId = useId()
  const [name, setName] = useState(initial?.name ?? "")
  const [submitTried, setSubmitTried] = useState(false)
  const [{ permissions, instanceIds, template }, dispatch] = useReducer(keyAccessReducer, {
    permissions: initial?.permissions ?? [],
    instanceIds: initial?.instanceIds ?? [],
    template: initial ? matchingTemplate(initial.permissions, initial.instanceIds) : null,
  })
  const [customizing, setCustomizing] = useState(initial !== undefined && template === null)
  const [limitShown, setLimitShown] = useState(false)
  const limitOn = limitShown || instanceIds.length > 0
  const limitEmpty = limitShown && instanceIds.length === 0
  const toSave = permissionsToSave(permissions, instanceIds)
  const deletedIds = instances
    ? [...new Set([...(initial?.instanceIds ?? []), ...instanceIds])].filter(id => !instances.some(instance => instance.id === id))
    : []
  const instanceRows = [
    ...(instances ?? []).map(instance => ({ id: instance.id, label: instance.name })),
    ...deletedIds.map(id => ({ id, label: t("apiKeys.instanceLimit.deleted", { id }) })),
  ]

  const pick = (next: TemplatePick) => {
    if (next === "custom") {
      setCustomizing(true)
      return
    }
    dispatch({ type: "applyTemplate", id: next })
    setCustomizing(false)
    setLimitShown(false)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!name) {
          setSubmitTried(true)
          return
        }
        onSubmit({ name, permissions: toSave, instanceIds: [...instanceIds] })
      }}
      className="flex min-h-0 flex-1 flex-col gap-4"
    >
      <div className="-mx-1 min-h-0 flex-1 space-y-5 overflow-y-auto p-1">
        <div className="space-y-2">
          <Label htmlFor="api-key-name">{t("apiKeys.createDialog.nameLabel")}</Label>
          <Input
            id="api-key-name"
            placeholder={t("apiKeys.createDialog.namePlaceholder")}
            value={name}
            aria-invalid={submitTried && !name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
          {submitTried && !name && (
            <p className="text-sm text-destructive">{t("apiKeys.createDialog.nameRequired")}</p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Label id={templateLabelId}>{t("apiKeys.templates.title")}</Label>
            <FieldHelp>{t("apiKeys.templates.help")}</FieldHelp>
          </div>
          <TemplatePicker labelId={templateLabelId} picked={template ?? (customizing ? "custom" : null)} onPick={pick} />
        </div>

        <div className="space-y-3">
          <SwitchRow
            label={t("apiKeys.instanceLimit.toggle")}
            help={t("apiKeys.instanceLimit.help")}
            checked={limitOn}
            onCheckedChange={(checked) => {
              setLimitShown(checked)
              if (!checked) dispatch({ type: "clearInstances" })
            }}
          />
          {limitOn && (
            <div className="grid gap-2 sm:grid-cols-2">
              {instanceRows.map(({ id, label }) => (
                <label key={id} className="flex min-w-0 items-center gap-2 text-sm">
                  <Checkbox
                    checked={instanceIds.includes(id)}
                    onCheckedChange={() => {
                      setLimitShown(true)
                      dispatch({ type: "toggleInstance", id })
                    }}
                  />
                  <span className="truncate">{label}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <Collapsible open={customizing} onOpenChange={setCustomizing} className="space-y-3">
          <div className="flex items-center gap-1.5">
            <CollapsibleTrigger className="group -mx-1 inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-sm font-medium outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:min-h-10">
              {t("apiKeys.permissions.customize")}
              <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <FieldHelp>{t("apiKeys.permissions.help")}</FieldHelp>
          </div>
          <CollapsibleContent className="space-y-2">
            {instanceIds.length > 0 && (
              <p className="text-sm text-muted-foreground">{t("apiKeys.permissions.refusedByLimit")}</p>
            )}
            <PermissionGrid
              permissions={permissions}
              instanceIds={instanceIds}
              onToggle={({ area, level }) => dispatch({ type: "togglePermission", area, level })}
            />
          </CollapsibleContent>
        </Collapsible>
      </div>

      {toSave.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("apiKeys.permissions.required")}</p>
      )}
      {limitEmpty && (
        <p className="text-sm text-muted-foreground">{t("apiKeys.instanceLimit.pickOne")}</p>
      )}
      <Button type="submit" disabled={toSave.length === 0 || limitEmpty} pending={isPending} className="w-full shrink-0">
        {submitLabel}
      </Button>
    </form>
  )
}

export function ApiKeysManager() {
  const { t, i18n } = useTranslation("settings")
  const [createOpen, setCreateOpen] = useState(false)
  const [createSession, setCreateSession] = useState(0)
  const [editingKey, setEditingKey] = useState<ApiKey | null>(null)
  const [deleting, setDeleting] = useState<{ key: ApiKey; open: boolean } | null>(null)
  const [newKey, setNewKey] = useState<{ name: string; key: string } | null>(null)
  const queryClient = useQueryClient()
  const { instances } = useInstances()

  const appInfoQuery = useQuery(applicationInfoQuery)
  const authDisabled = appInfoQuery.data?.authMode === "disabled"
  const keysQuery = useQuery({ ...apiKeysQuery, enabled: appInfoQuery.isSuccess && !authDisabled })
  const keys = keysQuery.data ?? []
  const revoking = usePendingIds(DELETE_KEY)

  const listText = (items: string[]) => new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(items)

  const createMutation = useMutation({
    mutationFn: (data: ApiKeyRequest) => api.createApiKey(data),
    onSuccess: (created, request) => {
      setNewKey(created)
      setCreateOpen(false)
      const row: ApiKey = { id: created.id, name: created.name, permissions: request.permissions, instanceIds: request.instanceIds, createdAt: new Date().toISOString() }
      queryClient.setQueryData<ApiKey[]>(KEYS_KEY, (old) => old && [...old, row])
      void queryClient.invalidateQueries({ queryKey: KEYS_KEY })
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, t("apiKeys.toasts.createFailed")))
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: ApiKeyRequest }) => api.updateApiKey(id, data),
    onSuccess: (updated, { id }) => {
      queryClient.setQueryData<ApiKey[]>(KEYS_KEY, (old) => old?.map((key) => key.id === id ? updated : key))
      void queryClient.invalidateQueries({ queryKey: KEYS_KEY })
      setEditingKey(current => current?.id === id ? null : current)
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, t("apiKeys.toasts.updateFailed")))
    },
  })

  const deleteMutation = useMutation({
    mutationKey: DELETE_KEY,
    mutationFn: (id: number) => api.deleteApiKey(id),
    onSuccess: async (_result, id) => {
      await queryClient.cancelQueries({ queryKey: KEYS_KEY })
      queryClient.setQueryData<ApiKey[]>(KEYS_KEY, (old) => old?.filter((key) => key.id !== id))
      void queryClient.invalidateQueries({ queryKey: KEYS_KEY })
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, t("apiKeys.toasts.deleteFailed")))
    },
  })

  const openCreate = () => {
    createMutation.reset()
    setCreateSession(session => session + 1)
    setCreateOpen(true)
  }

  const createButton = (
    <Button size="sm" disabled={newKey !== null} onClick={openCreate}>
      <Plus />
      {t("apiKeys.createButton")}
    </Button>
  )

  return (
    <Section
      title={t("apiKeys.cardTitle")}
      description={t("apiKeys.cardDescription")}
      actions={
        <>
          {!authDisabled && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={newKey ? 0 : undefined} className="inline-flex *:flex-1">{createButton}</span>
              </TooltipTrigger>
              {newKey && <TooltipContent>{t("apiKeys.createBlocked")}</TooltipContent>}
            </Tooltip>
          )}
          <Button variant="outline" size="sm" asChild>
            <a href={withBasePath("api/docs")} target="_blank" rel="noopener noreferrer">
              {t("apiKeys.apiDocs")}
              <ExternalLink />
            </a>
          </Button>
        </>
      }
      queries={authDisabled ? [appInfoQuery] : [appInfoQuery, keysQuery]}
    >
      {authDisabled ? (
        <div className="rounded-md border border-border bg-muted/30 p-4">
          <h3 className="text-sm font-medium">{t("apiKeys.authDisabledTitle")}</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("apiKeys.authDisabledDescription")}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{t("apiKeys.description")}</p>
          {newKey && <NewApiKeyNotice newKey={newKey} onDone={() => setNewKey(null)} />}
          {keys.length > 0 && <AccessMapLegend />}
          {keys.length === 0 ? (
            <EmptyTile title={t("apiKeys.empty")} description={t("apiKeys.emptyDescription")} onAdd={newKey ? undefined : openCreate} />
          ) : (
            <ul className="@container divide-y rounded-lg border bg-muted/40">
              {keys.map((key) => (
                <ApiKeyRow
                  key={key.id}
                  apiKey={key}
                  instances={instances}
                  pending={revoking.has(key.id)}
                  listText={listText}
                  onEdit={() => setEditingKey(key)}
                  onDelete={() => setDeleting({ key, open: true })}
                />
              ))}
            </ul>
          )}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90dvh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>{t("apiKeys.createDialog.title")}</DialogTitle>
            <DialogDescription>{t("apiKeys.createDialog.description")}</DialogDescription>
          </DialogHeader>
          <ApiKeyForm
            key={createSession}
            instances={instances}
            isPending={createMutation.isPending}
            submitLabel={t("apiKeys.createDialog.submit")}
            onSubmit={(data) => createMutation.mutate(data)}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={editingKey !== null} onOpenChange={(open) => !open && setEditingKey(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90dvh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>{t("apiKeys.editDialog.title")}</DialogTitle>
            <DialogDescription>{t("apiKeys.editDialog.description")}</DialogDescription>
          </DialogHeader>
          {editingKey && (
            <ApiKeyForm
              key={editingKey.id}
              initial={editingKey}
              instances={instances}
              isPending={updateMutation.isPending}
              submitLabel={t("apiKeys.editDialog.submit")}
              onSubmit={(data) => updateMutation.mutate({ id: editingKey.id, data })}
            />
          )}
        </DialogContent>
      </Dialog>

      {deleting && (
        <ConfirmDialog
          open={deleting.open}
          onOpenChange={(open) => !open && setDeleting((current) => current && { ...current, open: false })}
          title={t("apiKeys.deleteDialog.title")}
          description={t("apiKeys.deleteDialog.description", { name: deleting.key.name })}
          confirmLabel={t("apiKeys.deleteDialog.deleteKey")}
          closeAtOnce
          onConfirm={() => deleteMutation.mutate(deleting.key.id)}
        />
      )}
    </Section>
  )
}

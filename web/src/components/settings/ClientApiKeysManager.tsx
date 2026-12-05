/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Eye, EyeOff, KeyRound, Plus, Server, Trash2 } from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Editor } from "@/components/kit/Editor"
import { Field } from "@/components/kit/Field"
import { ResourceList, type ResourceAction } from "@/components/kit/ResourceList"
import { Section } from "@/components/kit/Section"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { clientApiKeysQuery } from "@/components/settings/settings-queries"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { api } from "@/lib/api"
import { getBaseUrl } from "@/lib/base-url"
import { useIncognitoMode } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { InstanceResponse } from "@/types"

const KEYS_KEY = ["clientApiKeys"]
const DELETE_KEY = ["clientApiKeys", "delete"]

type NewClientApiKey = Awaited<ReturnType<typeof api.createClientApiKey>>
type ClientApiKey = Awaited<ReturnType<typeof api.getClientApiKeys>>[number]

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

function resolveProxyPath(proxyPath: string) {
  const normalizedProxyPath = proxyPath.startsWith("/") ? proxyPath : `/${proxyPath}`
  const base = getBaseUrl()
  const baseWithoutTrailingSlash = base.endsWith("/") ? base.slice(0, -1) : base

  if (!baseWithoutTrailingSlash) {
    return normalizedProxyPath
  }

  if (
    normalizedProxyPath === baseWithoutTrailingSlash ||
    normalizedProxyPath.startsWith(`${baseWithoutTrailingSlash}/`)
  ) {
    return normalizedProxyPath
  }

  return `${baseWithoutTrailingSlash}${normalizedProxyPath}`
}

function fullProxyUrl(proxyPath: string) {
  const { protocol, hostname, port } = window.location
  const origin = port ? `${protocol}//${hostname}:${port}` : `${protocol}//${hostname}`
  return `${origin}${resolveProxyPath(proxyPath)}`
}

export function ClientApiKeysManager() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const { formatDate } = useDateTimeFormatters()
  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorSession, setEditorSession] = useState(0)
  const [newKey, setNewKey] = useState<NewClientApiKey | null>(null)

  const keysQuery = useQuery(clientApiKeysQuery)

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.getInstances(),
    staleTime: 60 * 1000,
  })

  const createMutation = useMutation({
    mutationFn: (data: { clientName: string; instanceId: number }) => api.createClientApiKey(data),
    onSuccess: (data) => {
      setNewKey(data)
      setEditorOpen(false)
      const instance = instancesQuery.data?.find((item) => item.id === data.clientApiKey.instanceId)
      const created: ClientApiKey = { ...data.clientApiKey, instance: instance && { id: instance.id, name: instance.name, host: instance.host } }
      queryClient.setQueryData<ClientApiKey[]>(KEYS_KEY, (old) => old && [...old, created])
      void queryClient.invalidateQueries({ queryKey: KEYS_KEY })
    },
  })

  const deleteMutation = useMutation({
    mutationKey: DELETE_KEY,
    mutationFn: (id: number) => api.deleteClientApiKey(id),
    onSuccess: async (_result, id) => {
      await queryClient.cancelQueries({ queryKey: KEYS_KEY })
      queryClient.setQueryData<ClientApiKey[]>(KEYS_KEY, (old) => old?.filter((item) => item.id !== id))
      void queryClient.invalidateQueries({ queryKey: KEYS_KEY })
    },
    onError: (error) => {
      toast.error(t("clientApiKeys.toasts.deleteFailed", { error: errorMessage(error, t("clientApiKeys.unknownError")) }))
    },
  })

  const revoking = usePendingIds(DELETE_KEY)
  const canCreate = keysQuery.isSuccess && !newKey
  const openEditor = () => {
    createMutation.reset()
    setEditorSession((session) => session + 1)
    setEditorOpen(true)
  }

  const incognitoAction: ResourceAction = {
    label: t(incognitoMode ? "clientApiKeys.incognito.turnOff" : "clientApiKeys.incognito.turnOn"),
    icon: incognitoMode ? EyeOff : Eye,
    onSelect: () => setIncognitoMode(!incognitoMode),
  }
  const createButton = (
    <Button variant="outline" size="sm" disabled={!canCreate} onClick={openEditor}>
      <Plus />
      {t("clientApiKeys.createButton")}
    </Button>
  )

  return (
    <>
      <Section
        title={t("clientApiKeys.cardTitle")}
        description={t("clientApiKeys.cardDescription")}
        actions={
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={newKey ? 0 : undefined} className="inline-flex *:flex-1">{createButton}</span>
            </TooltipTrigger>
            {newKey && <TooltipContent>{t("clientApiKeys.createBlocked")}</TooltipContent>}
          </Tooltip>
        }
        queries={[keysQuery]}
      >
        {newKey && <NewKeyNotice newKey={newKey} onDone={() => setNewKey(null)} />}
        <ResourceList
          label={t("clientApiKeys.cardTitle")}
          items={keysQuery.data ?? []}
          itemKey={(key) => key.id}
          row={(key) => ({
            title: key.clientName,
            icon: KeyRound,
            status: key.instance ? undefined : { tone: "error", label: t("clientApiKeys.instanceDeleted") },
            meta: [
              ...(key.instance
                ? [
                  key.instance.name,
                  <span key="host" className={cn(incognitoMode && "blur-sm select-none")}>{key.instance.host}</span>,
                ]
                : []),
              key.lastUsedAt
                ? t("clientApiKeys.lastUsed", { date: formatDate(new Date(key.lastUsedAt)) })
                : t("clientApiKeys.neverUsed"),
              t("clientApiKeys.created", { date: formatDate(new Date(key.createdAt)) }),
            ],
            actions: [
              ...(key.instance?.host ? [incognitoAction] : []),
              {
                label: t("clientApiKeys.deleteDialog.delete"),
                icon: Trash2,
                destructive: true,
                pending: revoking.has(key.id),
                onSelect: () => deleteMutation.mutateAsync(key.id),
                confirm: {
                  title: t("clientApiKeys.deleteDialog.title"),
                  description: t("clientApiKeys.deleteDialog.description", { name: key.clientName }),
                  confirmLabel: t("clientApiKeys.deleteDialog.confirm"),
                },
              },
            ],
          })}
          empty={{
            title: t("clientApiKeys.emptyTitle"),
            description: t("clientApiKeys.emptyDescription"),
            onAdd: canCreate ? openEditor : undefined,
          }}
        />
      </Section>
      <ClientKeyEditor
        key={editorSession}
        open={editorOpen}
        onOpenChange={setEditorOpen}
        instances={instancesQuery.data}
        pending={createMutation.isPending}
        error={createMutation.error ? errorMessage(createMutation.error, t("clientApiKeys.toasts.createFailed")) : undefined}
        onSave={(data) => createMutation.mutate(data)}
      />
    </>
  )
}

function NewKeyNotice({ newKey, onDone }: { newKey: NewClientApiKey; onDone: () => void }) {
  const { t } = useTranslation("settings")
  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const url = fullProxyUrl(newKey.proxyUrl)
  const toggleLabel = t(incognitoMode ? "clientApiKeys.incognito.turnOff" : "clientApiKeys.incognito.turnOn")

  return (
    <div role="status" className="space-y-3 rounded-lg border border-primary/30 bg-muted/40 p-4 max-sm:p-3">
      <div className="space-y-0.5">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{t("clientApiKeys.newKey.title", { name: newKey.clientApiKey.clientName })}</p>
        <p className="text-xs text-muted-foreground">{t("clientApiKeys.newKey.warning")}</p>
      </div>
      <div className="flex items-center gap-1 rounded-md border bg-background py-1 pr-1 pl-3">
        <code
          aria-label={t("clientApiKeys.newKey.proxyUrl")}
          className={cn("min-w-0 flex-1 py-1 font-mono text-13 [overflow-wrap:anywhere]", incognitoMode && "blur-sm select-none")}
        >
          {url}
        </code>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={toggleLabel}
              className="size-8 shrink-0 text-muted-foreground hover:text-foreground max-sm:size-10"
              onClick={() => setIncognitoMode(!incognitoMode)}
            >
              {incognitoMode ? <EyeOff /> : <Eye />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{toggleLabel}</TooltipContent>
        </Tooltip>
        <CopyButton value={url} label={t("clientApiKeys.newKey.proxyUrl")} className="size-8 max-sm:size-10" iconClassName="size-4" />
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" className="max-sm:h-10 max-sm:w-full" onClick={onDone}>
          {t("clientApiKeys.newKey.done")}
        </Button>
      </div>
    </div>
  )
}

interface ClientKeyEditorProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instances?: readonly InstanceResponse[]
  pending: boolean
  error?: string
  onSave: (data: { clientName: string; instanceId: number }) => void
}

function ClientKeyEditor({ open, onOpenChange, instances, pending, error, onSave }: ClientKeyEditorProps) {
  const { t } = useTranslation("settings")
  const [incognitoMode] = useIncognitoMode()
  const [clientName, setClientName] = useState("")
  const [instanceId, setInstanceId] = useState("")
  const [errors, setErrors] = useState<{ clientName?: string; instanceId?: string }>({})
  const nameRef = useRef<HTMLInputElement>(null)
  const instanceRef = useRef<HTMLButtonElement>(null)

  const submit = () => {
    const name = clientName.trim()
    const id = parseInt(instanceId, 10)
    const next = {
      clientName: name ? undefined : t("clientApiKeys.validation.clientNameRequired"),
      instanceId: id ? undefined : t("clientApiKeys.validation.selectInstance"),
    }
    setErrors(next)
    if (next.clientName) {
      nameRef.current?.focus()
    } else if (next.instanceId) {
      instanceRef.current?.focus()
    } else {
      onSave({ clientName: name, instanceId: id })
    }
  }

  return (
    <Editor
      open={open}
      onOpenChange={onOpenChange}
      title={t("clientApiKeys.createDialog.title")}
      description={t("clientApiKeys.createDialog.description")}
      submitLabel={t("clientApiKeys.createButton")}
      onSubmit={submit}
      pending={pending}
      error={error}
    >
      <Field label={t("clientApiKeys.createDialog.clientNameLabel")} error={errors.clientName}>
        <Input
          ref={nameRef}
          value={clientName}
          placeholder={t("clientApiKeys.createDialog.clientNamePlaceholder")}
          autoComplete="off"
          onChange={(event) => {
            setClientName(event.target.value)
            setErrors((prev) => ({ ...prev, clientName: undefined }))
          }}
        />
      </Field>
      <Field label={t("clientApiKeys.createDialog.instanceLabel")} error={errors.instanceId}>
        {(control) => (
          <Select
            value={instanceId}
            onValueChange={(value) => {
              setInstanceId(value)
              setErrors((prev) => ({ ...prev, instanceId: undefined }))
            }}
          >
            <SelectTrigger ref={instanceRef} {...control} className="w-full">
              <SelectValue placeholder={t("clientApiKeys.createDialog.instancePlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {instances?.map((instance) => (
                <SelectItem key={instance.id} value={instance.id.toString()}>
                  <Server className="size-4" />
                  <span className="truncate">{instance.name}</span>
                  <span className={cn("truncate text-xs text-muted-foreground", incognitoMode && "blur-sm select-none")}>{instance.host}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
    </Editor>
  )
}

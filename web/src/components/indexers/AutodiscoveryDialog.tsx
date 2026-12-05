/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Check, ChevronDown, Server } from "lucide-react"
import { useId, useRef, useState, type ChangeEvent } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { DiscoveredList, type DiscoveredIndexer, type RowOutcome } from "@/components/indexers/DiscoveredList"
import { Editor } from "@/components/kit/Editor"
import { Field } from "@/components/kit/Field"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { TruncatedText } from "@/components/ui/truncated-text"
import { api } from "@/lib/api"
import { deriveSavedConnections, type SavedDiscoveryConnection } from "@/lib/discovery-connections"
import { cn, formatCount } from "@/lib/utils"
import type { JackettIndexer, TorznabIndexer, TorznabIndexerFormData, TorznabIndexerUpdate } from "@/types"

const DEFAULT_URL = "http://localhost:9696"

interface AutodiscoveryDialogProps {
  open: boolean
  onClose: () => void
  indexers: TorznabIndexer[]
}

interface ManualValues {
  baseUrl: string
  apiKey: string
  basicAuth: boolean
  basicUsername: string
  basicPassword: string
}

const EMPTY_MANUAL: ManualValues = { baseUrl: DEFAULT_URL, apiKey: "", basicAuth: false, basicUsername: "", basicPassword: "" }

type ManualErrors = Partial<Record<"baseUrl" | "apiKey" | "basicUsername" | "basicPassword", string>>

interface DiscoveryRequest {
  baseUrl: string
  apiKey: string
  basicUsername?: string
  basicPassword?: string
  sourceId?: number
}

interface Discovery {
  request: DiscoveryRequest
  rows: DiscoveredIndexer[]
  selected: ReadonlySet<string>
  outcomes: ReadonlyMap<string, RowOutcome>
}

type Busy = null | "discovering" | { done: number; total: number }

function normalizeBaseUrl(value: string) {
  const trimmed = value.trim()
  return trimmed.replace(/\/+$/, "") || trimmed
}

function isAbsoluteUrl(value: string) {
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

function matchDiscovered(discovered: readonly JackettIndexer[], existing: readonly TorznabIndexer[], baseUrl: string): DiscoveredIndexer[] {
  return discovered.flatMap((indexer, rowIndex) => {
    const id = indexer.id.trim()
    if (!id) return []

    const candidates = existing.filter((candidate) =>
      candidate.backend === (indexer.backend ?? "jackett") &&
      normalizeBaseUrl(candidate.base_url) === baseUrl &&
      candidate.name === indexer.name
    )
    const idMatches = candidates.filter((candidate) => candidate.indexer_id === id)
    let match = candidates.length === 1 ? candidates[0] : undefined
    if (idMatches.length === 1) match = idMatches[0]

    return [{ ...indexer, id, rowKey: `discovered-indexer-${rowIndex}`, existing: match }]
  })
}

export function AutodiscoveryDialog({ open, onClose, indexers }: AutodiscoveryDialogProps) {
  const { t } = useTranslation("settings")
  const savedConnections = deriveSavedConnections(indexers)
  const [source, setSource] = useState<SavedDiscoveryConnection | "manual" | null>(null)
  const [values, setValues] = useState(EMPTY_MANUAL)
  const [errors, setErrors] = useState<ManualErrors>({})
  const [discovery, setDiscovery] = useState<Discovery | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const pending = busy !== null
  const inputs = useRef<Partial<Record<keyof ManualErrors, HTMLInputElement | null>>>({})
  const manual = savedConnections.length === 0 || source === "manual"
  const connection = typeof source === "object" ? source : null

  const close = () => {
    setSource(null)
    setValues(EMPTY_MANUAL)
    setErrors({})
    setDiscovery(null)
    setImportError(null)
    onClose()
  }

  const manualRequest = (): DiscoveryRequest | null => {
    const baseUrl = normalizeBaseUrl(values.baseUrl)
    const basicUsername = values.basicUsername.trim()
    const next: ManualErrors = {
      baseUrl: !baseUrl
        ? t("indexers.autodiscovery.toast.urlRequired")
        : isAbsoluteUrl(baseUrl) ? undefined : t("indexers.dialog.validation.baseUrlInvalid", { example: DEFAULT_URL }),
      apiKey: values.apiKey ? undefined : t("indexers.dialog.validation.apiKeyRequired"),
      basicUsername: values.basicAuth && !basicUsername ? t("indexers.autodiscovery.toast.basicAuthRequired") : undefined,
      basicPassword: values.basicAuth && !values.basicPassword ? t("indexers.autodiscovery.toast.basicAuthRequired") : undefined,
    }
    setErrors(next)
    const firstInvalid = (["baseUrl", "apiKey", "basicUsername", "basicPassword"] as const).find((name) => next[name])
    if (firstInvalid) {
      inputs.current[firstInvalid]?.focus()
      return null
    }
    return values.basicAuth
      ? { baseUrl, apiKey: values.apiKey, basicUsername, basicPassword: values.basicPassword }
      : { baseUrl, apiKey: values.apiKey }
  }

  const discover = async () => {
    const request = connection
      ? { baseUrl: normalizeBaseUrl(connection.baseUrl), apiKey: "", sourceId: connection.sourceIndexerId }
      : manualRequest()
    if (!request) return

    setBusy("discovering")
    try {
      const [response, existing] = await Promise.all([
        api.discoverJackettIndexers(request.baseUrl, request.apiKey, request.basicUsername, request.basicPassword, request.sourceId),
        api.listTorznabIndexers(),
      ])
      const rows = matchDiscovered(response.indexers, existing, request.baseUrl)
      setDiscovery({ request, rows, selected: new Set(rows.filter((row) => row.configured && !row.existing).map((row) => row.rowKey)), outcomes: new Map() })

      const existingCount = rows.filter((row) => row.existing).length
      if (existingCount > 0) {
        toast.success(t("indexers.autodiscovery.toast.discoveredWithExisting", { count: rows.length, total: formatCount(rows.length), existing: formatCount(existingCount) }))
      } else {
        toast.success(t("indexers.autodiscovery.toast.discovered", { count: rows.length, total: formatCount(rows.length) }))
      }
      for (const warning of response.warnings ?? []) {
        toast.warning(warning)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t("indexers.autodiscovery.unknownError")
      toast.error(t("indexers.autodiscovery.toast.discoverFailed", { error: message }))
    } finally {
      setBusy(null)
    }
  }

  const importSelected = async () => {
    if (!discovery) return
    const { request, rows, selected } = discovery
    const basicAuth = request.basicUsername !== undefined
    const picked = rows.filter((row) => selected.has(row.rowKey))
    const outcomes = new Map(discovery.outcomes)
    setImportError(null)
    setBusy({ done: 0, total: picked.length })
    let createdCount = 0
    let updatedCount = 0
    const warningDetails: string[] = []

    for (const [index, indexer] of picked.entries()) {
      const backend = indexer.backend ?? "jackett"

      try {
        let warnings: string[] | undefined
        if (indexer.existing) {
          const data: TorznabIndexerUpdate = {
            base_url: request.baseUrl,
            api_key: request.apiKey,
            source_indexer_id: request.sourceId,
            backend,
            indexer_id: indexer.id,
            capabilities: indexer.caps,
            categories: indexer.categories,
          }
          if (basicAuth) {
            data.basic_username = request.basicUsername
            data.basic_password = request.basicPassword
          }
          warnings = (await api.updateTorznabIndexer(indexer.existing.id, data)).warnings
          updatedCount++
        } else {
          const data: TorznabIndexerFormData = {
            name: indexer.name,
            base_url: request.baseUrl,
            api_key: request.apiKey,
            source_indexer_id: request.sourceId,
            backend,
            enabled: true,
            indexer_id: indexer.id,
            capabilities: indexer.caps,
            categories: indexer.categories,
          }
          if (basicAuth) {
            data.basic_username = request.basicUsername
            data.basic_password = request.basicPassword
          }
          warnings = (await api.createTorznabIndexer(data)).warnings
          createdCount++
        }
        if (warnings?.length) {
          warningDetails.push(`${indexer.name}: ${warnings.join(", ")}`)
        }
        outcomes.set(indexer.rowKey, { ok: true })
      } catch (error) {
        outcomes.set(indexer.rowKey, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
      setBusy({ done: index + 1, total: picked.length })
      setDiscovery((current) => current && { ...current, outcomes: new Map(outcomes) })
    }
    setBusy(null)
    const failed = picked.filter((row) => outcomes.get(row.rowKey)?.ok === false)

    const counts = [
      createdCount > 0 && t("indexers.autodiscovery.toast.created", { count: createdCount }),
      updatedCount > 0 && t("indexers.autodiscovery.toast.updated", { count: updatedCount }),
    ].filter((message): message is string => Boolean(message))

    if (warningDetails.length > 0) {
      toast.warning(t("indexers.autodiscovery.toast.importWithWarnings", { details: counts.join(", "), count: warningDetails.length, warningCount: formatCount(warningDetails.length) }))
      for (const detail of warningDetails.slice(0, 3)) toast.warning(detail)
      if (warningDetails.length > 3) toast.warning(t("indexers.autodiscovery.toast.moreWarnings", { count: warningDetails.length - 3, total: formatCount(warningDetails.length - 3) }))
    } else if (failed.length === 0) {
      toast.success(t("indexers.autodiscovery.toast.importSuccess", { details: counts.join(", ") }))
    }

    if (failed.length === 0) {
      close()
      return
    }
    setImportError([...counts, t("indexers.autodiscovery.toast.failed", { count: failed.length })].join(", "))
    setDiscovery((current) => current && { ...current, selected: new Set(failed.map((row) => row.rowKey)) })
  }

  const setManual = (patch: Partial<ManualValues>, clear: readonly (keyof ManualErrors)[]) => {
    setValues((prev) => ({ ...prev, ...patch }))
    setErrors((prev) => ({ ...prev, ...Object.fromEntries(clear.map((name) => [name, undefined])) }))
  }

  const input = (name: keyof ManualErrors & keyof ManualValues) => ({
    ref: (element: HTMLInputElement | null) => {
      inputs.current[name] = element
    },
    value: values[name] as string,
    autoComplete: "off",
    onChange: (event: ChangeEvent<HTMLInputElement>) => setManual({ [name]: event.target.value }, [name]),
  })

  const manualFields = (
    <>
      <Field label={t("indexers.autodiscovery.labels.indexerUrl")} help={t("indexers.autodiscovery.hints.indexerUrl")} error={errors.baseUrl}>
        <Input
          {...input("baseUrl")}
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t("indexers.autodiscovery.placeholders.indexerUrl")}
          className="font-mono text-13"
        />
      </Field>
      <Field label={t("indexers.autodiscovery.labels.apiKey")} error={errors.apiKey}>
        <Input {...input("apiKey")} type="password" placeholder={t("indexers.autodiscovery.placeholders.apiKey")} />
      </Field>
      <SwitchRow
        label={t("indexers.autodiscovery.labels.basicAuth")}
        help={t("indexers.autodiscovery.labels.basicAuthDescription")}
        checked={values.basicAuth}
        onCheckedChange={(basicAuth) => setManual(basicAuth ? { basicAuth } : { basicAuth, basicUsername: "", basicPassword: "" }, ["basicUsername", "basicPassword"])}
      />
      {values.basicAuth && (
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("indexers.autodiscovery.labels.basicUsername")} error={errors.basicUsername}>
            <Input {...input("basicUsername")} placeholder={t("indexers.autodiscovery.placeholders.username")} />
          </Field>
          <Field label={t("indexers.autodiscovery.labels.basicPassword")} error={errors.basicPassword}>
            <Input {...input("basicPassword")} type="password" placeholder={t("indexers.autodiscovery.placeholders.password")} />
          </Field>
        </div>
      )}
    </>
  )

  const shared = { open, onOpenChange: (next: boolean) => !next && close(), title: t("indexers.autodiscovery.title"), pending, size: "wide" as const }

  if (discovery) {
    const count = discovery.selected.size
    const retrying = Array.from(discovery.selected).some((rowKey) => discovery.outcomes.get(rowKey)?.ok === false)
    const submitLabel = busy !== null && typeof busy === "object"
      ? t("indexers.autodiscovery.buttons.importing", { done: formatCount(busy.done), total: formatCount(busy.total) })
      : retrying
        ? t("indexers.autodiscovery.buttons.retry", { count })
        : t("indexers.autodiscovery.buttons.import", { count, total: formatCount(count) })
    return (
      <Editor
        {...shared}
        description={t("indexers.autodiscovery.descriptionSelect")}
        error={importError ?? undefined}
        submitLabel={submitLabel}
        onSubmit={() => void importSelected()}
        submitDisabled={count === 0}
        secondaryActions={
          <Button type="button" variant="outline" disabled={pending} onClick={() => {
            setDiscovery(null)
            setImportError(null)
          }}>
            {t("indexers.autodiscovery.buttons.back")}
          </Button>
        }
      >
        <DiscoveredList rows={discovery.rows} selected={discovery.selected} outcomes={discovery.outcomes} locked={pending} onSelect={(selected) => setDiscovery({ ...discovery, selected })} />
      </Editor>
    )
  }

  return (
    <Editor
      {...shared}
      description={t("indexers.autodiscovery.descriptionInput")}
      submitLabel={t("indexers.autodiscovery.buttons.discover")}
      onSubmit={() => void discover()}
      submitDisabled={!manual && !connection}
    >
      {savedConnections.length > 0 && (
        <SavedConnectionPicker connections={savedConnections} selected={connection} onSelect={(next) => {
          setSource(next)
          setErrors({})
        }} />
      )}
      {savedConnections.length > 0 ? (
        <Collapsible open={manual} onOpenChange={(next) => setSource(next ? "manual" : null)}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="outline" className="group w-full max-sm:h-11">
              {t("indexers.autodiscovery.savedConnections.manual")}
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-5 pt-5">{manualFields}</CollapsibleContent>
        </Collapsible>
      ) : (
        manualFields
      )}
    </Editor>
  )
}

interface SavedConnectionPickerProps {
  connections: readonly SavedDiscoveryConnection[]
  selected: SavedDiscoveryConnection | null
  onSelect: (connection: SavedDiscoveryConnection) => void
}

function SavedConnectionPicker({ connections, selected, onSelect }: SavedConnectionPickerProps) {
  const { t } = useTranslation("settings")
  const labelId = useId()
  const descriptionId = useId()

  return (
    <div role="group" aria-labelledby={labelId} aria-describedby={descriptionId} className="space-y-2">
      <div>
        <p id={labelId} className="text-sm font-medium leading-5">{t("indexers.autodiscovery.savedConnections.title")}</p>
        <p id={descriptionId} className="text-xs text-muted-foreground">{t("indexers.autodiscovery.savedConnections.description")}</p>
      </div>
      <ul className="flex flex-col gap-1.5">
        {connections.map((connection) => {
          const active = selected?.sourceIndexerId === connection.sourceIndexerId
          return (
            <li key={`${connection.backend}|${connection.baseUrl}`}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(connection)}
                className={cn(
                  "flex min-h-14 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50",
                  active && "border-primary bg-accent/50"
                )}
              >
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
                  <Server className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <TruncatedText wrap openOnTap={false} className="block font-mono text-13 [overflow-wrap:anywhere] pointer-fine:truncate">{connection.baseUrl}</TruncatedText>
                  <span className="block text-xs text-muted-foreground">
                    {t(`indexers.dialog.backends.${connection.backend}`)} · {t("indexers.autodiscovery.savedConnections.indexerCount", { count: connection.indexerCount })}
                  </span>
                </span>
                <Check aria-hidden="true" className={cn("size-4 shrink-0 text-primary", !active && "invisible")} />
              </button>
            </li>
          )
        })}
      </ul>
      {selected && <p className="text-xs text-muted-foreground">{t("indexers.autodiscovery.savedConnections.storedKey")}</p>}
    </div>
  )
}

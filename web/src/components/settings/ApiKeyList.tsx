/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Pencil, Trash2, type LucideIcon } from "lucide-react"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"

import { AccessMap } from "@/components/settings/ApiKeyAccessMap"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { PERMISSION_AREA_LABELS, PERMISSION_LEVEL_LABELS, summarizePermissions } from "@/lib/api-key-permissions"
import { cn } from "@/lib/utils"
import type { ApiKey, InstanceResponse } from "@/types"

interface RowButtonProps {
  label: string
  icon: LucideIcon
  pending?: boolean
  disabled?: boolean
  onClick: () => void
}

function RowButton({ label, icon: Icon, pending = false, disabled = false, onClick }: RowButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon" variant="ghost" aria-label={label} pending={pending} disabled={disabled} onClick={onClick}>
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function NewApiKeyNotice({ newKey, onDone }: { newKey: { name: string; key: string }; onDone: () => void }) {
  const { t } = useTranslation("settings")
  return (
    <div role="status" className="space-y-3 rounded-lg border border-primary/30 bg-muted/40 p-4 max-sm:p-3">
      <div className="space-y-0.5">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{t("apiKeys.newKey.title", { name: newKey.name })}</p>
        <p className="text-xs text-muted-foreground">{t("apiKeys.newKey.warning")}</p>
      </div>
      <div className="flex items-center gap-1 rounded-md border bg-background py-1 pr-1 pl-3">
        <code aria-label={t("apiKeys.newKey.apiKey")} className="min-w-0 flex-1 py-1 font-mono text-13 break-all">{newKey.key}</code>
        <CopyButton value={newKey.key} label={t("apiKeys.newKey.apiKey")} className="size-8 max-sm:size-10" iconClassName="size-4" />
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" className="max-sm:h-10 max-sm:w-full" onClick={onDone}>
          {t("apiKeys.newKey.done")}
        </Button>
      </div>
    </div>
  )
}

interface ApiKeyRowProps {
  apiKey: ApiKey
  instances?: InstanceResponse[]
  pending: boolean
  listText: (items: string[]) => string
  onEdit: () => void
  onDelete: () => void
}

export function ApiKeyRow({ apiKey: key, instances, pending, listText, onEdit, onDelete }: ApiKeyRowProps) {
  const { t } = useTranslation("settings")
  const { formatDate } = useDateTimeFormatters()
  const limit = instanceLimitText(key)
  const { except, rows } = summarizePermissions(key.permissions)

  function instanceLimitText(apiKey: ApiKey) {
    if (apiKey.instanceIds.length === 0) {
      return { text: t("apiKeys.instanceLimit.all"), reachesNone: false }
    }
    if (!instances) {
      return null
    }
    const names = instances.filter(instance => apiKey.instanceIds.includes(instance.id)).map(instance => instance.name)
    return names.length > 0
      ? { text: t("apiKeys.instanceLimit.only", { instances: listText(names) }), reachesNone: false }
      : { text: t("apiKeys.instanceLimit.none"), reachesNone: true }
  }

  return (
    <li
      key={key.id}
      data-testid="api-key-row"
      aria-busy={pending || undefined}
      className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-3 p-4 transition-opacity @2xl:grid-cols-[14rem_minmax(0,1fr)_auto] @2xl:gap-x-6", pending && "opacity-60")}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex items-start gap-2">
          <span className="min-w-0 break-words font-medium">{key.name}</span>
          <Badge variant="outline" className="shrink-0">
            {t("clientApiKeys.idLabel", { id: key.id })}
          </Badge>
        </div>
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>{t("clientApiKeys.labels.created")} {formatDate(new Date(key.createdAt))}</span>
          {key.lastUsedAt && (
            <span>{t("clientApiKeys.labels.lastUsed")} {formatDate(new Date(key.lastUsedAt))}</span>
          )}
        </p>
      </div>
      <div className="col-span-2 row-start-2 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1">
        <AccessMap name={key.name} permissions={key.permissions} listText={listText} />
        <dl className="mt-1 grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 text-sm [&>dd]:min-w-0 [&>dd]:break-words [&>dt]:break-words [&>dt]:text-muted-foreground">
          {except && (
            <>
              <dt>{t("apiKeys.permissions.access")}</dt>
              <dd>
                {except.length === 0
                  ? t("apiKeys.permissions.allAreas")
                  : t("apiKeys.permissions.allAreasExcept", {
                    areas: listText(except.map(({ area, levels }) => {
                      const areaLabel = t(PERMISSION_AREA_LABELS[area].labelKey)
                      return levels.length > 0
                        ? t("apiKeys.permissions.partialArea", { area: areaLabel, levels: listText(levels.map(level => t(PERMISSION_LEVEL_LABELS[level].labelKey))) })
                        : areaLabel
                    })),
                  })}
              </dd>
            </>
          )}
          {rows.map(({ level, areas }) => (
            <Fragment key={level}>
              <dt className="first-letter:uppercase">{t(PERMISSION_LEVEL_LABELS[level].labelKey)}</dt>
              <dd>{listText(areas.map(area => t(PERMISSION_AREA_LABELS[area].labelKey)))}</dd>
            </Fragment>
          ))}
          {limit && (
            <>
              <dt>{t("apiKeys.instanceLimit.reaches")}</dt>
              <dd className={cn(limit.reachesNone && "text-destructive")}>{limit.text}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="col-start-2 row-start-1 flex items-center gap-1 self-start @2xl:col-start-3">
        <RowButton label={t("apiKeys.editButton", { name: key.name })} icon={Pencil} disabled={pending} onClick={onEdit} />
        <RowButton label={t("apiKeys.deleteButton", { name: key.name })} icon={Trash2} pending={pending} onClick={onDelete} />
      </div>
    </li>
  )
}

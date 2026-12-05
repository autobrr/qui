/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronDown } from "lucide-react"
import { Fragment, useId } from "react"
import { useTranslation } from "react-i18next"

import { FieldHelp } from "@/components/ui/field-help"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { accessByArea, PERMISSION_AREA_LABELS, PERMISSION_LEVEL_LABELS, type ApiKeyPermission, type PermissionLevel } from "@/lib/api-key-permissions"
import { cn } from "@/lib/utils"

const PARTIAL_BLOCK = "bg-gradient-to-t from-foreground to-foreground bg-bottom bg-no-repeat"
const BLOCK_STYLES = {
  write: "bg-foreground",
  run: `${PARTIAL_BLOCK} bg-[length:100%_66.67%]`,
  read: `${PARTIAL_BLOCK} bg-[length:100%_33.34%]`,
  none: "",
} as const

function AccessBlock({ levels, className, title }: { levels: readonly PermissionLevel[]; className?: string; title?: string }) {
  const block = <span aria-hidden className={cn("rounded-xs border border-foreground/75 forced-color-adjust-none", BLOCK_STYLES[levels.at(-1) ?? "none"], className)} />
  if (!title) return block
  return (
    <Tooltip>
      <TooltipTrigger asChild>{block}</TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </Tooltip>
  )
}

export function AccessMap({ name, permissions, listText }: { name: string; permissions: readonly ApiKeyPermission[]; listText: (items: string[]) => string }) {
  const { t } = useTranslation("settings")
  const headingId = useId()
  const access = accessByArea(permissions).map(({ area, levels }) => ({
    area,
    levels,
    areaLabel: t(PERMISSION_AREA_LABELS[area].labelKey),
    levelText: levels.length > 0
      ? listText(levels.map(level => t(PERMISSION_LEVEL_LABELS[level].labelKey)))
      : t("apiKeys.permissions.legend.none"),
  }))
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t("apiKeys.permissions.showByArea", { name })}
        className="flex h-6 w-full max-w-56 cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="grid min-w-0 flex-1 auto-cols-fr grid-flow-col gap-0.5">
          {access.map(({ area, levels, areaLabel, levelText }) => (
            <AccessBlock
              key={area}
              levels={levels}
              className="h-2"
              title={t("apiKeys.permissions.entry", { area: areaLabel, level: levelText })}
            />
          ))}
        </span>
        <ChevronDown aria-hidden className="size-3 flex-shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        aria-labelledby={headingId}
        align="start"
        collisionPadding={8}
        className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[calc(100vw-1rem)] overflow-y-auto p-3"
      >
        <p id={headingId} className="mb-2 break-words text-sm font-medium">{name}</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-sm">
          {access.map(({ area, levels, areaLabel, levelText }) => (
            <Fragment key={area}>
              <AccessBlock levels={levels} className="h-2 w-3.5" />
              <dt>{areaLabel}</dt>
              <dd className="pl-4 text-right text-muted-foreground first-letter:uppercase">{levelText}</dd>
            </Fragment>
          ))}
        </dl>
        <div aria-hidden className="pointer-events-none sticky -bottom-3 -mb-3 h-6 bg-gradient-to-t from-popover" />
      </PopoverContent>
    </Popover>
  )
}

export function AccessMapLegend() {
  const { t } = useTranslation("settings")
  const entries = [
    ...(["write", "run", "read"] as const).map(level => ({ levels: [level], label: t(PERMISSION_LEVEL_LABELS[level].labelKey) })),
    { levels: [], label: t("apiKeys.permissions.legend.none") },
  ]
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="basis-full sm:basis-auto">{t("apiKeys.permissions.legend.title")}</span>
      {entries.map(({ levels, label }) => (
        <span key={label} className="flex items-center gap-1.5">
          <AccessBlock levels={levels} className="h-2 w-3.5" />
          <span className="inline-block first-letter:uppercase">{label}</span>
        </span>
      ))}
      <FieldHelp>{t("apiKeys.permissions.help")}</FieldHelp>
    </div>
  )
}
